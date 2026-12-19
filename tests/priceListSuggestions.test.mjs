import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPriceItemToKnmRow,
  applyPriceItemToMinhTrietRow,
  buildQuickAddPrefill,
  extractFirstLineQuery,
  formatPriceListProductName,
  guessModelFromProductText,
  highlightMatchSegments,
  rankPriceSuggestions,
  resolvePriceListUnit,
} from '../src/utils/priceListSuggestions.js';
import { validatePriceItem } from '../src/utils/priceListAdmin.js';
import { UNITS } from '../src/utils/quotation.js';
import { KNM_UNITS } from '../src/utils/knmQuotation.js';

test('formatPriceListProductName avoids duplicating model when already present and appends when missing', () => {
  assert.equal(
    formatPriceListProductName({ name: 'Khoan động lực GSB 600', model: 'GSB 600' }),
    'Khoan động lực GSB 600',
  );
  assert.equal(
    formatPriceListProductName({ name: 'MÁY ĐÁNH CẠNH(6,35MM/1/4")', model: '3711' }),
    'MÁY ĐÁNH CẠNH(6,35MM/1/4") 3711',
  );
  // Word-boundary check: "A10" must not suppress model "A1".
  assert.equal(
    formatPriceListProductName({ name: 'Mũi khoan A10', model: 'A1' }),
    'Mũi khoan A10 A1',
  );
  assert.equal(formatPriceListProductName({ name: '', model: 'GSB 600' }), 'GSB 600');
  assert.equal(formatPriceListProductName({ name: 'Thước dây', model: '' }), 'Thước dây');
});

test('rankPriceSuggestions prioritizes exact/prefix model & SKU, preferredBrand, and priced items', () => {
  const items = [
    { id: 1, brand: 'Makita', model: 'M-600X', sku: null, name: 'Máy cắt', price_retail: 500000 },
    { id: 2, brand: 'Bosch', model: 'GSB 600', sku: '06011A03K0', name: 'Khoan động lực GSB 600', price_retail: 976000 },
    { id: 3, brand: 'Bosch', model: '600', sku: null, name: 'Phụ kiện', price_retail: null },
    { id: 4, brand: 'Total', model: '600', sku: null, name: 'Kìm bấm', price_retail: 120000 },
    { id: 5, brand: 'Bosch', model: '600-PRO', sku: null, name: 'Khoan 600 Pro', price_retail: 1500000 },
  ];

  const ranked = rankPriceSuggestions(items, '600', { preferredBrand: 'Bosch', maxItems: 5 });
  assert.equal(ranked[0].id, 3); // exact model "600" + preferredBrand Bosch (+100 +15 = 115)
  assert.equal(ranked[1].id, 4); // exact model "600" + priced (+100 +5 = 105)
  assert.equal(ranked[2].id, 5); // prefix model "600-PRO" + preferredBrand + priced (+60 +15 +15 +5 = 95)

  const skuRanked = rankPriceSuggestions(items, '06011a03k0');
  assert.equal(skuRanked[0].id, 2);
});

test('highlightMatchSegments matches accent-insensitively while preserving Vietnamese diacritics and symbols', () => {
  assert.deepEqual(
    highlightMatchSegments('Khoan động lực ĐA NĂNG 5%', 'dong da 5%'),
    [
      { text: 'Khoan ', matched: false },
      { text: 'động', matched: true },
      { text: ' lực ', matched: false },
      { text: 'ĐA', matched: true },
      { text: ' NĂNG ', matched: false },
      { text: '5%', matched: true },
    ],
  );

  // Overlapping tokens merge cleanly
  assert.deepEqual(
    highlightMatchSegments('Khoan GSB 600', 'gsb gsb'),
    [
      { text: 'Khoan ', matched: false },
      { text: 'GSB', matched: true },
      { text: ' 600', matched: false },
    ],
  );
});

test('resolvePriceListUnit maps standard aliases and handles custom units for Minh Triet and KNM', () => {
  assert.deepEqual(resolvePriceListUnit('cái', UNITS), { unit: 'Cái', customUnit: '' });
  assert.deepEqual(resolvePriceListUnit('m', UNITS), { unit: 'Mét', customUnit: '' });
  assert.deepEqual(resolvePriceListUnit('cây', UNITS), { unit: 'Cây', customUnit: '' });
  assert.deepEqual(resolvePriceListUnit('pcs', UNITS), { unit: 'Pcs', customUnit: '' });
  assert.deepEqual(resolvePriceListUnit('PCS', UNITS), { unit: 'PCS', customUnit: '' });

  assert.deepEqual(
    resolvePriceListUnit('bộ', KNM_UNITS, { fallbackOther: true }),
    { unit: 'Bộ', customUnit: '' },
  );
  assert.deepEqual(
    resolvePriceListUnit('cây', KNM_UNITS, { fallbackOther: true }),
    { unit: 'Khác', customUnit: 'Cây' },
  );
  assert.deepEqual(
    resolvePriceListUnit(null, KNM_UNITS, { fallbackOther: true, currentUnit: 'Hộp', currentCustomUnit: '' }),
    { unit: 'Hộp', customUnit: '' },
  );
});

test('extractFirstLineQuery returns line 1 when caret is on line 1 and null on line 2+', () => {
  assert.equal(extractFirstLineQuery('Khoan Bosch\nCông suất 600W', 5), 'Khoan Bosch');
  assert.equal(extractFirstLineQuery('Khoan Bosch\nCông suất 600W', 11), 'Khoan Bosch');
  assert.equal(extractFirstLineQuery('Khoan Bosch\nCông suất 600W', 12), null);
  assert.equal(extractFirstLineQuery('Khoan Bosch\nCông suất 600W', 18), null);
  assert.equal(extractFirstLineQuery('Khoan Bosch', undefined), 'Khoan Bosch');
});

test('applyPriceItemToMinhTrietRow fills fields, auto-splits VAT when excluded, handles wholesale and contact prices', () => {
  const baseRow = {
    key: 'k1',
    product_code: '',
    product_name: 'gsb',
    description: 'Thông số riêng khách yêu cầu',
    brand: '',
    quantity: 3,
    unit: 'Cái',
    unit_price: 50000,
    vat_rate: 10,
  };

  const bosch = {
    id: 1,
    brand: 'Bosch',
    model: 'GSB 600',
    sku: '06011A03K0',
    name: 'Khoan động lực GSB 600',
    unit: 'bộ',
    price_retail: 1080000,
    price_wholesale: 972000,
    wholesale_min_qty: 5,
    vat_included: true,
    note: 'Mã hàng: 06011A03K0; Ghi chú nội bộ',
  };

  // Included VAT: keeps retail price as is, preserves existing description & quantity, ignores internal note.
  const includedRes = applyPriceItemToMinhTrietRow(baseRow, bosch, { vatMode: 'included', priceTier: 'retail' });
  assert.equal(includedRes.item.product_name, 'Khoan động lực GSB 600');
  assert.equal(includedRes.item.product_code, '06011A03K0');
  assert.equal(includedRes.item.brand, 'Bosch');
  assert.equal(includedRes.item.unit, 'Bộ');
  assert.equal(includedRes.item.unit_price, 1080000);
  assert.equal(includedRes.item.quantity, 3);
  assert.equal(includedRes.item.description, 'Thông số riêng khách yêu cầu');
  assert.equal(includedRes.meta.vatSplitApplied, null);

  // Common 8% VAT: divides VAT-included price by 1.08.
  const commonRes = applyPriceItemToMinhTrietRow(baseRow, bosch, { vatMode: '8', priceTier: 'retail' });
  assert.equal(commonRes.item.unit_price, 1000000);
  assert.deepEqual(commonRes.meta.vatSplitApplied, { rawPrice: 1080000, rate: 8, netPrice: 1000000 });

  // Per-item 10% VAT + wholesale tier:
  const wholesaleRes = applyPriceItemToMinhTrietRow(baseRow, bosch, { vatMode: 'per_item', priceTier: 'wholesale' });
  assert.equal(wholesaleRes.item.unit_price, Math.round(972000 / 1.1));
  assert.equal(wholesaleRes.meta.priceTier, 'wholesale');

  // Contact price ("Liên hệ"): keeps previous unit_price and marks isContactPrice.
  const contactItem = { brand: 'IRWIN', model: 'IW-1', name: 'Mũi khoan', unit: null, price_retail: null, vat_included: null };
  const contactRes = applyPriceItemToMinhTrietRow(baseRow, contactItem, { vatMode: '8' });
  assert.equal(contactRes.item.product_name, 'Mũi khoan IW-1');
  assert.equal(contactRes.item.unit_price, 50000);
  assert.equal(contactRes.meta.isContactPrice, true);
});

test('applyPriceItemToKnmRow preserves lines 2+, maps custom units, and handles KNM VAT modes', () => {
  const knmRow = {
    id: 'row-1',
    description: 'may danh canh\nPhụ kiện kèm theo\nBảo hành 12 tháng',
    brand: '',
    quantity: 2,
    unit: 'Cái',
    customUnit: '',
    unitPrice: 100000,
    grossUnitPrice: null,
    vatRate: 8,
  };

  const makita = {
    brand: 'Makita',
    model: '3711',
    sku: null,
    name: 'Máy đánh cạnh',
    unit: 'cây',
    price_retail: 1080000,
    price_wholesale: 980000,
    vat_included: true,
  };

  // Included mode
  const included = applyPriceItemToKnmRow(knmRow, makita, { quotation: { vatMode: 'included', autoSplitVat: false } });
  assert.equal(included.item.description, 'Máy đánh cạnh 3711\nPhụ kiện kèm theo\nBảo hành 12 tháng');
  assert.equal(included.item.brand, 'Makita');
  assert.equal(included.item.unit, 'Khác');
  assert.equal(included.item.customUnit, 'Cây');
  assert.equal(included.item.unitPrice, 1080000);
  assert.equal(included.item.grossUnitPrice, null);

  // Common VAT with autoSplitVat = true: sets grossUnitPrice & net unitPrice
  const autoSplit = applyPriceItemToKnmRow(knmRow, makita, {
    quotation: { vatMode: 'common', vatRate: 8, autoSplitVat: true },
  });
  assert.equal(autoSplit.item.grossUnitPrice, 1080000);
  assert.equal(autoSplit.item.unitPrice, 1000000);
  assert.equal(autoSplit.meta.vatSplitApplied, null);

  // Common VAT with autoSplitVat = false: auto-splits VAT-included price & reports vatSplitApplied
  const manualSplit = applyPriceItemToKnmRow(knmRow, makita, {
    quotation: { vatMode: 'common', vatRate: 8, autoSplitVat: false },
  });
  assert.equal(manualSplit.item.grossUnitPrice, null);
  assert.equal(manualSplit.item.unitPrice, 1000000);
  assert.deepEqual(manualSplit.meta.vatSplitApplied, { rawPrice: 1080000, rate: 8, netPrice: 1000000 });
});

test('guessModelFromProductText keeps a lone code and pulls the model out of a product name', () => {
  for (const code of ['GSB600', 'DCF892N-B1', '9553B', 'KPT-52K', '06011A03K0', '3711', ' GSB600. ', '"SC40110"']) {
    assert.equal(guessModelFromProductText(code), code.trim().replace(/^"|"$|\.$/g, ''), code);
  }
  assert.equal(guessModelFromProductText('Máy khoan động lực Bosch GSB 600'), 'GSB 600');
  assert.equal(guessModelFromProductText('Khoan bê tông GBH 2-26 DRE'), 'GBH 2-26 DRE');
  assert.equal(guessModelFromProductText('Máy cắt cỏ FR 3001'), 'FR 3001');
  assert.equal(guessModelFromProductText('MÁY KHOAN BOSCH GSB 600'), 'GSB 600', 'all caps: Vietnamese and brand words skipped');
  assert.equal(guessModelFromProductText('may cat co fr 3001'), 'fr 3001', 'typed without accents');
  assert.equal(guessModelFromProductText('Máy thổi bụi dùng điện 800W D05516'), 'D05516');
  assert.equal(guessModelFromProductText('Máy khoan Bosch GSB 13 RE (06012171K0)'), 'GSB 13 RE', 'brackets split candidates; first wins');
  assert.equal(guessModelFromProductText('LƯỠI CƯA 16/LB1200F'), 'LB1200F');
  assert.equal(guessModelFromProductText('Máy khoan GSB 600\nCông suất 600W'), 'GSB 600', 'line 1 only');
  assert.equal(guessModelFromProductText('Máy khoan Makita MT M0801B', { brand: 'Makita MT' }), 'M0801B');
  assert.equal(guessModelFromProductText('Máy khoan DCA AZJ02-13', { brand: 'DCA' }), 'AZJ02-13');
});

test('guessModelFromProductText skips specs and units and returns "" when unsure', () => {
  for (const text of [
    '600W', '18V', '5.0Ah', '10mm', 'Máy khoan 600W 220V', 'Pin 18V 5.0Ah', 'Thước dây 5m', 'Mũi khoan 10mm 125mm',
    'Máy bơm 1HP 50Hz 10bar 5kg 100%', 'Máy khoan 600 W', 'Kìm điện 8 inch', 'Bộ 100 món', 'Bộ tua vít đa năng (9 cây)',
    'MÁY CƯA ĐA GÓC TRƯỢT(260MM)', 'MÁY TỈA MÉP DÙNG PIN(BL)(40V MAX)', 'MÁY CẮT BÊ TÔNG DÙNG PIN(230MM/BL)(40V MAX)',
    'LƯỠI CƯA HỢP KIM 185MMX30MM20T', 'Đá cắt 100x2x16mm', 'Đầu tuýp tác động 3/4" 32mm', 'Găng tay phủ Nitri size XL',
    'Máy khoan pin', 'khoan', 'GSB', 'Ø10mm', '', '   ', null, undefined,
  ]) {
    assert.equal(guessModelFromProductText(text), '', String(text));
  }
  // A bare catalogue number is still a guess when no letter+digit code exists.
  assert.equal(guessModelFromProductText("Kìm cắt mũi cong VDE 6'' SATA 70232"), '70232');
  assert.equal(guessModelFromProductText('Cờ lê 2 đầu SATA 13/16inch 40110'), '40110');
  assert.equal(guessModelFromProductText('Máy đánh cạnh Makita 3711'), '3711');
});

test('buildQuickAddPrefill fills the dialog from the typed text, the row brand/unit and its gross price', () => {
  const prefill = buildQuickAddPrefill({
    query: '  Máy khoan động lực Bosch GSB 600 \nCông suất 600W', brand: ' Bosch ', unit: 'Cái', grossPrice: 976320.4,
  });
  assert.deepEqual({ ...prefill, priceDate: undefined }, {
    brand: 'Bosch', model: 'GSB 600', name: 'Máy khoan động lực Bosch GSB 600', unit: 'cái', priceRetail: 976320,
    vatIncluded: true, contactOnly: false, priceDate: undefined,
  });
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  assert.equal(prefill.priceDate, `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`, 'local date like emptyPriceItem');

  const empty = buildQuickAddPrefill();
  assert.deepEqual([empty.brand, empty.model, empty.name, empty.unit, empty.priceRetail], ['', '', '', 'cái', 0]);
  for (const grossPrice of [0, -5, null, undefined, 'abc', Number.NaN]) {
    assert.equal(buildQuickAddPrefill({ query: 'x', grossPrice }).priceRetail, 0, String(grossPrice));
  }
  assert.equal(buildQuickAddPrefill({ query: 'x', unit: '  BỘ ' }).unit, 'bộ');
  assert.equal(buildQuickAddPrefill({ query: 'x', unit: null, brand: null }).brand, '');

  // The prefill is a valid PriceItemDialog form once merged over its defaults.
  const { errors, item } = validatePriceItem({
    sku: '', priceLabel: 'Liên hệ', hasWholesale: false, priceWholesale: 0, wholesaleMinQty: '', note: '', ...prefill,
  });
  assert.deepEqual(errors, {});
  assert.equal(item.search_text, 'bosch gsb 600 may khoan dong luc bosch gsb 600');
  assert.equal(item.price_retail, 976320);
});
