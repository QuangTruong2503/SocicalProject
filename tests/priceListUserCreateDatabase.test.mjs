import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTIVE, ADMIN, SUSPENDED, SUSPENDED_ADMIN, item, setupPriceListDb } from './fixtures/priceListDb.mjs';

// price_list_user_create: supabase/migrations/20261219033524_price_list_user_create.sql
const ITEM_SQL = 'select id, updated_at::text token, is_active, is_manual, manual_by, price_retail::int, name from public.price_list_items';

async function setup(t) {
  const ctx = await setupPriceListDb(t);
  const { as, rows } = ctx;
  const one = async (sql, args) => (await rows(sql, args))[0];
  const create = async (data, uid = ACTIVE, role = 'authenticated') => {
    await as(role, uid);
    return (await one('select public.price_list_user_create($1::jsonb) r', [JSON.stringify(data)])).r;
  };
  const byModel = async (model) => {
    await as('service_role');
    return one(`${ITEM_SQL} where model = $1`, [model]);
  };
  const history = async (id) => {
    await as('service_role');
    return rows('select action, actor_id, actor_name, changes from public.price_list_changes where item_id = $1 order by id', [id]);
  };
  const count = async () => {
    await as('service_role');
    return (await one('select count(*)::int n from public.price_list_items')).n;
  };
  return { ...ctx, create, byModel, history, count };
}

test('an active user creates a new code: active, "Nhập tay", logged as a create with their name', async (t) => {
  const { create, byModel, history, as, rows, sync } = await setup(t);

  const created = await create(item('NEW-1', { brand: 'Bosch', sku: 'B-1', price_retail: 500000, search_text: 'bosch new-1 b-1' }));
  assert.equal(created.is_active, true);
  assert.equal(created.is_manual, true);
  assert.equal(created.manual_by, ACTIVE);
  assert.ok(created.manual_at);
  assert.equal(created.last_sync_id, null);
  assert.equal(created.price_retail, 500000);
  assert.equal(created.search_text, undefined, 'same shape as admin_price_list_save: search_text is not returned');
  assert.equal(created.item_key, undefined);

  const [log] = await history(created.id);
  assert.equal(log.action, 'create');
  assert.equal(log.actor_id, ACTIVE);
  assert.equal(log.actor_name, 'Nhân viên');
  assert.deepEqual(log.changes.price_retail, [null, 500000]);
  assert.deepEqual(log.changes.sku, [null, 'B-1']);
  assert.deepEqual(log.changes.is_active, [null, true]);

  // Every active user finds it right away.
  await as('authenticated', ACTIVE);
  assert.deepEqual((await rows('select model from public.price_list_items')).map((row) => row.model), ['NEW-1']);

  // Admins may use it too; the history names them.
  const byAdmin = await create(item('NEW-2'), ADMIN);
  assert.equal((await history(byAdmin.id))[0].actor_name, 'Chị Quản Trị');

  // "Nhập tay": a CSV without the code does not deactivate it; a CSV with the same key does not overwrite it.
  await sync([item('CSV-1'), item('NEW-2', { price_retail: 1 })]);
  assert.deepEqual(
    [(await byModel('NEW-1')).is_active, (await byModel('NEW-2')).price_retail],
    [true, 1000],
  );
});

test('a key that already exists is refused (23505), whether the row is active or not, and the row is untouched', async (t) => {
  const { create, byModel, count, sync, as, rows, rejects } = await setup(t);
  await sync([item('3711'), item('4131'), item('GSB 600', { brand: 'Bosch', sku: '06011A03K0', search_text: 'bosch gsb 600' })]);
  // 4131 stops being sold by the next sync (kept, is_active = false).
  await sync([item('3711'), item('GSB 600', { brand: 'Bosch', sku: '06011A03K0', search_text: 'bosch gsb 600' })], true);
  const active = await byModel('3711');
  const inactive = await byModel('4131');
  assert.equal(inactive.is_active, false);
  const before = await count();

  const message = async (data) => {
    await as('authenticated', ACTIVE);
    try {
      await rows('select public.price_list_user_create($1::jsonb)', [JSON.stringify(data)]);
    } catch (error) {
      assert.equal(error.code, '23505');
      return error.message;
    }
    assert.fail('expected 23505');
    return '';
  };

  assert.equal(await message(item('3711', { price_retail: 1, name: 'Ghi đè' })), 'Đã có mã Makita 3711 trong bảng giá.');
  assert.equal(await message(item('4131', { price_retail: 1 })), 'Đã có mã Makita 4131 trong bảng giá (đang ngưng bán).');
  // The key is brand + (SKU, else model), case-insensitive, after trimming.
  assert.match(await message(item('  khac  ', { brand: ' BOSCH ', sku: '06011a03k0', search_text: 'bosch khac' })), /Đã có mã Bosch 06011A03K0/);
  await rejects(create(item(' 3711 ', { brand: 'makita' })), '23505');

  const created = await create(item('NEW-1'));
  await rejects(create(item('new-1', { name: 'Lần 2' })), '23505');

  assert.equal(await count(), before + 1);
  assert.deepEqual(await byModel('3711'), active, 'active row unchanged');
  assert.deepEqual(await byModel('4131'), inactive, 'inactive row stays inactive and unchanged');
  assert.equal((await byModel('NEW-1')).id, created.id);
});

test('anon, suspended and signed-out callers are refused (42501)', async (t) => {
  const { create, count, rejects } = await setup(t);
  await rejects(create(item('X1'), '', 'anon'), '42501');
  await rejects(create(item('X1'), ''), '42501');
  await rejects(create(item('X1'), SUSPENDED), '42501');
  await rejects(create(item('X1'), SUSPENDED_ADMIN), '42501');
  assert.equal(await count(), 0);
});

test('active users still cannot edit, deactivate, re-activate, release or write the table directly', async (t) => {
  const { sync, byModel, create, as, rows, rejects } = await setup(t);
  await sync([item('P1')]);
  const row = await byModel('P1');
  const mine = await create(item('MINE'));

  await as('authenticated', ACTIVE);
  for (const [sql, args] of [
    ['select public.admin_price_list_save($1, $2::timestamptz, $3::jsonb)', [row.id, row.token, JSON.stringify(item('P1', { price_retail: 1 }))]],
    ['select public.admin_price_list_save(null, null, $1::jsonb)', [JSON.stringify(item('P2'))]],
    ['select public.admin_price_list_set_active($1, $2::timestamptz, false)', [row.id, row.token]],
    ['select public.admin_price_list_release($1, $2::timestamptz)', [mine.id, (await byModel('MINE')).token]],
  ]) {
    await as('authenticated', ACTIVE);
    await rejects(rows(sql, args), '42501');
  }

  await as('authenticated', ACTIVE);
  await rejects(rows(
    `insert into public.price_list_items (brand, model, name, search_text) values ('Makita', 'DIRECT', 'x', 'x')`,
  ), '42501');
  await rejects(rows('update public.price_list_items set price_retail = 1'), '42501');
  await rejects(rows('delete from public.price_list_items'), '42501');
  await rejects(rows("insert into public.price_list_changes(item_id, action, actor_name) values ($1, 'create', 'x')", [row.id]), '42501');

  const after = await byModel('P1');
  assert.deepEqual([after.price_retail, after.is_active, after.is_manual, after.token], [1000, true, false, row.token]);
  assert.equal((await byModel('MINE')).is_manual, true, 'own code cannot be released either');
  assert.equal(await byModel('P2'), undefined);
});

test('bad data is refused with 22023 and nothing is written', async (t) => {
  const { create, count, rejects, as, rows } = await setup(t);
  const long = (length) => 'x'.repeat(length);
  const bad = [
    item('BAD', { brand: '' }),
    item('BAD', { brand: null }),
    item('', {}),
    item('BAD', { model: '   ' }),
    item('BAD', { name: '  ' }),
    item('BAD', { search_text: '' }),
    item('BAD', { search_text: undefined }),
    item('BAD', { price_retail: -1 }),
    item('BAD', { price_wholesale: -5 }),
    item('BAD', { price_retail: 1.5 }),
    item('BAD', { wholesale_min_qty: 0 }),
    item('BAD', { wholesale_min_qty: -2 }),
    item('BAD', { price_date: '2026-13-40' }),
    item('BAD', { vat_included: 'có' }),
    item('BAD', { brand: long(61) }),
    item(long(121)),
    item('BAD', { sku: long(61) }),
    item('BAD', { name: long(301) }),
    item('BAD', { unit: long(31) }),
    item('BAD', { price_retail: null, price_label: long(61) }),
    item('BAD', { note: long(501) }),
  ];
  for (const data of bad) await rejects(create(data), '22023');

  await as('authenticated', ACTIVE);
  for (const payload of ['[]', '"text"', '1', 'null']) {
    await rejects(rows(`select public.price_list_user_create('${payload}'::jsonb)`), '22023');
  }
  await rejects(rows('select public.price_list_user_create(null)'), '22023');
  assert.equal(await count(), 0);

  // Exactly at the limits (MAX_TEXT in src/utils/priceListAdmin.js) is fine; text is trimmed first.
  const ok = await create(item(long(120), {
    brand: long(60), sku: ` ${long(60)} `, name: long(300), unit: long(30), price_retail: null, price_label: long(60), note: long(500),
    wholesale_min_qty: 1, price_wholesale: 0,
  }));
  assert.equal(ok.sku, long(60));
  assert.equal(ok.price_retail, null);
  assert.equal(await count(), 1);
});
