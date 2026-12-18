import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canCopyNet,
  canCopyPrice,
  loadPriceVatRate,
  netPrice,
  priceCopyText,
  priceRowCopyText,
  savePriceVatRate,
} from '../src/utils/priceListCopy.js';

const bosch = { model: 'GSB 600', sku: '06011A03K0', name: 'Khoan động lực GSB 600', price_retail: 976000, price_label: null, vat_included: true };
const contact = { model: 'IW-1', sku: null, name: 'Mũi khoan', price_retail: null, price_label: 'Liên hệ', vat_included: null };
const blank = { model: 'DW-1', sku: null, name: 'Thước', price_retail: null, price_label: null, vat_included: null };
const noVatInfo = { model: 'X', sku: null, name: 'Y', price_retail: 500000, price_label: null, vat_included: null };

test('netPrice divides out VAT and rounds to the nearest thousand without float drift', () => {
  assert.equal(netPrice(976000, 8), 904000);
  assert.equal(netPrice(976000, 10), 887000);
  assert.equal(netPrice(540000, 8), 500000);
  assert.equal(netPrice(1100000, 10), 1000000);
  // 974.700 / 1,08 = 902.500 exactly → rounds half up to 903.000.
  assert.equal(netPrice(974700, 8), 903000);
  // 974.699 / 1,08 = 902.499,07 → 902.000.
  assert.equal(netPrice(974699, 8), 902000);
  assert.equal(netPrice(0, 8), 0);
});

test('availability: net needs a known VAT-inclusive price', () => {
  assert.equal(canCopyPrice(bosch), true);
  assert.equal(canCopyNet(bosch), true);
  assert.equal(canCopyPrice(contact), false);
  assert.equal(canCopyNet(contact), false);
  assert.equal(canCopyPrice(noVatInfo), true);
  assert.equal(canCopyNet(noVatInfo), false);
});

test('copy texts for price and row, gross and net', () => {
  assert.equal(priceCopyText(bosch), '976.000');
  assert.equal(priceCopyText(bosch, { net: true, rate: 8 }), '904.000');
  assert.equal(priceCopyText(bosch, { net: true, rate: 10 }), '887.000');
  assert.equal(priceCopyText(contact), null);
  assert.equal(priceCopyText(contact, { net: true }), null);

  assert.equal(priceRowCopyText(bosch), 'GSB 600 [06011A03K0] – Khoan động lực GSB 600 – 976.000 ₫ (đã gồm VAT)');
  assert.equal(priceRowCopyText(bosch, { net: true, rate: 8 }), 'GSB 600 [06011A03K0] – Khoan động lực GSB 600 – 904.000 ₫ (chưa VAT 8%)');
  assert.equal(priceRowCopyText(bosch, { net: true, rate: 10 }), 'GSB 600 [06011A03K0] – Khoan động lực GSB 600 – 887.000 ₫ (chưa VAT 10%)');
  assert.equal(priceRowCopyText(contact), 'IW-1 – Mũi khoan – Liên hệ');
  assert.equal(priceRowCopyText(blank), 'DW-1 – Thước – Liên hệ');
  assert.equal(priceRowCopyText(contact, { net: true }), null);
  assert.equal(priceRowCopyText(noVatInfo), 'X – Y – 500.000 ₫');
});

test('VAT rate preference: only 8 or 10, falls back to 8 on junk or broken storage', () => {
  const store = new Map();
  globalThis.window = { localStorage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) } };
  assert.equal(loadPriceVatRate(), 8);
  assert.equal(savePriceVatRate(10), 10);
  assert.equal(loadPriceVatRate(), 10);
  assert.equal(savePriceVatRate('12'), 8);
  assert.equal(loadPriceVatRate(), 8);
  store.set('priceList.vatRate.v1', 'abc');
  assert.equal(loadPriceVatRate(), 8);

  globalThis.window = { localStorage: { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } } };
  assert.equal(loadPriceVatRate(), 8);
  assert.equal(savePriceVatRate(10), 10);
  delete globalThis.window;
});
