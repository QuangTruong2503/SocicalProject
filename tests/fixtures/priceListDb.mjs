import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';

export const ADMIN = '33333333-3333-4333-8333-333333333333';
export const ACTIVE = '11111111-1111-4111-8111-111111111111';
export const SUSPENDED = '22222222-2222-4222-8222-222222222222';
export const SUSPENDED_ADMIN = '44444444-4444-4444-8444-444444444444';

const MIGRATIONS = [
  '20261218030305_price_list.sql', '20261218041755_price_list_admin.sql', '20261218140000_price_list_proposals.sql',
  '20261219033524_price_list_user_create.sql',
];
const migrations = await Promise.all(MIGRATIONS.map((name) => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8')));

export const item = (model, overrides = {}) => ({
  brand: 'Makita', model, sku: null, name: `Máy ${model}`, unit: 'cái', price_retail: 1000, price_wholesale: null,
  wholesale_min_qty: null, price_label: null, vat_included: true, price_date: '2026-11-18', note: null,
  search_text: `makita ${model.toLowerCase()} may ${model.toLowerCase()}`, ...overrides,
});

/** PGlite with Supabase-like roles, profiles, is_admin/is_active_user and every price list migration (each applied twice). */
export async function setupPriceListDb(t, { withTrgm = true } = {}) {
  const db = new PGlite(withTrgm ? { extensions: { pg_trgm } } : undefined);
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema auth to anon, authenticated, service_role;
    create table public.profiles(id uuid primary key, status text, role text, full_name text, username text);
    insert into public.profiles values
      ('${ACTIVE}', 'active', 'user', 'Nhân viên', 'nv'),
      ('${SUSPENDED}', 'suspended', 'user', null, 'treo'),
      ('${ADMIN}', 'active', 'admin', 'Chị Quản Trị', 'admin'),
      ('${SUSPENDED_ADMIN}', 'suspended', 'admin', null, 'admin2');
    create function public.is_active_user() returns boolean language sql security definer set search_path = public stable as $$
      select auth.uid() is not null
        and coalesce((select status from public.profiles where id = auth.uid()), 'active') <> 'suspended';
    $$;
    create function public.is_admin() returns boolean language sql security definer set search_path = public stable as $$
      select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'
        and coalesce(status, 'active') <> 'suspended');
    $$;
    revoke all on function public.is_active_user(), public.is_admin() from public;
    grant execute on function public.is_active_user(), public.is_admin() to authenticated;
  `);
  for (const sql of migrations) await db.exec(sql);
  // Re-runnable.
  for (const sql of migrations) await db.exec(sql);

  const as = async (role, uid = '') => {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid]);
    await db.exec(`set role ${role}`);
  };
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  const rejects = (request, code) => assert.rejects(request, (error) => error.code === code || (code === undefined));
  const startSync = async () => {
    await as('service_role');
    return (await rows("insert into public.price_list_syncs(source_file) values ('bang-gia.csv') returning id"))[0].id;
  };
  const importBatch = async (syncId, items) => (await rows(
    'select public.price_list_import_batch($1::uuid, $2::jsonb) as r', [syncId, JSON.stringify(items)],
  ))[0].r;
  const finish = async (syncId, counts, allow = false) => (await rows(
    'select public.price_list_finish_sync($1::uuid, $2, $3, $4, $5, $6, $7) as r',
    [syncId, counts.total, counts.inserted, counts.updated, counts.unchanged, allow, counts.manual_skipped ?? 0],
  ))[0].r;
  const sync = async (items, allow = false) => {
    const id = await startSync();
    const counts = await importBatch(id, items);
    const summary = await finish(id, { total: items.length, ...counts }, allow);
    return { id, counts, summary };
  };
  return { db, as, rows, rejects, startSync, importBatch, finish, sync };
}

/** The counts part of an import_batch result. */
export const counts = ({ inserted, updated, unchanged }) => ({ inserted, updated, unchanged });
