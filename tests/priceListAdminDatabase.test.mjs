import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTIVE, ADMIN, SUSPENDED_ADMIN, counts, item, setupPriceListDb } from './fixtures/priceListDb.mjs';

const ITEM_SQL = 'select id, updated_at::text token, is_active, is_manual, price_retail::int, name from public.price_list_items';

async function setup(t) {
  const ctx = await setupPriceListDb(t);
  const { as, rows } = ctx;
  const one = async (sql, args) => (await rows(sql, args))[0];
  const byModel = async (model) => {
    await as('service_role');
    return one(`${ITEM_SQL} where model = $1`, [model]);
  };
  const save = async (id, token, data) => {
    await as('authenticated', ADMIN);
    return (await one('select public.admin_price_list_save($1, $2::timestamptz, $3::jsonb) r', [id, token, JSON.stringify(data)])).r;
  };
  const setActive = async (id, token, active) => {
    await as('authenticated', ADMIN);
    return (await one('select public.admin_price_list_set_active($1, $2::timestamptz, $3) r', [id, token, active])).r;
  };
  const release = async (id, token) => {
    await as('authenticated', ADMIN);
    return (await one('select public.admin_price_list_release($1, $2::timestamptz) r', [id, token])).r;
  };
  const history = async (id) => {
    await as('authenticated', ADMIN);
    return rows('select action, actor_name, changes from public.price_list_changes where item_id = $1 order by id', [id]);
  };
  return { ...ctx, byModel, save, setActive, release, history };
}

test('admin creates and edits items; each change marks the row manual and is logged with a diff', async (t) => {
  const { sync, byModel, save, history, rejects, as, rows } = await setup(t);
  await sync([item('3711'), item('4131')]);

  const created = await save(null, null, item('NEW-1', { brand: 'Bosch', sku: 'B-1', price_retail: 500000, search_text: 'bosch new-1 b-1' }));
  assert.equal(created.is_manual, true);
  assert.equal(created.is_active, true);
  assert.equal(created.last_sync_id, null);
  assert.equal(created.search_text, undefined, 'search_text is not returned');
  assert.equal(created.manual_by, ADMIN);
  const [createLog] = await history(created.id);
  assert.equal(createLog.action, 'create');
  assert.equal(createLog.actor_name, 'Chị Quản Trị');
  assert.deepEqual(createLog.changes.price_retail, [null, 500000]);
  assert.deepEqual(createLog.changes.sku, [null, 'B-1']);

  const before = await byModel('3711');
  assert.equal(before.is_manual, false);
  const edited = await save(before.id, before.token, item('3711', { price_retail: 1200, note: 'Giá mới' }));
  assert.equal(edited.price_retail, 1200);
  assert.equal(edited.is_manual, true);
  assert.deepEqual((await history(before.id)).map((row) => [row.action, row.changes]), [
    ['update', { price_retail: [1000, 1200], note: [null, 'Giá mới'] }],
  ]);

  // Saving the same values again changes nothing and logs nothing.
  const current = await byModel('3711');
  await save(current.id, current.token, item('3711', { price_retail: 1200, note: 'Giá mới' }));
  assert.equal((await byModel('3711')).token, current.token);
  assert.equal((await history(before.id)).length, 1);

  // Stale token, duplicate key, bad data, missing row.
  await rejects(save(before.id, before.token, item('3711', { price_retail: 1 })), '40001');
  await rejects(save(before.id, null, item('3711', { price_retail: 1 })), '40001');
  const other = await byModel('4131');
  await rejects(save(other.id, other.token, item('3711')), '23505');
  await rejects(save(null, null, item('4131')), '23505');
  await rejects(save(null, null, item('x', { brand: 'Bosch', model: 'Y', sku: 'b-1' })), '23505');
  await rejects(save(null, null, item('BAD', { name: '  ' })), '22023');
  await rejects(save(null, null, item('BAD', { price_retail: -1 })), '22023');
  await rejects(save(null, null, item('BAD', { price_retail: 1.5 })), '22023');
  await rejects(save(null, null, item('BAD', { price_date: '2026-13-40' })), '22023');
  await rejects(save(null, null, item('BAD', { wholesale_min_qty: 0 })), '22023');
  await rejects(save(999999, current.token, item('ZZ')), 'P0002');

  await as('service_role');
  assert.equal((await rows('select count(*)::int n from public.price_list_items')).at(0).n, 3);
});

test('deactivate, activate and release are logged; inactive rows are visible to admins only', async (t) => {
  const { sync, byModel, setActive, release, history, as, rows, rejects } = await setup(t);
  await sync([item('A1'), item('A2')]);

  let row = await byModel('A1');
  const off = await setActive(row.id, row.token, false);
  assert.equal(off.is_active, false);
  assert.equal(off.is_manual, true);

  await as('authenticated', ACTIVE);
  assert.deepEqual((await rows('select model from public.price_list_items')).map((r) => r.model), ['A2']);
  await rejects(rows('select * from public.admin_price_list_brands()'), '42501');
  assert.deepEqual(await rows('select * from public.price_list_changes'), [], 'history hidden from non-admins');

  await as('authenticated', ADMIN);
  assert.deepEqual((await rows('select model, is_active from public.price_list_items order by model')),
    [{ model: 'A1', is_active: false }, { model: 'A2', is_active: true }]);
  assert.deepEqual(await rows('select brand, active_count::int, inactive_count::int, manual_count::int from public.admin_price_list_brands()'),
    [{ brand: 'Makita', active_count: 1, inactive_count: 1, manual_count: 1 }]);

  // Same state again is a no-op.
  row = await byModel('A1');
  await setActive(row.id, row.token, false);
  assert.equal((await byModel('A1')).token, row.token);

  const on = await setActive(row.id, row.token, true);
  assert.equal(on.is_active, true);
  row = await byModel('A1');
  await rejects(release(row.id, 'epoch'), '40001');
  const released = await release(row.id, row.token);
  assert.equal(released.is_manual, false);
  assert.equal(released.manual_by, null);

  assert.deepEqual((await history(row.id)).map((r) => [r.action, r.changes]), [
    ['deactivate', { is_active: [true, false] }],
    ['activate', { is_active: [false, true] }],
    ['release', {}],
  ]);
});

test('only active admins may call admin RPCs or read history; nobody writes history directly', async (t) => {
  const { sync, byModel, as, rows, rejects } = await setup(t);
  await sync([item('P1')]);
  const row = await byModel('P1');
  const calls = [
    ['select public.admin_price_list_save(null, null, $1::jsonb)', [JSON.stringify(item('P2'))]],
    ['select public.admin_price_list_set_active($1, $2::timestamptz, false)', [row.id, row.token]],
    ['select public.admin_price_list_release($1, $2::timestamptz)', [row.id, row.token]],
    ['select * from public.admin_price_list_brands()', []],
  ];

  for (const [role, uid] of [['anon', ''], ['authenticated', ACTIVE], ['authenticated', SUSPENDED_ADMIN]]) {
    await as(role, uid);
    for (const [sql, args] of calls) await rejects(rows(sql, args), '42501');
  }
  await as('anon');
  await rejects(rows('select * from public.price_list_changes'), '42501');

  for (const uid of [ACTIVE, ADMIN]) {
    await as('authenticated', uid);
    await rejects(rows("insert into public.price_list_changes(item_id, action, actor_name) values ($1, 'update', 'x')", [row.id]), '42501');
    await rejects(rows('update public.price_list_items set price_retail = 1'), '42501');
    for (const helper of ['price_list_require_admin()', "price_list_diff('{}', '{}')", 'price_list_lock_item(1, now())']) {
      await rejects(rows(`select public.${helper}`), '42501');
    }
  }
  await as('service_role');
  assert.equal((await byModel('P1')).price_retail, 1000);
});

test('the CSV sync keeps manual rows, reports their differences and logs its own changes', async (t) => {
  const { sync, byModel, save, setActive, release, history, as, rows } = await setup(t);
  const base = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10'].map((model) => item(model));
  await sync(base);

  // S1: admin raises the price. S2: admin stops selling it. NEW: admin-only item, not in the CSV.
  const s1 = await byModel('S1');
  await save(s1.id, s1.token, item('S1', { price_retail: 5000 }));
  const s2 = await byModel('S2');
  await setActive(s2.id, s2.token, false);
  await save(null, null, item('WEB-ONLY'));

  // The CSV changes S1 and S3, and no longer lists S2 or S4.
  const csv = base
    .filter((row) => !['S2', 'S4'].includes(row.model))
    .map((row) => (['S1', 'S3'].includes(row.model) ? { ...row, price_retail: 1500 } : row))
    .concat(item('S2', { price_retail: 900 }));
  const result = await sync(csv);
  assert.deepEqual(counts(result.counts), { inserted: 0, updated: 1, unchanged: 6 });
  assert.equal(result.counts.manual_skipped, 2);
  assert.deepEqual(result.counts.manual_diffs.map((d) => [d.model, d.web_price, d.csv_price, d.web_active]),
    [['S1', 5000, 1500, true], ['S2', 1000, 900, false]]);
  assert.equal(result.summary.deactivated, 1, 'only S4');
  assert.equal(result.summary.manual_skipped, 2);

  const state = async (model) => {
    const row = await byModel(model);
    return [row.price_retail, row.is_active, row.is_manual];
  };
  assert.deepEqual(await state('S1'), [5000, true, true], 'manual price kept');
  assert.deepEqual(await state('S2'), [1000, false, true], 'manual deactivation kept');
  assert.deepEqual(await state('WEB-ONLY'), [1000, true, true], 'web-only item not deactivated');
  assert.deepEqual(await state('S3'), [1500, true, false]);
  assert.deepEqual(await state('S4'), [1000, false, false]);

  const s3 = await byModel('S3');
  const s4 = await byModel('S4');
  assert.deepEqual((await history(s3.id)).map((r) => [r.action, r.actor_name, r.changes]),
    [['sync_update', 'Đồng bộ CSV', { price_retail: [1000, 1500] }]]);
  assert.deepEqual((await history(s4.id)).map((r) => [r.action, r.changes]), [['sync_deactivate', { is_active: [true, false] }]]);

  await as('service_role');
  assert.equal((await rows('select manual_skipped from public.price_list_syncs where id = $1', [result.id]))[0].manual_skipped, 2);

  // After "Theo lại CSV" the next sync applies the CSV again (price and re-activation).
  const freshS1 = await byModel('S1');
  await release(freshS1.id, freshS1.token);
  const freshS2 = await byModel('S2');
  await release(freshS2.id, freshS2.token);
  const again = await sync(csv);
  assert.equal(again.counts.manual_skipped, 0);
  assert.deepEqual(await state('S1'), [1500, true, false]);
  assert.deepEqual(await state('S2'), [900, true, false]);
  assert.deepEqual((await history(freshS2.id)).map((r) => r.action), ['deactivate', 'release', 'sync_update']);
  assert.deepEqual((await history(freshS2.id)).at(-1).changes, { price_retail: [1000, 900], is_active: [false, true] });

  // The 20% guard ignores manual rows: 1 of 8 non-manual active rows missing is fine.
  const guard = await sync(csv.filter((row) => row.model !== 'S5'));
  assert.equal(guard.summary.deactivated, 1);
  assert.deepEqual(await state('WEB-ONLY'), [1000, true, true]);
});
