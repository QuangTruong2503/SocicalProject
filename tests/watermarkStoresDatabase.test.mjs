import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const ADMIN = '11111111-1111-4111-8111-111111111111';
const PRO_USER = '22222222-2222-4222-8222-222222222222';
const SUSPENDED = '44444444-4444-4444-8444-444444444444';
const LOGO_A = 'logos/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png';
const LOGO_B = 'logos/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.webp';
const sql = await readFile(new URL('../supabase/migrations/20261130160000_watermark_stores.sql', import.meta.url), 'utf8');
const presetsSql = await readFile(new URL('../supabase/migrations/20261222120000_watermark_stores_output_size_presets.sql', import.meta.url), 'utf8');

async function createDatabase() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    insert into auth.users (id) values ('${ADMIN}'), ('${PRO_USER}'), ('${SUSPENDED}');
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;

    create table public.profiles (
      id uuid primary key, username text, role text default 'user', status text default 'active', plan text default 'pro'
    );
    insert into public.profiles (id, username, role, status, plan) values
      ('${ADMIN}', 'admin', 'admin', 'active', 'enterprise'),
      ('${PRO_USER}', 'prouser', 'user', 'active', 'pro'),
      ('${SUSPENDED}', 'locked', 'user', 'suspended', 'pro');

    create function public.is_admin() returns boolean language sql stable security definer set search_path = public
      as $$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and coalesce(status, 'active') <> 'suspended') $$;
    create function public.is_active_user() returns boolean language sql stable security definer set search_path = public
      as $$ select auth.uid() is not null and coalesce((select status from public.profiles where id = auth.uid()), 'active') <> 'suspended' $$;

    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id bigint generated always as identity primary key, bucket_id text, name text);
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;
    grant select, insert, delete on storage.objects to authenticated;
    grant usage on sequence storage.objects_id_seq to authenticated;
  `);
  return db;
}

test('watermark_stores migration: idempotency, constraints, team RLS and storage policies', async (t) => {
  const db = await createDatabase();
  t.after(() => db.close());

  // Re-running migrations twice must succeed cleanly.
  await db.exec(sql);
  await db.exec(sql);
  await db.exec(presetsSql);
  await db.exec(presetsSql);

  const login = async (uid, role = 'authenticated') => {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid ?? '']);
    await db.exec(`set role ${role}`);
  };

  await t.test('only admin can insert, update, delete stores; active users can read active stores', async () => {
    await login(ADMIN);
    await db.query(
      `insert into storage.objects (bucket_id, name) values ('watermark-store-logos', $1), ('watermark-store-logos', $2)`,
      [LOGO_A, LOGO_B],
    );

    const inserted = (await db.query(
      `insert into public.watermark_stores (name, folder_code, color, logo_path, logo_name, name_suffix, naming_mode)
       values ('Cửa hàng A', 'CuaHangA', '#2563EB', $1, 'logo-a.png', 'cha', 'reuse')
       returning id, name, folder_code, created_by`,
      [LOGO_A],
    )).rows[0];
    assert.equal(inserted.folder_code, 'CuaHangA');
    assert.equal(inserted.created_by, ADMIN);

    await db.query(
      `insert into public.watermark_stores (name, folder_code, is_active) values ('Cửa hàng Ẩn', 'CuaHangAn', false)`,
    );

    // Active Pro user sees only active stores and cannot write.
    await login(PRO_USER);
    const visibleToPro = (await db.query('select name, folder_code from public.watermark_stores order by name')).rows;
    assert.deepEqual(visibleToPro.map((row) => row.folder_code), ['CuaHangA']);

    await assert.rejects(
      () => db.query(`insert into public.watermark_stores (name, folder_code) values ('Shop X', 'ShopX')`),
      (err) => err.code === '42501',
    );
    const updatedByPro = await db.query(`update public.watermark_stores set name = 'Hacked' where id = $1 returning id`, [inserted.id]);
    assert.equal(updatedByPro.rows.length, 0);

    // Suspended user sees nothing.
    await login(SUSPENDED);
    assert.equal((await db.query('select * from public.watermark_stores')).rows.length, 0);

    // Anonymous role has no access at all.
    await login(null, 'anon');
    await assert.rejects(() => db.query('select * from public.watermark_stores'), (err) => err.code === '42501');
  });

  await t.test('rejects duplicate names/folder codes (case-insensitive) and reserved folder names', async () => {
    await login(ADMIN);
    await assert.rejects(
      () => db.query(`insert into public.watermark_stores (name, folder_code) values ('cửa   hàng a', 'OtherCode')`),
      (err) => err.code === '23505',
    );
    await assert.rejects(
      () => db.query(`insert into public.watermark_stores (name, folder_code) values ('Cửa hàng mới', 'cuahanga')`),
      (err) => err.code === '23505',
    );
    await assert.rejects(
      () => db.query(`insert into public.watermark_stores (name, folder_code) values ('Bad', 'Result')`),
      (err) => err.code === '23514',
    );
    await assert.rejects(
      () => db.query(`insert into public.watermark_stores (name, folder_code) values ('Bad2', 'CON')`),
      (err) => err.code === '23514',
    );
  });

  await t.test('storage delete policy protects logos still referenced by a store', async () => {
    await login(ADMIN);
    // LOGO_A is referenced by Cửa hàng A -> delete policy prevents removing it.
    const blocked = await db.query(`delete from storage.objects where bucket_id = 'watermark-store-logos' and name = $1 returning name`, [LOGO_A]);
    assert.equal(blocked.rows.length, 0);

    // LOGO_B is unreferenced -> admin can remove it.
    const removed = await db.query(`delete from storage.objects where bucket_id = 'watermark-store-logos' and name = $1 returning name`, [LOGO_B]);
    assert.equal(removed.rows.length, 1);

    // Non-admin cannot upload logos.
    await login(PRO_USER);
    await assert.rejects(
      () => db.query(`insert into storage.objects (bucket_id, name) values ('watermark-store-logos', $1)`, [LOGO_B]),
      (err) => err.code === '42501',
    );
  });

  await t.test('accepts 1200-jpg and 1200-webp output_size presets and rejects invalid values', async () => {
    await login(ADMIN);
    const jpgRow = (await db.query(
      `insert into public.watermark_stores (name, folder_code, output_size) values ('Shop JPG 1200', 'ShopJpg1200', '1200-jpg') returning output_size`,
    )).rows[0];
    const webpRow = (await db.query(
      `insert into public.watermark_stores (name, folder_code, output_size) values ('Shop WebP 1200', 'ShopWebp1200', '1200-webp') returning output_size`,
    )).rows[0];
    assert.equal(jpgRow.output_size, '1200-jpg');
    assert.equal(webpRow.output_size, '1200-webp');

    await assert.rejects(
      () => db.query(`insert into public.watermark_stores (name, folder_code, output_size) values ('Shop Bad', 'ShopBad', '9999-png')`),
      (err) => err.code === '23514',
    );
  });
});
