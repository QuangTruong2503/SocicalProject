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
const { default: PriceList } = await import('../src/pages/PriceList/PriceList.jsx');
const { AuthContext } = await import('../src/context/authContext.js');

const TOKEN = '2026-12-18T04:17:55.123456+00:00';
const base = {
  sku: null, unit: 'cái', price_wholesale: null, wholesale_min_qty: null, price_label: null, vat_included: true,
  price_date: '2026-12-02', note: null, is_active: true, is_manual: false, manual_at: null, last_sync_id: 's1', updated_at: TOKEN,
};
const ITEMS = [
  { ...base, id: 1, brand: 'Bosch', model: 'GSB 600', sku: '06011A03K0', name: 'Khoan động lực GSB 600', price_retail: 976000 },
  { ...base, id: 2, brand: 'Makita', model: 'HP1630', name: 'Máy khoan búa', price_retail: 1200000, is_active: false, is_manual: true, last_sync_id: null },
];
const HISTORY = [
  { id: 9, action: 'update', actor_name: 'Chị Quản Trị', changes: { price_retail: [976000, 1020000] }, created_at: '2026-12-18T05:00:00Z' },
  { id: 8, action: 'sync_update', actor_name: 'Đồng bộ CSV', changes: { note: [null, 'Mới'] }, created_at: '2026-12-17T05:00:00Z' },
];

let root; let rpcCalls; let tableCalls; let rpcResult;
const body = () => document.body.textContent;
const buttons = () => [...document.querySelectorAll('button')];
const button = (label) => buttons().find((item) => item.textContent.trim() === label || item.getAttribute('aria-label') === label);
const rowFor = (model) => [...document.querySelectorAll('tbody tr')].find((row) => row.textContent.includes(model));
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

async function mount(element, profile = { id: 'a1', role: 'admin', status: 'active' }) {
  if (root) await act(async () => { root.unmount(); });
  root = createRoot(document.querySelector('#root'));
  await act(async () => {
    root.render(React.createElement(HelmetProvider, null, React.createElement(MemoryRouter, null,
      React.createElement(AuthContext.Provider, { value: { profile } }, element))));
  });
  await settle(380);
}

test.beforeEach(async () => {
  rpcCalls = []; tableCalls = []; rpcResult = null;
  globalThis.__priceRpc = async (name, args) => {
    rpcCalls.push([name, args]);
    if (name === 'admin_price_list_brands') {
      return { data: [{ brand: 'Bosch', active_count: 1, inactive_count: 0, manual_count: 0 }, { brand: 'Makita', active_count: '0', inactive_count: 1, manual_count: 1 }], error: null };
    }
    if (name === 'price_list_brands') return { data: [{ brand: 'Bosch', item_count: 1, latest_price_date: null }], error: null };
    if (rpcResult) return rpcResult(name, args);
    const id = args.p_id ?? 99;
    return { data: { ...base, ...ITEMS.find((item) => item.id === id), ...args.p_item, id }, error: null };
  };
  globalThis.__priceTable = async (args) => {
    tableCalls.push(args);
    if (args.table === 'price_list_syncs') return { data: null, error: null };
    if (args.table === 'price_list_changes') return { data: HISTORY, error: null };
    const id = args.filters.find(([op, key]) => op === 'eq' && key === 'id')?.[2];
    if (args.single) return { data: ITEMS.find((item) => item.id === id) ?? null, error: null };
    let items = ITEMS;
    for (const [op, key, value] of args.filters) if (op === 'eq') items = items.filter((item) => item[key] === value);
    return { data: items, count: items.length, error: null };
  };
});

test('admin list shows status badges, filters by status and confirms before deactivating', async () => {
  await mount(React.createElement(AdminPriceListPage));
  assert.match(rowFor('GSB 600').textContent, /Đang bán/);
  const makita = rowFor('HP1630');
  assert.match(makita.textContent, /Ngưng bán/);
  assert.match(makita.textContent, /Nhập tay/);
  assert.ok(makita.querySelector('[aria-label="Theo lại CSV Makita HP1630"]'));
  assert.ok(!rowFor('GSB 600').querySelector('[aria-label^="Theo lại CSV"]'), 'release only for manual rows');
  assert.match(body(), /Ngưng bán1/, 'status chip counts from admin_price_list_brands');

  await click(buttons().find((item) => item.textContent.startsWith('Nhập tay')));
  assert.deepEqual(tableCalls.at(-1).filters, [['eq', 'is_manual', true]]);
  assert.deepEqual(tableCalls.at(-1).range, [0, 49]);
  assert.ok(!rowFor('GSB 600'));
  await click(buttons().find((item) => item.textContent.startsWith('Tất cả')));

  await click(button('Ngưng bán Bosch GSB 600 [06011A03K0]'));
  assert.match(dialog().textContent, /Ngưng bán mã này\?/);
  assert.equal(rpcCalls.filter(([name]) => name === 'admin_price_list_set_active').length, 0, 'nothing before confirming');
  await click([...dialog().querySelectorAll('button')].find((item) => item.textContent === 'Ngưng bán'));
  assert.deepEqual(rpcCalls.find(([name]) => name === 'admin_price_list_set_active')[1], { p_id: 1, p_expected_updated_at: TOKEN, p_active: false });
  assert.equal(dialog(), null);

  await click(button('Mở bán Makita HP1630'));
  assert.deepEqual(rpcCalls.filter(([name]) => name === 'admin_price_list_set_active').at(-1)[1], { p_id: 2, p_expected_updated_at: TOKEN, p_active: true });

  await click(button('Theo lại CSV Makita HP1630'));
  assert.match(dialog().textContent, /nếu mã không có trong file thì sẽ bị ngưng bán/);
  await click([...dialog().querySelectorAll('button')].find((item) => item.textContent === 'Theo lại CSV'));
  assert.deepEqual(rpcCalls.find(([name]) => name === 'admin_price_list_release')[1], { p_id: 2, p_expected_updated_at: TOKEN });
});

test('add dialog validates, then saves a new item with search_text', async () => {
  await mount(React.createElement(AdminPriceListPage));
  await click(button('Thêm mã'));
  assert.match(dialog().textContent, /Thêm mã vào bảng giá/);
  assert.match(dialog().textContent, /không ghi đè và không ngưng bán/);

  await submit();
  assert.match(dialog().textContent, /Nhập hãng\./);
  assert.match(dialog().textContent, /Nhập giá lẻ, hoặc chọn "Chưa có giá"/);
  assert.equal(input('brand').getAttribute('aria-invalid'), 'true');
  assert.equal(rpcCalls.filter(([name]) => name === 'admin_price_list_save').length, 0);

  await fill(input('brand'), 'Bosch');
  await fill(input('model'), 'GWS 060');
  await fill(input('name'), 'Máy mài góc');
  await fill(input('priceRetail'), '1.250.000');
  assert.equal(input('priceRetail').value, '1.250.000');
  await click([...dialog().querySelectorAll('label')].find((label) => label.textContent.includes('Có giá sỉ')).querySelector('input'));
  await fill(input('priceWholesale'), '1100000');
  await fill(input('wholesaleMinQty'), '5');
  await submit();

  const [, args] = rpcCalls.find(([name]) => name === 'admin_price_list_save');
  assert.equal(args.p_id, null);
  assert.equal(args.p_expected_updated_at, null);
  assert.deepEqual(
    { ...args.p_item, price_date: undefined },
    {
      brand: 'Bosch', model: 'GWS 060', sku: null, name: 'Máy mài góc', unit: 'cái', price_retail: 1250000, price_label: null,
      price_wholesale: 1100000, wholesale_min_qty: 5, vat_included: true, price_date: undefined, note: null,
      search_text: 'bosch gws 060 may mai goc',
    },
  );
  assert.match(args.p_item.price_date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(dialog(), null, 'closes after saving');
});

test('edit dialog reloads the row, saves with its token and handles a concurrent change', async () => {
  await mount(React.createElement(AdminPriceListPage));
  await click(button('Sửa Bosch GSB 600 [06011A03K0]'));
  assert.deepEqual(tableCalls.at(-1).filters, [['eq', 'id', 1]], 'fresh read of the row');
  assert.match(dialog().textContent, /Sửa giá · Bosch GSB 600/);
  assert.match(dialog().textContent, /Sau khi lưu, dòng này được đánh dấu Nhập tay/);
  assert.equal(input('priceRetail').value, '976.000');

  await fill(input('sku'), '');
  assert.match(dialog().textContent, /lần sync sau có thể thêm lại dòng cũ/);
  await fill(input('sku'), '06011A03K0');
  assert.doesNotMatch(dialog().textContent, /lần sync sau có thể thêm lại dòng cũ/);

  await fill(input('priceRetail'), '1020000');
  rpcResult = () => ({ data: null, error: { code: '40001', message: 'Dòng đã bị thay đổi, hãy tải lại.' } });
  await submit();
  const [, args] = rpcCalls.find(([name]) => name === 'admin_price_list_save');
  assert.equal(args.p_id, 1);
  assert.equal(args.p_expected_updated_at, TOKEN, 'token passed through unchanged (microseconds kept)');
  assert.equal(args.p_item.price_retail, 1020000);
  assert.match(dialog().textContent, /vừa được người khác thay đổi/);

  const reads = tableCalls.filter((call) => call.single).length;
  await click(button('Tải lại (bỏ phần đang sửa)'));
  assert.equal(tableCalls.filter((call) => call.single).length, reads + 1);
  assert.equal(input('priceRetail').value, '976.000', 'form reset to the latest row');
  assert.doesNotMatch(dialog().textContent, /vừa được người khác thay đổi/);

  rpcResult = () => ({ data: null, error: { code: '23505', message: 'Đã có mã Bosch X trong bảng giá.' } });
  await submit();
  assert.match(dialog().textContent, /Đã có mã Bosch X trong bảng giá\./);
  assert.ok(!button('Tải lại (bỏ phần đang sửa)'));
});

test('history drawer lists changes with labels and diffs', async () => {
  await mount(React.createElement(AdminPriceListPage));
  await click(button('Lịch sử Bosch GSB 600 [06011A03K0]'));
  const call = tableCalls.find((args) => args.table === 'price_list_changes');
  assert.deepEqual(call.filters, [['eq', 'item_id', 1]]);
  const text = dialog().textContent;
  assert.match(text, /Lịch sử · Bosch GSB 600 \[06011A03K0\]/);
  assert.match(text, /Sửa.*Chị Quản Trị.*Giá lẻ: 976\.000 ₫ → 1\.020\.000 ₫/);
  assert.match(text, /CSV cập nhật.*Đồng bộ CSV.*Ghi chú: — → Mới/);
});

test('/bang-gia shows Sửa and the admin link to admins only', async () => {
  await mount(React.createElement(PriceList), { id: 'u1', role: 'user', status: 'active' });
  assert.ok(rowFor('GSB 600'));
  assert.ok(!button('Sửa giá GSB 600'));
  assert.doesNotMatch(document.querySelector('#root').textContent, /Quản trị bảng giá/);

  await mount(React.createElement(PriceList), { id: 'a2', role: 'admin', status: 'suspended' });
  assert.ok(!button('Sửa giá GSB 600'), 'suspended admins are not admins');

  await mount(React.createElement(PriceList));
  assert.equal(document.querySelector('a[href="/admin/bang-gia"]').textContent.trim(), 'Quản trị bảng giá');
  await click(button('Sửa giá GSB 600'));
  assert.match(dialog().textContent, /Sửa giá · Bosch GSB 600/);
  await fill(input('note'), 'Giá mới');
  await submit();
  assert.equal(rpcCalls.find(([name]) => name === 'admin_price_list_save')[1].p_item.note, 'Giá mới');
  assert.equal(dialog(), null);
  const searches = tableCalls.filter((args) => args.table === 'price_list_items' && !args.single);
  assert.ok(searches.length >= 2, 'list reloaded after saving');
});
