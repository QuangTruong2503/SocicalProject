import { dom } from './fixtures/notificationsDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import React from 'react';
import { createRoot } from 'react-dom/client';

const { default: ProductPriceCombobox } = await import('../src/components/quotation/ProductPriceCombobox.jsx');
const { clearPriceSuggestionCache } = await import('../src/services/priceListService.js');

const ITEMS = [
  {
    id: 1,
    brand: 'Bosch',
    model: 'GSB 600',
    sku: '06011A03K0',
    name: 'Khoan động lực GSB 600',
    unit: 'cái',
    price_retail: 976000,
    price_wholesale: 900000,
    wholesale_min_qty: 5,
    price_label: null,
    vat_included: true,
    price_date: '2026-12-02',
    note: 'Mã hàng: 06011A03K0',
    search_text: 'bosch gsb 600 khoan dong luc gsb 600 06011a03k0',
  },
  {
    id: 2,
    brand: 'Bosch',
    model: 'GSB 13 RE',
    sku: '06012171K0',
    name: 'Khoan động lực GSB 13 RE',
    unit: 'bộ',
    price_retail: 1450000,
    price_wholesale: null,
    wholesale_min_qty: null,
    price_label: null,
    vat_included: true,
    price_date: '2026-12-02',
    note: null,
    search_text: 'bosch gsb 13 re khoan dong luc gsb 13 re 06012171k0',
  },
  {
    id: 3,
    brand: 'IRWIN',
    model: 'IW-1',
    sku: null,
    name: 'Mũi khoan HSS-CO 5%',
    unit: null,
    price_retail: null,
    price_wholesale: null,
    wholesale_min_qty: null,
    price_label: 'Liên hệ',
    vat_included: null,
    price_date: null,
    note: null,
    search_text: 'irwin iw-1 mui khoan hss-co 5%',
  },
];

let root;
let queries;
let failQuery;
let selectedCalls;

const unescape = (pattern) => pattern.slice(1, -1).replace(/\\(.)/g, '$1');

async function settle(ms = 30) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function Harness({ multiline = false, initialValue = '' }) {
  const [value, setValue] = React.useState(initialValue);
  return React.createElement(ProductPriceCombobox, {
    value,
    multiline,
    ariaLabel: 'Tên sản phẩm',
    placeholder: 'Nhập tên sản phẩm',
    onChange: setValue,
    onSelect: (item, tier) => {
      selectedCalls.push({ item, tier });
      setValue(item.name);
    },
  });
}

async function renderHarness(props = {}) {
  root ??= createRoot(document.querySelector('#root'));
  await act(async () => {
    root.render(React.createElement(Harness, props));
  });
  await settle(20);
}

async function typeInto(selector, value, { selectionStart = value.length, waitMs = 280 } = {}) {
  const el = document.querySelector(selector);
  const proto = el.tagName === 'TEXTAREA'
    ? dom.window.HTMLTextAreaElement.prototype
    : dom.window.HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.selectionStart = selectionStart;
    el.selectionEnd = selectionStart;
    el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  await settle(waitMs);
  return el;
}

test.beforeEach(() => {
  clearPriceSuggestionCache();
  queries = [];
  failQuery = false;
  selectedCalls = [];

  globalThis.__priceTable = async (args) => {
    queries.push(args);
    if (failQuery) {
      return { data: null, error: { code: 'network', message: 'network error' } };
    }
    let items = ITEMS;
    for (const [op, key, value] of args.filters) {
      if (op === 'eq' && key !== 'is_active') items = items.filter((item) => item[key] === value);
      if (op === 'ilike') items = items.filter((item) => item[key].includes(unescape(value)));
    }
    return { data: items.slice(0, args.limit ?? items.length), error: null };
  };
});

test('does not query under 2 chars, uses lightweight query without count exact, caches repeat searches, and renders portal popover', async () => {
  await renderHarness();
  await typeInto('input[role="combobox"]', 'g');
  assert.equal(queries.length, 0);
  assert.equal(document.querySelector('[role="listbox"]'), null);

  await typeInto('input[role="combobox"]', 'khoan dong');
  assert.equal(queries.length, 1);
  assert.equal(queries[0].options, undefined);
  assert.deepEqual(queries[0].filters, [
    ['eq', 'is_active', true],
    ['ilike', 'search_text', '%khoan%'],
    ['ilike', 'search_text', '%dong%'],
  ]);

  const listbox = document.querySelector('[role="listbox"]');
  assert.ok(listbox);
  // Rendered inside portal on document.body (outside #root)
  assert.equal(document.querySelector('#root').contains(listbox), false);
  assert.equal(document.body.contains(listbox), true);

  const options = listbox.querySelectorAll('[role="option"]');
  assert.equal(options.length, 2);
  assert.match(options[0].textContent, /GSB 13 RE/);
  assert.match(options[1].textContent, /GSB 600/);
  assert.match(options[1].textContent, /976\.000 ₫/);
  assert.match(options[1].textContent, /Sỉ: 900\.000 ₫ \(≥5\)/);
  assert.ok(options[1].querySelector('mark'));

  // Repeat identical query hits cache without querying Supabase again
  await typeInto('input[role="combobox"]', 'k');
  await typeInto('input[role="combobox"]', 'khoan dong');
  assert.equal(queries.length, 1);
});

test('keyboard navigation selects highlighted option and Enter with no highlight does not auto-select', async () => {
  await renderHarness();
  const input = await typeInto('input[role="combobox"]', 'khoan');
  assert.equal(document.querySelectorAll('[role="option"]').length, 3);

  // Enter when activeIndex === -1 does NOT pick anything
  await act(async () => {
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  assert.equal(selectedCalls.length, 0);

  // ArrowDown -> highlights first item; Enter -> picks retail tier
  await act(async () => {
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  });
  assert.equal(document.querySelectorAll('[role="option"]')[0].getAttribute('aria-selected'), 'true');

  await act(async () => {
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  assert.equal(selectedCalls.length, 1);
  assert.equal(selectedCalls[0].item.model, 'GSB 13 RE');
  assert.equal(selectedCalls[0].tier, 'retail');
  assert.equal(document.querySelector('[role="listbox"]'), null);
});

test('clicking wholesale pill picks wholesale price tier; Esc dismisses without clearing text', async () => {
  await renderHarness();
  const input = await typeInto('input[role="combobox"]', 'gsb 600');
  const wholesaleBtn = document.querySelector('button[title="Chọn đơn giá sỉ"]');
  assert.ok(wholesaleBtn);

  await act(async () => {
    wholesaleBtn.click();
  });
  assert.equal(selectedCalls.length, 1);
  assert.equal(selectedCalls[0].tier, 'wholesale');

  // Re-open with new search and dismiss with Escape
  await typeInto('input[role="combobox"]', 'irwin');
  assert.ok(document.querySelector('[role="listbox"]'));
  await act(async () => {
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  assert.equal(document.querySelector('[role="listbox"]'), null);
  assert.equal(input.value, 'irwin');
});

test('multiline mode (KNM) searches on line 1 and hides/skips when caret is on line 2+', async () => {
  await renderHarness({ multiline: true });
  await typeInto('textarea[role="combobox"]', 'gsb 600', { selectionStart: 7 });
  assert.ok(document.querySelector('[role="listbox"]'));
  assert.equal(queries.length, 1);

  // Move to line 2: popover closes and typing on line 2 triggers no search
  await typeInto('textarea[role="combobox"]', 'gsb 600\nCông suất 600W', { selectionStart: 15 });
  assert.equal(document.querySelector('[role="listbox"]'), null);
  assert.equal(queries.length, 1);
});

test('error state displays retry button and recovers when clicked', async () => {
  await renderHarness();
  failQuery = true;
  await typeInto('input[role="combobox"]', 'gsb');
  const alert = document.querySelector('[role="alert"]');
  assert.ok(alert);
  assert.match(alert.textContent, /Không thể kết nối/);

  failQuery = false;
  const retryBtn = alert.querySelector('button');
  await act(async () => {
    retryBtn.click();
  });
  await settle(40);
  assert.equal(document.querySelector('[role="alert"]'), null);
  assert.ok(document.querySelector('[role="listbox"]'));
});
