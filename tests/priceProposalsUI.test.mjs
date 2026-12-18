import { dom } from './fixtures/notificationsDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';

HelmetProvider.canUseDOM = true;
const { default: AdminPriceListPage } = await import('../src/pages/Admin/AdminPriceListPage.jsx');
const { AuthContext } = await import('../src/context/authContext.js');

const TOKEN = '2026-12-18T04:17:55.123456+00:00';
const ITEM = {
  id: 1, brand: 'Kawasaki', model: 'KPT-52K', sku: null, name: 'HAMMER KIT', unit: 'bộ', price_retail: 2616000, price_wholesale: null,
  wholesale_min_qty: null, price_label: null, vat_included: true, price_date: '2026-04-01', note: '6 bộ/thùng', is_active: true,
  is_manual: false, manual_at: null, last_sync_id: 's1', updated_at: TOKEN,
};
const proposal = (overrides) => ({
  kind: 'update', status: 'open', sku: null, unit: 'bộ', min_gross: 2500000, median_gross: 2600000, max_gross: 2700400,
  order_count: 1, obs_count: 1, last_sale_date: '2026-12-18', vat_uncertain: false, decided_by_name: null, decided_at: null,
  decision_note: null, applied_item_id: null, updated_at: TOKEN, ...overrides,
});
const PROPOSALS = [
  proposal({ id: 11, item_id: 1, brand: 'Kawasaki', model: 'KPT-52K', name: 'HAMMER KIT', current_price: 2616000, proposed_price: 2700000, reason_code: 'sold_above', reason_text: 'Bán cao hơn bảng giá ở 1 đơn, cao nhất 2.700.400 đ.', vat_uncertain: true }),
  proposal({ id: 12, kind: 'create', item_id: null, brand: null, model: 'FR 3001', name: 'Máy cắt cỏ STIHL', unit: null, current_price: null, proposed_price: 3537000, min_gross: 3537000, max_gross: 3537000, reason_code: 'new_code', reason_text: 'Mã chưa có trong bảng giá, đã bán ở 1 đơn.' }),
  proposal({ id: 13, item_id: 2, brand: 'Makita', model: 'DHP490Z', name: 'Máy khoan pin', current_price: 1966000, proposed_price: 2775000, order_count: 2, reason_code: 'sold_above', reason_text: 'Bán cao hơn bảng giá ở 2 đơn.' }),
];
const DECIDED = [proposal({ id: 9, item_id: 1, brand: 'Kawasaki', model: 'KPT-52K', name: 'HAMMER KIT', status: 'rejected', current_price: 2616000, proposed_price: 2400000, reason_code: 'repeated_gap', reason_text: '', decided_by_name: 'Chị Quản Trị', decided_at: '2026-12-17T10:00:00Z', decision_note: 'Giá khách quen' })];
const OBSERVATIONS = [
  { source_key: 'NB-1#0', sale_date: '2026-12-18', order_id: 'NB-1', customer: 'Khách A', code_raw: 'KPT-52K', name_raw: 'Bộ búa hơi đục Kawasaki', qty: 1, unit_price: 2700400, price_basis: 'gross', basis_source: 'inferred', vat_rate: 8, gross_price: 2700400, evidence: true },
  { source_key: 'NB-2#0', sale_date: '2026-12-10', order_id: 'NB-2', customer: null, code_raw: 'KPT-52K', name_raw: 'Búa hơi', qty: 2, unit_price: 2314815, price_basis: 'net', basis_source: 'explicit', vat_rate: 8, gross_price: 2500000, evidence: false },
];

let root; let rpcCalls; let tableCalls; let rpcResult;
const body = () => document.body.textContent;
const buttons = () => [...document.querySelectorAll('button')];
const button = (label) => buttons().find((item) => item.textContent.trim() === label || item.getAttribute('aria-label') === label);
const rowFor = (text) => [...document.querySelectorAll('tbody tr')].find((row) => row.textContent.includes(text));
const dialog = () => document.querySelector('[role="dialog"]');
const input = (name) => dialog().querySelector(`[id$="-${name}"]`);
async function settle(ms = 20) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function click(element) { assert.ok(element, 'control exists'); await act(async () => { element.click(); }); await settle(); }
async function fill(element, value) {
  assert.ok(element, 'field exists');
  const proto = element.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value);
    element.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
}
async function submit() {
  await act(async () => { dialog().querySelector('form').requestSubmit(); });
  await settle();
}
async function mount(path = '/admin/bang-gia?tab=de-xuat') {
  if (root) await act(async () => { root.unmount(); });
  root = createRoot(document.querySelector('#root'));
  await act(async () => {
    root.render(React.createElement(HelmetProvider, null, React.createElement(MemoryRouter, { initialEntries: [path] },
      React.createElement(AuthContext.Provider, { value: { profile: { id: 'a1', role: 'admin', status: 'active' } } },
        React.createElement(AdminPriceListPage)))));
  });
  await settle(380);
}
const calls = (name) => rpcCalls.filter(([rpc]) => rpc === name).map(([, args]) => args);
const proposalQueries = () => tableCalls.filter((args) => args.table === 'price_list_proposals' && args.columns !== 'id');

test.beforeEach(() => {
  rpcCalls = []; tableCalls = []; rpcResult = null;
  globalThis.__priceRpc = async (name, args) => {
    rpcCalls.push([name, args]);
    if (rpcResult) {
      const custom = rpcResult(name, args);
      if (custom) return custom;
    }
    if (name === 'admin_price_list_brands') return { data: [{ brand: 'Kawasaki', active_count: 1, inactive_count: 0, manual_count: 0 }], error: null };
    if (name === 'admin_price_proposal_observations') return { data: OBSERVATIONS, error: null };
    if (name === 'admin_price_proposal_approve') return { data: { proposal: { id: args.p_id, status: 'approved' }, item: { ...ITEM, ...args.p_item, id: 99 } }, error: null };
    if (name === 'admin_price_proposal_reject') return { data: { id: args.p_id, status: 'rejected' }, error: null };
    return { data: null, error: null };
  };
  globalThis.__priceTable = async (args) => {
    tableCalls.push(args);
    if (args.table === 'price_proposal_runs') {
      return { data: { id: 3, run_date: '2026-12-18', window_start: '2026-11-19', report_files: 16, observations: 1134, candidates: 3, opened: 2, refreshed: 1, reopened: 0, superseded: 0, created_at: '2026-12-18T10:05:00Z' }, error: null };
    }
    if (args.table === 'price_list_proposals') {
      if (args.columns === 'id') return { data: null, count: PROPOSALS.length, error: null };
      const decided = args.filters.some(([op]) => op === 'neq');
      let list = decided ? DECIDED : PROPOSALS;
      for (const [op, key, value] of args.filters) if (op === 'eq' && key === 'kind') list = list.filter((p) => p.kind === value);
      return { data: list, count: list.length, error: null };
    }
    if (args.table === 'price_list_items' && args.single) return { data: ITEM, error: null };
    return { data: [], count: 0, error: null };
  };
});

test.after(async () => {
  if (root) await act(async () => { root.unmount(); });
});

test('proposals tab lists open proposals with flags, last run and evidence', async () => {
  await mount();
  const tab = buttons().find((item) => item.getAttribute('role') === 'tab' && item.textContent.startsWith('Đề xuất giá'));
  assert.equal(tab.getAttribute('aria-selected'), 'true');
  assert.match(tab.textContent, /3$/, 'open count badge');
  assert.ok(!button('Thêm mã'), 'the add button belongs to the list tab');
  assert.match(body(), /Tổng hợp lần cuối .* 16 báo cáo \(19\/11\/2026 → 18\/12\/2026\) · 1\.134 dòng đã bán · 2 đề xuất mới/);
  assert.deepEqual(proposalQueries().at(-1).filters, [['eq', 'status', 'open']]);
  assert.deepEqual(proposalQueries().at(-1).orders.slice(0, 2), [['order_count', false], ['last_sale_date', false]]);

  const kpt = rowFor('KPT-52K');
  assert.match(kpt.textContent, /Bán cao hơn bảng giá/);
  assert.match(kpt.textContent, /VAT chưa chắc/);
  assert.match(kpt.textContent, /\+3,2%/);
  assert.ok(!/Kiểm tra mã/.test(kpt.textContent));
  assert.match(rowFor('DHP490Z').textContent, /Kiểm tra mã/, 'gap of 41% is flagged');
  assert.match(rowFor('FR 3001').textContent, /Chưa có/);
  assert.match(rowFor('FR 3001').textContent, /Mã chưa có trong bảng giá/);

  await click(button('Các đơn đã bán Kawasaki KPT-52K'));
  assert.deepEqual(calls('admin_price_proposal_observations'), [{ p_id: 11 }]);
  const evidence = document.querySelector('[aria-label="Các đơn đã bán Kawasaki KPT-52K"]:not(button)');
  assert.match(evidence.textContent, /Khách A/);
  assert.match(evidence.textContent, /Chưa chắc/);
  assert.match(evidence.textContent, /Nếu chưa VAT: 2\.916\.432 ₫/);
  assert.match(evidence.textContent, /chưa VAT \(\+8%\)/);
  assert.equal((evidence.textContent.match(/Nếu /g) || []).length, 1, 'explicit lines have no alternative');
  assert.equal((evidence.textContent.match(/Căn cứ đề xuất/g) || []).length, 1);

  await click(buttons().find((item) => item.textContent === 'Thêm mã mới'));
  assert.deepEqual(proposalQueries().at(-1).filters, [['eq', 'status', 'open'], ['eq', 'kind', 'create']]);
  assert.ok(!rowFor('KPT-52K'));
});

test('approving an update opens the item prefilled and saves through the proposal RPC', async () => {
  await mount();
  await click(button('Duyệt Kawasaki KPT-52K'));
  assert.match(dialog().textContent, /Sửa giá · Kawasaki KPT-52K/);
  assert.match(dialog().textContent, /Giá bảng 2\.616\.000 ₫ → đề xuất 2\.700\.000 ₫ \(\+3,2%\)/);
  assert.match(dialog().textContent, /không ghi rõ giá gồm VAT/);
  assert.equal(input('priceRetail').value, '2.700.000');
  assert.equal(input('note').value, '6 bộ/thùng', 'other fields come from the item');
  assert.match(input('priceDate').value, /^\d{4}-\d{2}-\d{2}$/);
  assert.notEqual(input('priceDate').value, '2026-04-01');

  await fill(input('priceRetail'), '2.690.000');
  await click(button('Duyệt và lưu giá'));
  const [args] = calls('admin_price_proposal_approve');
  assert.equal(args.p_id, 11);
  assert.equal(args.p_expected_updated_at, TOKEN);
  assert.equal(args.p_item.price_retail, 2690000);
  assert.equal(args.p_item.model, 'KPT-52K');
  assert.equal(calls('admin_price_list_save').length, 0, 'never saves outside the proposal');
  assert.equal(dialog(), null);
  assert.ok(proposalQueries().length >= 2, 'list reloaded');
});

test('approving a new code requires a brand; a handled proposal shows the server message', async () => {
  await mount();
  await click(button('Duyệt FR 3001'));
  assert.match(dialog().textContent, /Thêm mã vào bảng giá/);
  assert.equal(input('model').value, 'FR 3001');
  assert.equal(input('name').value, 'Máy cắt cỏ STIHL');
  assert.equal(input('priceRetail').value, '3.537.000');
  await submit();
  assert.match(dialog().textContent, /Nhập hãng\./);
  assert.equal(calls('admin_price_proposal_approve').length, 0);

  await fill(input('brand'), 'STIHL');
  rpcResult = (name) => (name === 'admin_price_proposal_approve' ? { data: null, error: { code: '55000', message: 'x' } } : null);
  await submit();
  assert.match(dialog().textContent, /vừa được xử lý/);
  rpcResult = null;
  await submit();
  const args = calls('admin_price_proposal_approve').at(-1);
  assert.deepEqual([args.p_id, args.p_expected_updated_at, args.p_item.brand, args.p_item.price_retail], [12, null, 'STIHL', 3537000]);
  assert.match(args.p_item.search_text, /stihl/);
  assert.equal(dialog(), null);
});

test('reject asks for an optional note; decided proposals show who handled them', async () => {
  await mount();
  await click(button('Bỏ qua Kawasaki KPT-52K'));
  assert.match(dialog().textContent, /Bỏ qua đề xuất\?/);
  await fill(dialog().querySelector('textarea'), ' Giá khách quen ');
  await submit();
  assert.deepEqual(calls('admin_price_proposal_reject'), [{ p_id: 11, p_note: 'Giá khách quen' }]);
  assert.equal(dialog(), null);

  await click(buttons().find((item) => item.textContent === 'Đã xử lý'));
  assert.deepEqual(proposalQueries().at(-1).filters, [['neq', 'status', 'open']]);
  assert.deepEqual(proposalQueries().at(-1).orders[0], ['decided_at', false]);
  const row = rowFor('KPT-52K');
  assert.match(row.textContent, /Bỏ qua/);
  assert.match(row.textContent, /Chị Quản Trị/);
  assert.match(row.textContent, /Giá khách quen/);
  assert.ok(!button('Duyệt Kawasaki KPT-52K'));
});

test('the list tab stays the default and switching tabs keeps it in the URL', async () => {
  await mount('/admin/bang-gia');
  const [listTab, proposalsTab] = buttons().filter((item) => item.getAttribute('role') === 'tab');
  assert.equal(listTab.getAttribute('aria-selected'), 'true');
  assert.ok(button('Thêm mã'));
  assert.equal(proposalQueries().length, 0);
  await click(proposalsTab);
  assert.equal(proposalsTab.getAttribute('aria-selected'), 'true');
  assert.ok(proposalQueries().length > 0);
});
