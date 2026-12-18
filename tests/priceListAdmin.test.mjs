import test from 'node:test';
import assert from 'node:assert/strict';
import {
  changeLines, emptyPriceItem, formatChange, priceItemToForm, priceKeyChanged, validatePriceItem,
} from '../src/utils/priceListAdmin.js';

const row = {
  id: 7, brand: 'Bosch', model: 'GSB 600', sku: '06011A03K0', name: 'Máy khoan động lực', unit: 'cái',
  price_retail: 976000, price_wholesale: null, wholesale_min_qty: null, price_label: null,
  vat_included: true, price_date: '2026-05-18', note: null,
};

test('validatePriceItem builds the save payload with search_text like the CSV sync', () => {
  const { errors, item } = validatePriceItem({ ...priceItemToForm(row), brand: '  Bosch ', unit: 'Cái', note: '  ' });
  assert.deepEqual(errors, {});
  assert.deepEqual(item, {
    brand: 'Bosch', model: 'GSB 600', sku: '06011A03K0', name: 'Máy khoan động lực', unit: 'cái',
    price_retail: 976000, price_label: null, price_wholesale: null, wholesale_min_qty: null,
    vat_included: true, price_date: '2026-05-18', note: null,
    search_text: 'bosch gsb 600 may khoan dong luc 06011a03k0',
  });
});

test('validatePriceItem: contact-only prices, wholesale and field errors', () => {
  const contact = validatePriceItem({ ...emptyPriceItem('IRWIN'), model: 'X1', name: 'Kìm', contactOnly: true, priceLabel: '' });
  assert.equal(contact.item.price_retail, null);
  assert.equal(contact.item.price_label, 'Liên hệ');
  assert.equal(contact.item.sku, null);

  const wholesale = validatePriceItem({ ...priceItemToForm(row), hasWholesale: true, priceWholesale: 900000, wholesaleMinQty: '10' });
  assert.equal(wholesale.item.price_wholesale, 900000);
  assert.equal(wholesale.item.wholesale_min_qty, 10);

  const bad = validatePriceItem({
    ...emptyPriceItem(), priceRetail: 0, hasWholesale: true, priceWholesale: 0, wholesaleMinQty: '1.5', priceDate: '2026-02-30',
  });
  assert.equal(bad.item, null);
  assert.deepEqual(Object.keys(bad.errors).sort(), ['brand', 'model', 'name', 'priceDate', 'priceRetail', 'priceWholesale', 'wholesaleMinQty']);

  assert.ok(validatePriceItem({ ...priceItemToForm(row), name: 'x'.repeat(301) }).errors.name);
  assert.equal(validatePriceItem({ ...priceItemToForm(row), priceDate: '' }).item.price_date, null);
});

test('priceKeyChanged follows the sync key (brand + sku, else model)', () => {
  const form = priceItemToForm(row);
  assert.equal(priceKeyChanged(null, form), false);
  assert.equal(priceKeyChanged(row, form), false);
  assert.equal(priceKeyChanged(row, { ...form, brand: 'bosch', sku: '06011a03k0' }), false, 'case-insensitive');
  assert.equal(priceKeyChanged(row, { ...form, model: 'GSB 600 RE' }), false, 'model is not the key when there is a sku');
  assert.equal(priceKeyChanged(row, { ...form, sku: '' }), true);
  assert.equal(priceKeyChanged(row, { ...form, brand: 'Makita' }), true);
});

test('formatChange and changeLines render history diffs', () => {
  assert.equal(formatChange('price_retail', [976000, 1020000]), 'Giá lẻ: 976.000 ₫ → 1.020.000 ₫');
  assert.equal(formatChange('is_active', [true, false]), 'Trạng thái: Đang bán → Ngưng bán');
  assert.equal(formatChange('price_date', [null, '2026-12-18']), 'Ngày giá: — → 18/12/2026');
  assert.equal(formatChange('vat_included', [true, false]), 'VAT: Đã gồm VAT → Chưa gồm VAT');
  assert.deepEqual(changeLines({ note: [null, 'Hàng mới'], price_retail: [1, 2] }), ['Giá lẻ: 1 ₫ → 2 ₫', 'Ghi chú: — → Hàng mới']);
  assert.deepEqual(changeLines(null), []);
});
