import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTIVE, ADMIN, item, setupPriceListDb } from './fixtures/priceListDb.mjs';

const RUN = { run_date: '2026-12-18', window_start: '2026-11-19', report_files: 2, observations: 2 };

const obs = (key, overrides = {}) => ({
  source_key: key, sale_date: '2026-12-18', order_id: key.split('#')[0], customer: 'Khách A', sales_entity: 'Minh Triết',
  code_raw: '3711', code_norm: '3711', name_raw: 'Máy 3711', qty: 1, unit_price: 1100, price_basis: 'gross',
  basis_source: 'explicit', vat_rate: 8, gross_price: 1100, includes_shipping: false, matched_item_id: null,
  match_status: 'matched', ...overrides,
});

const candidate = (overrides = {}) => ({
  proposal_key: 'item:0', kind: 'update', item_id: null, code_norm: '3711', brand: 'Makita', model: '3711', sku: null,
  name: 'Máy 3711', unit: 'cái', current_price: 1000, proposed_price: 1100, min_gross: 1100, median_gross: 1100,
  max_gross: 1100, order_count: 1, obs_count: 1, last_sale_date: '2026-12-18', window_start: '2026-11-19',
  vat_uncertain: false, reason_code: 'sold_above', reason_text: 'Bán cao hơn bảng giá', evidence_keys: ['NB-1#0'],
  ...overrides,
});

async function setup(t) {
  const ctx = await setupPriceListDb(t);
  const { as, rows, sync } = ctx;
  await sync([item('3711'), item('4131')]);
  await as('service_role');
  const ids = Object.fromEntries((await rows('select model, id from public.price_list_items')).map((r) => [r.model, r.id]));
  const runImport = async (observations, candidates, run = RUN) => {
    await as('service_role');
    return (await rows('select public.price_proposals_import($1::jsonb, $2::jsonb, $3::jsonb) r',
      [JSON.stringify(run), JSON.stringify(observations), JSON.stringify(candidates)]))[0].r;
  };
  const proposals = async () => {
    await as('service_role');
    return rows('select id, proposal_key, status, proposed_price::int, decision_note, updated_at::text token from public.price_list_proposals order by id');
  };
  const itemRow = async (model) => {
    await as('service_role');
    return (await rows('select id, updated_at::text token, price_retail::int, is_manual, price_date::text from public.price_list_items where model = $1', [model]))[0];
  };
  const admin = async (sql, args) => {
    await as('authenticated', ADMIN);
    return (await rows(sql, args))[0].r;
  };
  const update3711 = (overrides = {}) => candidate({ proposal_key: `item:${ids['3711']}`, item_id: ids['3711'], ...overrides });
  const obs3711 = (key, overrides = {}) => obs(key, { matched_item_id: ids['3711'], ...overrides });
  return { ...ctx, ids, runImport, proposals, itemRow, admin, update3711, obs3711 };
}

test('import stores observations idempotently, opens, refreshes and supersedes proposals', async (t) => {
  const { runImport, proposals, rows, as, update3711, obs3711, ids } = await setup(t);

  const first = await runImport([obs3711('NB-1#0'), obs('NB-2#0', { code_raw: 'FR 3001', code_norm: 'fr3001', match_status: 'unmatched' })], [
    update3711(),
    candidate({ proposal_key: 'code:fr3001', kind: 'create', brand: null, model: 'FR 3001', code_norm: 'fr3001', name: 'Máy cắt cỏ STIHL', current_price: null, proposed_price: 3537000, reason_code: 'new_code', evidence_keys: ['NB-2#0'] }),
  ]);
  assert.equal(first.observations, 2);
  assert.equal(first.opened, 2);
  assert.equal(first.open_total, 2);

  await as('service_role');
  const [before] = await rows("select first_seen_at::text f, updated_at::text u from public.price_sales_observations where source_key = 'NB-1#0'");

  // Same data again: nothing duplicated, open proposals refreshed in place.
  const second = await runImport([obs3711('NB-1#0'), obs('NB-2#0', { code_norm: 'fr3001', match_status: 'unmatched' })], [
    update3711({ proposed_price: 1200 }),
    candidate({ proposal_key: 'code:fr3001', kind: 'create', model: 'FR 3001', code_norm: 'fr3001', name: 'Máy cắt cỏ STIHL', proposed_price: 3537000, reason_code: 'new_code', evidence_keys: ['NB-2#0'] }),
  ]);
  assert.deepEqual([second.opened, second.refreshed, second.superseded], [0, 2, 0]);
  await as('service_role');
  assert.equal((await rows('select count(*)::int n from public.price_sales_observations'))[0].n, 2);
  const [after] = await rows("select first_seen_at::text f, updated_at::text u from public.price_sales_observations where source_key = 'NB-1#0'");
  assert.deepEqual(after, before, 'unchanged observation keeps its timestamps');
  assert.equal((await proposals()).find((p) => p.proposal_key === `item:${ids['3711']}`).proposed_price, 1200);

  // A run without the create candidate supersedes it; an empty run supersedes nothing.
  const third = await runImport([obs3711('NB-1#0')], [update3711()]);
  assert.equal(third.superseded, 1);
  const list = await proposals();
  assert.equal(list.find((p) => p.proposal_key === 'code:fr3001').status, 'superseded');
  assert.match(list.find((p) => p.proposal_key === 'code:fr3001').decision_note, /18\/12\/2026/);
  const empty = await runImport([], []);
  assert.equal(empty.superseded, 0);
  assert.equal((await proposals()).filter((p) => p.status === 'open').length, 1);

  await as('service_role');
  const runs = await rows('select candidates, opened, refreshed, superseded from public.price_proposal_runs order by id');
  assert.deepEqual(runs.map((r) => [r.candidates, r.opened, r.refreshed, r.superseded]), [[2, 2, 0, 0], [2, 0, 2, 0], [1, 0, 1, 1], [0, 0, 0, 0]]);
});

test('import rejects bad payloads', async (t) => {
  const { runImport, rejects, update3711, obs3711 } = await setup(t);
  await rejects(runImport([], [], { run_date: '2026-12-18' }), '22023');
  await rejects(runImport([obs3711('NB-1#0'), obs3711('NB-1#0')], []), '22023');
  await rejects(runImport([], [update3711(), update3711()]), '22023');
  await rejects(runImport([], [update3711({ item_id: 999999 })]), '22023');
  await rejects(runImport([], [update3711({ proposed_price: 0 })]), '22023');
  await rejects(runImport([obs3711('NB-1#0', { price_basis: 'x' })], []), '23514');
});

test('approve updates the item through admin_price_list_save and closes the proposal atomically', async (t) => {
  const { runImport, proposals, itemRow, admin, update3711, obs3711, rows, as, rejects } = await setup(t);
  await runImport([obs3711('NB-1#0')], [update3711()]);
  const [proposal] = await proposals();
  const target = await itemRow('3711');

  const approve = (id, token, data) => admin('select public.admin_price_proposal_approve($1, $2::timestamptz, $3::jsonb) r', [id, token, JSON.stringify(data)]);

  // Stale item token: nothing changes, the proposal stays open.
  await rejects(approve(proposal.id, '2000-01-01T00:00:00Z', item('3711', { price_retail: 1100 })), '40001');
  assert.equal((await proposals())[0].status, 'open');
  assert.equal((await itemRow('3711')).price_retail, 1000);

  const result = await approve(proposal.id, target.token, item('3711', { price_retail: 1100, price_date: '2026-12-18' }));
  assert.equal(result.proposal.status, 'approved');
  assert.equal(result.proposal.decided_by_name, 'Chị Quản Trị');
  assert.equal(result.proposal.applied_item_id, target.id);
  assert.equal(result.item.price_retail, 1100);
  const updated = await itemRow('3711');
  assert.deepEqual([updated.price_retail, updated.is_manual, updated.price_date], [1100, true, '2026-12-18']);
  await as('service_role');
  const [log] = await rows('select action, changes from public.price_list_changes where item_id = $1 order by id desc limit 1', [target.id]);
  assert.equal(log.action, 'update');
  assert.deepEqual(log.changes.price_retail, [1000, 1100]);

  // Already decided.
  await rejects(approve(proposal.id, updated.token, item('3711', { price_retail: 1200 })), '55000');
  await rejects(approve(999999, null, item('3711')), 'P0002');

  // Same evidence again: the decided proposal is not reopened; a new sale reopens it.
  const again = await runImport([obs3711('NB-1#0')], [update3711()]);
  assert.deepEqual([again.opened, again.reopened, again.kept_decided], [0, 0, 1]);
  const fresh = await runImport([obs3711('NB-1#0'), obs3711('NB-9#0', { unit_price: 1300, gross_price: 1300 })],
    [update3711({ proposed_price: 1300, evidence_keys: ['NB-9#0'] })]);
  assert.equal(fresh.reopened, 1);
  assert.deepEqual((await proposals()).map((p) => p.status), ['approved', 'open']);
});

test('approve creates a new item for a create proposal; reject keeps a note; evidence is listed', async (t) => {
  const { runImport, proposals, admin, rows, as, rejects, update3711, obs3711, ids } = await setup(t);
  await runImport([
    obs3711('NB-1#0'), obs3711('NB-0#0', { sale_date: '2026-10-01' }), obs3711('NB-3#0', { sale_date: '2026-12-10', unit_price: 900, gross_price: 900 }),
    obs('NB-2#0', { code_raw: 'FR 3001', code_norm: 'fr3001', match_status: 'unmatched', unit_price: 3275000, gross_price: 3537000, price_basis: 'net', basis_source: 'inferred' }),
  ], [
    update3711(),
    candidate({ proposal_key: 'code:fr3001', kind: 'create', brand: null, model: 'FR 3001', code_norm: 'fr3001', name: 'Máy cắt cỏ STIHL', current_price: null, proposed_price: 3537000, reason_code: 'new_code', vat_uncertain: true, evidence_keys: ['NB-2#0'] }),
  ]);
  const list = await proposals();
  const update = list.find((p) => p.proposal_key.startsWith('item:'));
  const create = list.find((p) => p.proposal_key === 'code:fr3001');

  const evidence = await admin('select public.admin_price_proposal_observations($1) r', [update.id]);
  assert.deepEqual(evidence.map((o) => [o.source_key, o.evidence]), [['NB-1#0', true], ['NB-3#0', false]], 'older than the window is left out');

  const created = await admin('select public.admin_price_proposal_approve($1, null, $2::jsonb) r', [create.id, JSON.stringify(
    item('FR 3001', { brand: 'STIHL', name: 'Máy cắt cỏ STIHL', price_retail: 3537000, search_text: 'stihl fr 3001 may cat co stihl' }),
  )]);
  assert.equal(created.item.brand, 'STIHL');
  assert.equal(created.item.is_manual, true);
  assert.equal(created.proposal.applied_item_id, created.item.id);
  await as('service_role');
  assert.equal((await rows("select count(*)::int n from public.price_list_items where brand = 'STIHL'"))[0].n, 1);

  const rejected = await admin('select public.admin_price_proposal_reject($1, $2) r', [update.id, '  Giá khách quen  ']);
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.decision_note, 'Giá khách quen');
  await rejects(admin('select public.admin_price_proposal_reject($1, null) r', [update.id]), '55000');

  // The item itself is untouched by a rejection.
  await as('service_role');
  assert.equal((await rows('select price_retail::int p from public.price_list_items where id = $1', [ids['3711']]))[0].p, 1000);
});

test('only admins read proposals and call the admin RPCs; only service_role imports', async (t) => {
  const { runImport, proposals, as, rows, rejects, update3711, obs3711 } = await setup(t);
  await runImport([obs3711('NB-1#0')], [update3711()]);
  const [proposal] = await proposals();

  for (const [role, uid] of [['authenticated', ACTIVE], ['anon', '']]) {
    await as(role, uid);
    for (const table of ['price_list_proposals', 'price_sales_observations', 'price_proposal_runs']) {
      if (role === 'anon') await rejects(rows(`select * from public.${table}`), '42501');
      else assert.equal((await rows(`select * from public.${table}`)).length, 0, `${table} hidden from ${role}`);
    }
    await rejects(rows('select public.price_proposals_import($1::jsonb, $2::jsonb, $3::jsonb)', [JSON.stringify(RUN), '[]', '[]']), '42501');
    await rejects(rows('select public.admin_price_proposal_reject($1, null)', [proposal.id]), '42501');
    await rejects(rows('select public.admin_price_proposal_observations($1)', [proposal.id]), '42501');
    await rejects(rows("update public.price_list_proposals set status = 'approved'"), '42501');
  }

  await as('authenticated', ADMIN);
  assert.equal((await rows('select * from public.price_list_proposals')).length, 1);
  await rejects(rows('select public.price_proposals_import($1::jsonb, $2::jsonb, $3::jsonb)', [JSON.stringify(RUN), '[]', '[]']), '42501');
  await rejects(rows("update public.price_list_proposals set status = 'approved'"), '42501');
});
