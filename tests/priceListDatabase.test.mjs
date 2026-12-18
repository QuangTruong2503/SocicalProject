import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTIVE, SUSPENDED, counts, item, setupPriceListDb } from './fixtures/priceListDb.mjs';

const setup = (t, withTrgm = true) => setupPriceListDb(t, { withTrgm });

test('migration installs the trigram index when pg_trgm exists and still runs without it', async (t) => {
  const withTrgm = await setup(t, true);
  await withTrgm.db.exec('reset role');
  const indexes = (await withTrgm.rows("select indexname from pg_indexes where tablename = 'price_list_items'")).map((row) => row.indexname);
  assert.ok(indexes.includes('price_list_items_search_text_trgm_idx'));
  assert.ok(indexes.includes('price_list_items_item_key_idx'));

  const without = await setup(t, false);
  await without.db.exec('reset role');
  const plain = (await without.rows("select indexname from pg_indexes where tablename = 'price_list_items'")).map((row) => row.indexname);
  assert.ok(!plain.includes('price_list_items_search_text_trgm_idx'));
});

test('service_role upserts, counts inserted/updated/unchanged and soft-deactivates missing items', async (t) => {
  const { as, rows, sync, rejects, startSync, importBatch } = await setup(t);
  const bosch = [
    item('GSB 600', { brand: 'Bosch', sku: '06011A03K0', search_text: 'bosch gsb 600 06011a03k0' }),
    item('GSB 600', { brand: 'Bosch', sku: '06011A03K1', unit: 'bộ', search_text: 'bosch gsb 600 06011a03k1' }),
  ];
  const base = [...bosch, ...['3711', '4131', '4327', '4328', '6412', '6413', '6501', '6906'].map((model) => item(model))];

  const first = await sync(base);
  assert.deepEqual(counts(first.counts), { inserted: 10, updated: 0, unchanged: 0 });
  assert.equal(first.summary.deactivated, 0);

  await as('service_role');
  const before = await rows("select item_key, updated_at from public.price_list_items where model = '3711'");
  assert.equal(before[0].item_key, 'makita|3711');
  assert.equal((await rows("select count(*)::int n from public.price_list_items where model = 'GSB 600'"))[0].n, 2);

  const same = await sync(base);
  assert.deepEqual(counts(same.counts), { inserted: 0, updated: 0, unchanged: 10 });
  await as('service_role');
  const after = await rows("select updated_at, last_sync_id from public.price_list_items where model = '3711'");
  assert.equal(after[0].updated_at.getTime(), before[0].updated_at.getTime(), 'unchanged rows keep updated_at');
  assert.equal(after[0].last_sync_id, same.id);

  // Price change + one missing item (1 of 10 = 10%, under the 20% guard).
  const changed = base.filter((row) => row.model !== '6906').map((row) => (row.model === '3711' ? { ...row, price_retail: 2000 } : row));
  const second = await sync(changed);
  assert.deepEqual(counts(second.counts), { inserted: 0, updated: 1, unchanged: 8 });
  assert.equal(second.summary.deactivated, 1);
  await as('service_role');
  assert.deepEqual(await rows("select is_active, price_retail::int from public.price_list_items where model in ('6906', '3711') order by model"),
    [{ is_active: true, price_retail: 2000 }, { is_active: false, price_retail: 1000 }]);
  assert.equal((await rows('select count(*)::int n from public.price_list_items'))[0].n, 10, 'no row deleted or duplicated');

  // Re-activating counts as updated.
  const back = await sync(base);
  assert.deepEqual(counts(back.counts), { inserted: 0, updated: 2, unchanged: 8 });
  assert.equal((await rows('select count(*)::int n from public.price_list_items where is_active'))[0].n, 10);

  const log = await rows("select status, total_rows, inserted, updated, unchanged, deactivated, finished_at is not null done from public.price_list_syncs where id = $1", [back.id]);
  assert.deepEqual(log[0], { status: 'completed', total_rows: 10, inserted: 0, updated: 2, unchanged: 8, deactivated: 0, done: true });

  // Duplicate keys within a batch and finished syncs are rejected.
  const dupSync = await startSync();
  await rejects(importBatch(dupSync, [item('A1'), item('a1')]), '22023');
  await rejects(importBatch(back.id, [item('A2')]), '22023');
});

test('large deactivation is blocked unless explicitly allowed', async (t) => {
  const { as, rows, sync, rejects } = await setup(t);
  const base = ['1', '2', '3', '4', '5'].map((model) => item(`M${model}`));
  await sync(base);

  await rejects(sync(base.slice(0, 3)), '22023');
  await as('service_role');
  assert.equal((await rows('select count(*)::int n from public.price_list_items where is_active'))[0].n, 5);
  assert.equal((await rows("select count(*)::int n from public.price_list_syncs where status = 'running'"))[0].n, 1);

  const allowed = await sync(base.slice(0, 3), true);
  assert.equal(allowed.summary.deactivated, 2);
});

test('only active users can read; nobody but service_role can write or run sync RPCs', async (t) => {
  const { as, rows, sync, rejects } = await setup(t);
  await sync([item('R1'), item('R2', { brand: 'Bosch', price_date: '2026-12-02' })]);
  await sync([item('R1')], true);

  await as('anon');
  await rejects(rows('select * from public.price_list_items'), '42501');
  await rejects(rows('select * from public.price_list_syncs'), '42501');
  await rejects(rows('select * from public.price_list_brands()'), '42501');

  await as('authenticated', SUSPENDED);
  assert.deepEqual(await rows('select * from public.price_list_items'), []);
  assert.deepEqual(await rows('select * from public.price_list_syncs'), []);
  await rejects(rows('select * from public.price_list_brands()'), '42501');

  await as('authenticated', ACTIVE);
  assert.deepEqual((await rows('select model from public.price_list_items')).map((row) => row.model), ['R1'], 'inactive rows hidden');
  assert.equal((await rows('select * from public.price_list_syncs')).length, 2);
  assert.deepEqual(await rows('select brand, item_count::int, latest_price_date::text from public.price_list_brands()'),
    [{ brand: 'Makita', item_count: 1, latest_price_date: '2026-11-18' }]);
  assert.equal((await rows("select count(*)::int n from public.price_list_items where search_text ilike '%' || 'r1' || '%'"))[0].n, 1);

  await rejects(rows("insert into public.price_list_items(brand, model, name, search_text) values ('X', 'Y', 'Z', 'x')"), '42501');
  await rejects(rows('update public.price_list_items set price_retail = 1'), '42501');
  await rejects(rows('delete from public.price_list_items'), '42501');
  await rejects(rows("insert into public.price_list_syncs(source_file) values ('x')"), '42501');
  await rejects(rows("update public.price_list_syncs set status = 'failed'"), '42501');
  await rejects(rows('delete from public.price_list_syncs'), '42501');
  await rejects(rows("select public.price_list_import_batch(gen_random_uuid(), '[]'::jsonb)"), '42501');
  await rejects(rows('select public.price_list_finish_sync(gen_random_uuid(), 0, 0, 0, 0, true, 0)'), '42501');
});
