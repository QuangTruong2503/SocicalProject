import { dom } from './fixtures/notificationsDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';

HelmetProvider.canUseDOM = true;
const { default: PriceList } = await import('../src/pages/PriceList/PriceList.jsx');
const { AuthContext } = await import('../src/context/authContext.js');
const AUTH = { profile: { id: 'u1', role: 'user', status: 'active' } };

const ITEMS = [
  { id: 1, brand: 'Bosch', model: 'GSB 600', sku: '06011A03K0', name: 'Khoan động lực GSB 600', unit: 'cái', price_retail: 976000, price_wholesale: null, wholesale_min_qty: null, price_label: null, vat_included: true, price_date: '2026-12-02', note: 'Mã hàng: 06011A03K0', search_text: 'bosch gsb 600 khoan dong luc gsb 600 06011a03k0' },
  { id: 2, brand: 'IRWIN', model: 'IW-1', sku: null, name: 'Mũi khoan HSS-CO 5%', unit: null, price_retail: null, price_wholesale: null, wholesale_min_qty: null, price_label: 'Liên hệ', vat_included: null, price_date: null, note: null, search_text: 'irwin iw-1 mui khoan hss-co 5%' },
  { id: 3, brand: 'Tanaka', model: 'VENUS OXY', sku: null, name: 'Đồng hồ điều áp Venus Oxy', unit: null, price_retail: 1354000, price_wholesale: 1236000, wholesale_min_qty: 10, price_label: null, vat_included: true, price_date: '2026-03-15', note: '10c/th', search_text: 'tanaka venus oxy dong ho dieu ap venus oxy' },
];

let root; let queries; let copied; let failSearch; let total;
const text = () => document.querySelector('#root').textContent;
const button = (label) => [...document.querySelectorAll('button')].find((item) => item.textContent.trim().startsWith(label));
const rowFor = (model) => [...document.querySelectorAll('tbody tr')].find((row) => row.textContent.includes(model));
async function settle(ms = 20) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function click(element) { assert.ok(element, 'control exists'); await act(async () => { element.click(); }); await settle(); }
async function type(value) {
  const input = document.querySelector('input[type="search"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  await settle(380);
}
const unescape = (pattern) => pattern.slice(1, -1).replace(/\\(.)/g, '$1');

test.beforeEach(async () => {
  window.localStorage.clear();
  queries = []; copied = []; failSearch = false; total = null;
  Object.defineProperty(globalThis.navigator, 'clipboard', { value: { writeText: async (value) => { copied.push(value); } }, configurable: true });
  globalThis.__priceRpc = async (name) => {
    assert.equal(name, 'price_list_brands');
    return { data: [{ brand: 'Bosch', item_count: 1, latest_price_date: '2026-12-02' }, { brand: 'IRWIN', item_count: 1, latest_price_date: null }, { brand: 'Tanaka', item_count: '1', latest_price_date: '2026-03-15' }], error: null };
  };
  globalThis.__priceTable = async (args) => {
    if (args.table === 'price_list_syncs') {
      return { data: { id: 's1', total_rows: 3, finished_at: '2026-12-18T03:00:00Z' }, error: null };
    }
    queries.push(args);
    if (failSearch) return { data: null, count: null, error: { code: 'network', message: 'fetch failed' } };
    let items = ITEMS;
    for (const [op, key, value] of args.filters) {
      if (op === 'eq' && key !== 'is_active') items = items.filter((item) => item[key] === value);
      if (op === 'ilike') items = items.filter((item) => item[key].includes(unescape(value)));
    }
    return { data: items, count: total ?? items.length, error: null };
  };
  root ??= createRoot(document.querySelector('#root'));
  await act(async () => {
    root.render(React.createElement(HelmetProvider, null, React.createElement(MemoryRouter, null, React.createElement(AuthContext.Provider, { value: AUTH }, React.createElement(PriceList)))));
  });
  await settle(380);
});

test('renders items with brand, SKU, "Liên hệ", VAT badge, wholesale and last sync', () => {
  assert.match(text(), /Cập nhật lần cuối/);
  assert.match(text(), /3 mã · 3 hãng/);
  const bosch = rowFor('GSB 600');
  assert.match(bosch.textContent, /Bosch/);
  assert.match(bosch.textContent, /06011A03K0/);
  assert.match(bosch.textContent, /976\.000 ₫/);
  assert.match(bosch.textContent, /Đã gồm VAT/);
  assert.match(bosch.textContent, /02\/12\/2026/);
  const irwin = rowFor('IW-1');
  assert.match(irwin.textContent, /Liên hệ/);
  assert.doesNotMatch(irwin.textContent, /Đã gồm VAT/);
  assert.match(rowFor('VENUS OXY').textContent, /1\.236\.000 ₫từ 10/);

  const query = queries.at(-1);
  assert.deepEqual(query.filters, [['eq', 'is_active', true]]);
  assert.deepEqual(query.orders, [['brand', true], ['model', true], ['id', true]]);
  assert.deepEqual(query.range, [0, 49]);
  assert.deepEqual(query.options, { count: 'exact' });
});

test('brand chips filter server-side and accent-free multi-word search uses escaped tokens', async () => {
  await click(button('Tanaka'));
  assert.deepEqual(queries.at(-1).filters, [['eq', 'is_active', true], ['eq', 'brand', 'Tanaka']]);
  assert.equal(document.querySelectorAll('tbody tr').length, 1);
  assert.equal(button('Tanaka').getAttribute('aria-pressed'), 'true');

  await click(button('Tất cả'));
  await type('Khoan  ĐỘNG 600');
  assert.deepEqual(queries.at(-1).filters.slice(1), [['ilike', 'search_text', '%khoan%'], ['ilike', 'search_text', '%dong%'], ['ilike', 'search_text', '%600%']]);
  assert.equal(document.querySelectorAll('tbody tr').length, 1);
  assert.ok(rowFor('GSB 600'));

  await type('5%');
  assert.deepEqual(queries.at(-1).filters.slice(1), [['ilike', 'search_text', '%5\\%%']]);
  assert.ok(rowFor('IW-1'));

  await type('khong co');
  assert.match(text(), /Không tìm thấy sản phẩm phù hợp/);
  await click(document.querySelector('button[aria-label="Xóa từ khóa"]'));
  await settle(380);
  assert.equal(document.querySelectorAll('tbody tr').length, 3);
});

const trigger = (model) => rowFor(model).querySelector('button[aria-haspopup="menu"]');
const openMenu = () => document.querySelector('[role="menu"]');
const menuItem = (label) => [...openMenu().querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.startsWith(label));
async function key(element, name) {
  await act(async () => { element.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true })); });
}
async function copyFrom(model, label) {
  await click(trigger(model));
  await click(menuItem(label));
}

test('copy menu offers gross/net price and row, follows the chosen VAT rate and remembers it', async () => {
  assert.equal(button('VAT 8%').getAttribute('aria-pressed'), 'true');
  assert.equal(trigger('GSB 600').getAttribute('aria-expanded'), 'false');

  await click(trigger('GSB 600'));
  assert.equal(trigger('GSB 600').getAttribute('aria-expanded'), 'true');
  assert.deepEqual([...openMenu().querySelectorAll('[role="menuitem"]')].map((item) => item.textContent),
    ['Giá gồm VAT976.000', 'Giá chưa VAT (8%)904.000', 'Dòng gồm VATmodel – tên – giá', 'Dòng chưa VAT (8%)model – tên – giá']);
  assert.equal(document.activeElement, menuItem('Giá gồm VAT'), 'first enabled item is focused');
  await click(menuItem('Giá gồm VAT'));
  assert.equal(openMenu(), null, 'menu closes after copying');

  await copyFrom('GSB 600', 'Giá chưa VAT');
  await copyFrom('GSB 600', 'Dòng gồm VAT');
  await copyFrom('GSB 600', 'Dòng chưa VAT');

  await click(button('VAT 10%'));
  assert.equal(button('VAT 10%').getAttribute('aria-pressed'), 'true');
  assert.equal(window.localStorage.getItem('priceList.vatRate.v1'), '10');
  await copyFrom('GSB 600', 'Giá chưa VAT (10%)');
  await copyFrom('VENUS OXY', 'Dòng chưa VAT (10%)');

  assert.deepEqual(copied, [
    '976.000',
    '904.000',
    'GSB 600 [06011A03K0] – Khoan động lực GSB 600 – 976.000 ₫ (đã gồm VAT)',
    'GSB 600 [06011A03K0] – Khoan động lực GSB 600 – 904.000 ₫ (chưa VAT 8%)',
    '887.000',
    'VENUS OXY – Đồng hồ điều áp Venus Oxy – 1.231.000 ₫ (chưa VAT 10%)',
  ]);

  await click(button('VAT 8%'));
  assert.equal(window.localStorage.getItem('priceList.vatRate.v1'), '8');
});

test('contact rows only allow copying the row; only one menu is open; Escape and outside click close it', async () => {
  await click(trigger('IW-1'));
  assert.equal(menuItem('Giá gồm VAT').disabled, true);
  assert.equal(menuItem('Giá chưa VAT').disabled, true);
  assert.equal(menuItem('Dòng chưa VAT').disabled, true);
  assert.equal(menuItem('Dòng gồm VAT').disabled, false);
  assert.equal(document.activeElement, menuItem('Dòng gồm VAT'));
  await click(menuItem('Dòng gồm VAT'));
  assert.deepEqual(copied, ['IW-1 – Mũi khoan HSS-CO 5% – Liên hệ']);

  await click(trigger('GSB 600'));
  await click(trigger('VENUS OXY'));
  assert.equal(document.querySelectorAll('[role="menu"]').length, 1);
  assert.equal(trigger('GSB 600').getAttribute('aria-expanded'), 'false');
  assert.equal(trigger('VENUS OXY').getAttribute('aria-expanded'), 'true');

  await key(document.activeElement, 'ArrowDown');
  assert.equal(document.activeElement, menuItem('Giá chưa VAT'));
  await key(document.activeElement, 'End');
  assert.equal(document.activeElement, menuItem('Dòng chưa VAT'));
  await key(document.activeElement, 'ArrowDown');
  assert.equal(document.activeElement, menuItem('Giá gồm VAT'), 'wraps around');
  await key(document.activeElement, 'Escape');
  assert.equal(openMenu(), null);
  assert.equal(document.activeElement, trigger('VENUS OXY'), 'focus returns to the trigger');

  await click(trigger('GSB 600'));
  await act(async () => { document.querySelector('h1').dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true })); });
  assert.equal(openMenu(), null);

  await click(trigger('GSB 600'));
  await click(trigger('GSB 600'));
  assert.equal(openMenu(), null, 'trigger toggles');
});

test('error state offers retry and pagination requests the next range', async () => {
  failSearch = true;
  await type('loi');
  assert.match(text(), /Không thể kết nối/);
  failSearch = false;
  await click(button('Thử lại'));
  assert.doesNotMatch(text(), /Không thể kết nối/);

  total = 120;
  await type('');
  assert.match(text(), /1–50 \/ 120 kết quả/);
  assert.match(text(), /Trang 1 \/ 3/);
  await click(button('Sau'));
  assert.deepEqual(queries.at(-1).range, [50, 99]);
  assert.match(text(), /Trang 2 \/ 3/);
});

test('a long brand list shows the biggest brands as chips and the rest under "Hãng khác"', async () => {
  const many = [
    ...Array.from({ length: 14 }, (_, index) => ({ brand: `Big${String(index).padStart(2, '0')}`, item_count: 1000 - index, latest_price_date: null })),
    { brand: 'Hồng Ký', item_count: 14, latest_price_date: null },
    { brand: 'Tanaka', item_count: 3, latest_price_date: null },
  ];
  globalThis.__priceRpc = async () => ({ data: many, error: null });
  await act(async () => { root.unmount(); });
  root = createRoot(document.querySelector('#root'));
  await act(async () => {
    root.render(React.createElement(HelmetProvider, null, React.createElement(MemoryRouter, null, React.createElement(AuthContext.Provider, { value: AUTH }, React.createElement(PriceList)))));
  });
  await settle(380);

  const chips = [...document.querySelectorAll('[aria-label="Lọc theo hãng"] > button')].map((item) => item.textContent);
  assert.equal(chips.length, 1 + 12 + 1, 'Tất cả + 12 chips + Hãng khác');
  assert.ok(!chips.some((label) => label.startsWith('Tanaka')), 'small brands are not chips');
  assert.match(text(), /16 hãng/, 'the header still counts every brand');

  const more = button('Hãng khác');
  assert.match(more.textContent, /4 hãng/);
  assert.equal(more.getAttribute('aria-expanded'), 'false');
  await click(more);
  const panel = document.querySelector('[role="dialog"][aria-label="Chọn hãng khác"]');
  assert.ok(panel, 'popover opens');
  const input = panel.querySelector('input');
  assert.equal(document.activeElement, input, 'search box gets focus');
  assert.deepEqual([...panel.querySelectorAll('[data-brand-option]')].map((item) => item.firstChild.textContent), ['Big12', 'Big13', 'Hồng Ký', 'Tanaka']);

  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, 'hong ky');
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  assert.deepEqual([...panel.querySelectorAll('[data-brand-option]')].map((item) => item.firstChild.textContent), ['Hồng Ký'], 'accent-free filter');
  await act(async () => { input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  await settle(380);
  assert.equal(document.querySelector('[role="dialog"]'), null, 'Enter picks the first match and closes');
  assert.deepEqual(queries.at(-1).filters, [['eq', 'is_active', true], ['eq', 'brand', 'Hồng Ký']]);
  const picked = button('Hồng Ký');
  assert.equal(picked.getAttribute('aria-pressed'), 'true', 'the menu chip shows the picked brand');
  assert.equal(document.activeElement, picked);

  await click(picked);
  await act(async () => { document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
  assert.equal(document.activeElement.textContent, 'Big12988', 'ArrowDown moves from the box into the list');
  await act(async () => { document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.equal(document.activeElement, picked, 'Escape returns focus to the chip');

  await click(button('Tất cả'));
  assert.equal(button('Hãng khác').getAttribute('aria-pressed'), 'false');
});

// ─── Quick add for every active account (price_list_user_create) ─────────────
const dialog = () => document.querySelector('[role="dialog"]');
const field = (name) => dialog().querySelector(`[id$="-${name}"]`);
async function fill(element, value) {
  assert.ok(element, 'field exists');
  const proto = element.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value);
    element.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
}
async function submitDialog() {
  await act(async () => { dialog().querySelector('form').requestSubmit(); });
  await settle();
}
async function remount(profile) {
  await act(async () => { root.unmount(); });
  root = createRoot(document.querySelector('#root'));
  await act(async () => {
    root.render(React.createElement(HelmetProvider, null, React.createElement(MemoryRouter, null,
      React.createElement(AuthContext.Provider, { value: { profile } }, React.createElement(PriceList)))));
  });
  await settle(380);
}

test('an active staff account adds a missing code: prefilled dialog, public brands only, price_list_user_create, list reloaded', async () => {
  const rpcCalls = [];
  let rpcResult = null;
  globalThis.__priceRpc = async (name, args) => {
    rpcCalls.push([name, args]);
    if (name === 'price_list_brands') return { data: [{ brand: 'Bosch', item_count: 1, latest_price_date: null }], error: null };
    if (rpcResult) return rpcResult(name, args);
    return { data: { id: 99, ...args.p_item, is_active: true, is_manual: true }, error: null };
  };
  await remount(AUTH.profile);

  assert.ok(button('Thêm mã'), 'header button for staff');
  assert.ok(!document.querySelector('button[aria-label^="Sửa giá"]'), 'no Sửa for staff');
  assert.doesNotMatch(text(), /Quản trị bảng giá/);

  await type('  GSB 700X ');
  assert.match(text(), /Không tìm thấy sản phẩm phù hợp/);
  await click(button('Thêm "GSB 700X" vào bảng giá'));
  assert.match(dialog().textContent, /Thêm mã vào bảng giá/);
  assert.match(dialog().textContent, /không ghi đè và không ngưng bán/);
  assert.equal(field('model').value, 'GSB 700X', 'model guessed from the search');
  assert.equal(field('name').value, 'GSB 700X');
  assert.equal(field('brand').value, '');
  assert.equal(field('unit').value, 'cái');
  assert.equal([...dialog().querySelectorAll('button')].at(-1).textContent, 'Thêm vào bảng giá');
  await settle();
  assert.ok(rpcCalls.some(([name]) => name === 'price_list_brands'), 'brand suggestions from price_list_brands');
  assert.ok(!rpcCalls.some(([name]) => name.startsWith('admin_')), 'never an admin RPC (42501 for staff)');
  assert.deepEqual([...dialog().querySelectorAll('datalist option')].map((option) => option.value), ['Bosch']);

  await submitDialog();
  assert.match(dialog().textContent, /Nhập hãng\./);
  assert.match(dialog().textContent, /Nhập giá lẻ, hoặc chọn "Chưa có giá"/);
  assert.equal(rpcCalls.filter(([name]) => name === 'price_list_user_create').length, 0, 'nothing sent while invalid');

  await fill(field('brand'), 'Bosch');
  await fill(field('name'), 'Máy khoan GSB 700X');
  await fill(field('priceRetail'), '1.250.000');
  rpcResult = () => ({ data: null, error: { code: '23505', message: 'Đã có mã Bosch GSB 700X trong bảng giá (đang ngưng bán).' } });
  await submitDialog();
  assert.match(dialog().textContent, /Đã có mã Bosch GSB 700X trong bảng giá \(đang ngưng bán\)\./);
  assert.ok(!dialog().textContent.includes('Tải lại (bỏ phần đang sửa)'), 'not a concurrency conflict');

  rpcResult = null;
  const searchesBefore = queries.length;
  await submitDialog();
  const creates = rpcCalls.filter(([name]) => name === 'price_list_user_create');
  assert.equal(creates.length, 2);
  assert.deepEqual({ ...creates[1][1].p_item, price_date: undefined }, {
    brand: 'Bosch', model: 'GSB 700X', sku: null, name: 'Máy khoan GSB 700X', unit: 'cái', price_retail: 1250000, price_label: null,
    price_wholesale: null, wholesale_min_qty: null, vat_included: true, price_date: undefined, note: null,
    search_text: 'bosch gsb 700x may khoan gsb 700x',
  });
  assert.match(creates[1][1].p_item.price_date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(dialog(), null, 'closes after saving');
  await settle(50);
  assert.ok(queries.length > searchesBefore, 'list reloaded after saving');
});

test('"Thêm mã" in the header prefills the selected brand; suspended accounts get no add button', async () => {
  globalThis.__priceRpc = async () => ({ data: [{ brand: 'Tanaka', item_count: 1, latest_price_date: null }], error: null });
  await remount(AUTH.profile);
  await click(button('Tanaka'));
  await click(button('Thêm mã'));
  assert.equal(field('brand').value, 'Tanaka');
  assert.equal(field('model').value, '');
  await click(dialog().querySelector('button[aria-label="Đóng"]'));
  assert.equal(dialog(), null);

  await type('khong co');
  await click(button('Thêm "khong co" vào bảng giá'));
  assert.equal(field('brand').value, 'Tanaka');
  assert.equal(field('name').value, 'khong co');
  assert.equal(field('model').value, '', 'no clear model: the user types it');
  await click([...dialog().querySelectorAll('button')].find((item) => item.textContent === 'Hủy'));

  await remount({ id: 'u2', role: 'user', status: 'suspended' });
  assert.ok(!button('Thêm mã'));
  await type('khong co');
  assert.match(text(), /Không tìm thấy sản phẩm phù hợp/);
  assert.ok(!button('Thêm "khong co"'));

  await remount(AUTH.profile);
});
