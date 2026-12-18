import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alternateGross, buildCandidates, buildItemIndex, detectPriceBasis, evaluateItem, extractObservations, formatGap,
  guessBrand, matchItem, median, normalizeCode, proposalGap, similarItems, toGross,
} from '../src/utils/priceProposals.js';

const ITEMS = [
  { id: 1, brand: 'Kawasaki', model: 'KPT-52K', sku: null, name: 'HAMMER KIT', unit: 'bộ', price_retail: 2616000, price_label: null, is_active: true },
  { id: 2, brand: 'Bosch', model: 'GSB 600', sku: '06011A03K0', name: 'Máy khoan', unit: 'cái', price_retail: 976000, price_label: null, is_active: true },
  { id: 3, brand: 'Bosch', model: 'GSB 600', sku: '06011A03K1', name: 'Máy khoan bộ', unit: 'cái', price_retail: 1200000, price_label: null, is_active: true },
  { id: 4, brand: 'Makita', model: '3711', sku: null, name: 'Máy đánh cạnh', unit: 'cái', price_retail: 1718000, price_label: null, is_active: true },
  { id: 5, brand: 'King Tony', model: '3711', sku: null, name: 'Tuýp', unit: null, price_retail: 50000, price_label: null, is_active: true },
  { id: 6, brand: 'IRWIN', model: 'T10', sku: null, name: 'Kìm', unit: null, price_retail: null, price_label: 'Liên hệ', is_active: true },
  { id: 7, brand: 'TOTAL', model: 'TT5006-2', sku: null, name: 'Máy phun sơn', unit: 'cái', price_retail: 922000, price_label: null, is_active: false },
  { id: 8, brand: 'Asaki', model: 'AK-1', sku: null, name: 'Thước', unit: null, price_retail: 100000, price_label: null, is_active: true },
  { id: 9, brand: 'Stanley', model: 'AK-1', sku: null, name: 'Thước', unit: null, price_retail: 120000, price_label: null, is_active: false },
  { id: 10, brand: 'Stanley', model: 'AK-1', sku: null, name: 'Thước 2', unit: null, price_retail: 120000, price_label: null, is_active: false },
];
const index = buildItemIndex(ITEMS);

test('normalizeCode keeps letters and digits and drops placeholders', () => {
  assert.equal(normalizeCode('KPT-52K'), 'kpt52k');
  assert.equal(normalizeCode(' NB 250E '), 'nb250e');
  assert.equal(normalizeCode('KST-308 Ø2.0'), 'kst30820');
  assert.equal(normalizeCode('Đ-30CX'), 'd30cx');
  for (const raw of ['', null, '[số định danh ẩn]', '[040]26', 'Ø22 × 50 mm', '-', 'A']) assert.equal(normalizeCode(raw), '', String(raw));
});

test('detectPriceBasis reads every written variant seen in the reports', () => {
  const written = {
    'Chưa VAT': 'net', pre_vat: 'net', 'Giá trước VAT': 'net', 'Trước VAT': 'net', 'Chưa VAT trên dòng hàng': 'net',
    'Giá trước VAT, đơn giá làm tròn đến đồng, tổng dòng theo PO': 'net', 'Giá trước VAT trên báo giá cập nhật': 'net',
    'Giá trước VAT làm tròn theo tổng dòng trên hóa đơn nháp': 'net', 'Đã VAT': 'gross', vat_included: 'gross',
    'Đã VAT 8%': 'gross', 'Đã VAT và vận chuyển': 'gross',
  };
  for (const [text, basis] of Object.entries(written)) {
    const result = detectPriceBasis({ item_price_basis: text, items: [] });
    assert.equal(result.basis, basis, text);
    assert.equal(result.source, 'explicit', text);
  }
  assert.equal(detectPriceBasis({ item_price_basis: 'Đã VAT và vận chuyển' }).includesShipping, true);
  assert.equal(detectPriceBasis({ item_price_basis: 'Đã VAT' }).includesShipping, false);
  assert.equal(detectPriceBasis({ item_price_basis: 'Đã VAT 8%' }).rate, 8);
});

test('detectPriceBasis derives the basis from totals, then the note, then defaults to gross', () => {
  const items = [{ unit_price: 1000000, qty: 2 }];
  assert.deepEqual(detectPriceBasis({ items, total_amount: 2000000 }), { basis: 'gross', source: 'derived', rate: 8, includesShipping: false });
  assert.equal(detectPriceBasis({ items, total_amount: 2070000, shipping_fee: 70000 }).basis, 'gross');
  assert.deepEqual(detectPriceBasis({ items, total_amount: 2160000 }), { basis: 'net', source: 'derived', rate: 8, includesShipping: false });
  assert.equal(detectPriceBasis({ items, total_amount: 2235600, shipping_fee: 70000 }).basis, 'net', '(sum + ship) × 1.08');
  assert.equal(detectPriceBasis({ items, total_amount: 2200000, vat_rate: 10 }).basis, 'net');
  // "chưa VAT 5%" in the note: the rate comes from the note, the totals decide the basis.
  const fivePercent = detectPriceBasis({ items: [{ unit_price: 4476190, qty: 1 }], total_amount: 4700000, note: 'Đơn giá chưa VAT 5%.' });
  assert.deepEqual([fivePercent.basis, fivePercent.source, fivePercent.rate], ['net', 'derived', 5]);
  assert.deepEqual(detectPriceBasis({ items, note: 'Giá chưa VAT' }), { basis: 'net', source: 'derived', rate: 8, includesShipping: false });
  assert.deepEqual(detectPriceBasis({ items, total_amount: 2500000, invoice_company: 'Công ty A', vat_rate: 8 }),
    { basis: 'gross', source: 'inferred', rate: 8, includesShipping: false }, 'totals that fit neither reading');
  assert.equal(detectPriceBasis({}).source, 'inferred');
});

test('toGross, alternateGross and median', () => {
  assert.equal(toGross(2378000, 'net', 8), 2568240);
  assert.equal(toGross(920000, 'gross', 8), 920000);
  assert.equal(alternateGross({ unit_price: 920000, price_basis: 'gross', vat_rate: 8 }), 993600);
  assert.equal(alternateGross({ unit_price: 1000, price_basis: 'net', vat_rate: 10 }), 1000);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 3);
  assert.equal(median([]), null);
});

test('matchItem prefers SKU, then the brand in the name, then active rows', () => {
  assert.equal(matchItem('kpt52k', 'Bộ búa hơi đục Kawasaki', index).item.id, 1);
  assert.equal(matchItem('06011a03k1', 'Bosch GSB 600', index).item.id, 3);
  assert.equal(matchItem('gsb600', 'Máy khoan Bosch', index).status, 'ambiguous');
  assert.equal(matchItem('3711', 'Máy đánh cạnh Makita', index).item.id, 4);
  assert.equal(matchItem('3711', 'Tuýp Kingtony 3711', index).item.id, 5, 'brand written without the space');
  assert.equal(matchItem('3711', 'Máy đánh cạnh', index).status, 'ambiguous');
  assert.equal(matchItem('ak1', 'Thước', index).item.id, 8, 'the only active row wins');
  assert.equal(matchItem('tt50062', 'Máy phun sơn', index).item.id, 7, 'inactive rows still match');
  assert.deepEqual(matchItem('fr3001', 'Máy cắt cỏ STIHL', index), { status: 'unmatched', item: null });
  assert.equal(guessBrand('Thước thủy Asaki 600 mm', index), 'Asaki');
  assert.equal(guessBrand('Máy cắt cỏ STIHL', index), null);
});

const order = (id, items, extra = {}) => ({ id, date: '2026-12-18', customer: 'Khách', sales_entity: 'Minh Triết', items, ...extra });

test('extractObservations converts prices, skips unusable lines and counts matches', () => {
  const { observations, stats } = extractObservations([{
    date: '2026-12-18',
    orders: [
      order('NB-1', [{ code: 'KPT-52K', name: 'Bộ búa hơi đục Kawasaki', qty: 1, unit_price: 2378000, total: 2378000 }], { item_price_basis: 'Chưa VAT', vat_rate: 8 }),
      order('NB-2', [
        { code: '[số định danh ẩn]', name: 'Lưỡi cưa', qty: 1, unit_price: 110000 },
        { code: 'GM 309L', name: 'Dây hàn', qty: 1, unit_price: null },
        { code: 'FR 3001', name: 'Máy cắt cỏ STIHL', qty: 1, unit_price: 3275000 },
        { code: 'GSB 600', name: 'Máy khoan Bosch', qty: 1, unit_price: 900000 },
      ]),
      { items: [{ code: 'X1', unit_price: 1 }] },
    ],
  }], index);
  assert.deepEqual(stats, { orders: 2, lines: 5, no_price: 1, no_code: 1, matched: 1, unmatched: 1, ambiguous: 1 });
  const [kawasaki, stihl] = observations;
  assert.deepEqual(
    [kawasaki.source_key, kawasaki.gross_price, kawasaki.price_basis, kawasaki.basis_source, kawasaki.matched_item_id, kawasaki.match_status],
    ['NB-1#0', 2568240, 'net', 'explicit', 1, 'matched'],
  );
  assert.deepEqual([stihl.source_key, stihl.code_norm, stihl.match_status, stihl.basis_source], ['NB-2#2', 'fr3001', 'unmatched', 'inferred']);
});

const obs = (key, itemId, gross, extra = {}) => ({
  source_key: key, order_id: key.split('#')[0], sale_date: '2026-12-18', matched_item_id: itemId, match_status: 'matched',
  gross_price: gross, unit_price: gross, price_basis: 'gross', basis_source: 'derived', includes_shipping: false,
  code_norm: 'x', code_raw: 'X', name_raw: 'X', ...extra,
});

test('evaluateItem: discounts are normal, selling above or repeated big gaps are not', () => {
  const kpt = ITEMS[0];
  assert.equal(evaluateItem(kpt, [obs('A#0', 1, 2568240)]), null, 'one discounted order');
  assert.equal(evaluateItem(kpt, [obs('A#0', 1, 2400000)]), null, 'one order 8% below');
  assert.equal(evaluateItem(kpt, [obs('A#0', 1, 2400000), obs('A#1', 1, 2410000)]), null, 'two lines of the same order');
  assert.equal(evaluateItem(kpt, [obs('A#0', 1, 2620000)]), null, 'within 0.5%');

  const gap = evaluateItem(kpt, [obs('A#0', 1, 2400000), obs('B#0', 1, 2450000), obs('C#0', 1, 2600000, { sale_date: '2026-12-19' })]);
  assert.equal(gap.reason_code, 'repeated_gap');
  assert.equal(gap.proposed_price, 2425000, 'median of the triggering sales, rounded to 1.000');
  assert.deepEqual([gap.order_count, gap.obs_count, gap.min_gross, gap.max_gross, gap.last_sale_date], [2, 2, 2400000, 2600000, '2026-12-19']);
  assert.deepEqual(gap.evidence_keys, ['A#0', 'B#0']);
  assert.equal(gap.vat_uncertain, false);
  assert.equal(gap.proposal_key, 'item:1');

  const above = evaluateItem(kpt, [obs('A#0', 1, 2700400, { basis_source: 'inferred' }), obs('B#0', 1, 2500000)]);
  assert.deepEqual([above.reason_code, above.proposed_price, above.vat_uncertain], ['sold_above', 2700000, true]);
  assert.match(above.reason_text, /2\.700\.400 đ/);

  assert.equal(evaluateItem(kpt, [obs('A#0', 1, 3000000, { includes_shipping: true })]), null, 'prices with shipping are ignored');

  const noPrice = evaluateItem(ITEMS[5], [obs('A#0', 6, 150000)]);
  assert.deepEqual([noPrice.reason_code, noPrice.current_price, noPrice.proposed_price], ['no_price', null, 150000]);
  assert.match(noPrice.reason_text, /Liên hệ/);

  const inactive = evaluateItem(ITEMS[6], [obs('A#0', 7, 990000)]);
  assert.match(inactive.reason_text, /ngưng bán/);

  // Rounds back to the list price → nothing to propose.
  assert.equal(evaluateItem({ ...kpt, price_retail: 1000 }, [obs('A#0', 1, 1400), obs('B#0', 1, 1300)]), null);
});

test('buildCandidates groups by item and by unmatched code inside the window', () => {
  const observations = [
    obs('A#0', 1, 2700000),
    obs('OLD#0', 1, 2900000, { sale_date: '2026-10-01' }),
    obs('B#0', null, 3537000, { match_status: 'unmatched', code_norm: 'fr3001', code_raw: 'FR 3001', name_raw: 'Máy cắt cỏ STIHL', basis_source: 'inferred' }),
    obs('C#0', null, 3600000, { match_status: 'unmatched', code_norm: 'fr3001', code_raw: 'FR-3001', name_raw: 'Máy cắt cỏ STIHL FR3001', sale_date: '2026-12-19' }),
    obs('D#0', null, 110000, { match_status: 'unmatched', code_norm: 'ak0111', code_raw: 'AK-0111', name_raw: 'Thước thủy Asaki 600 mm' }),
    obs('E#0', null, 900000, { match_status: 'ambiguous', code_norm: 'gsb600' }),
    obs('F#0', 99, 900000),
  ];
  const candidates = buildCandidates(observations, ITEMS, index, { windowStart: '2026-11-19' });
  assert.deepEqual(candidates.map((c) => c.proposal_key), ['code:ak0111', 'code:fr3001', 'item:1']);

  const [asaki, stihl, kpt] = candidates;
  assert.deepEqual([kpt.reason_code, kpt.proposed_price, kpt.evidence_keys, kpt.window_start], ['sold_above', 2700000, ['A#0'], '2026-11-19']);
  assert.deepEqual(
    [stihl.kind, stihl.model, stihl.name, stihl.brand, stihl.proposed_price, stihl.order_count, stihl.vat_uncertain, stihl.current_price],
    ['create', 'FR-3001', 'Máy cắt cỏ STIHL FR3001', null, 3569000, 2, false, null],
  );
  assert.equal(asaki.brand, 'Asaki');
  assert.equal(asaki.reason_code, 'new_code');
  assert.doesNotMatch(stihl.reason_text, /Gần giống/);
});

test('similarItems hints at suffix variants without matching them', () => {
  const extra = buildItemIndex([
    ...ITEMS,
    { id: 20, brand: 'DeWalt', model: 'DCF892N-B1', sku: null, name: 'Máy siết', price_retail: 1, is_active: true },
    { id: 21, brand: 'Bosch', model: 'GBH 2-26', sku: null, name: 'Khoan búa', price_retail: 1, is_active: true },
  ]);
  assert.deepEqual(similarItems('dcf892n', extra).map((item) => item.id), [20]);
  assert.deepEqual(similarItems('gbh226dre', extra).map((item) => item.id), [21]);
  assert.deepEqual(similarItems('kpt', extra), [], 'too short');
  assert.deepEqual(similarItems('kpt52kxxxxx', extra), [], 'too different');
  assert.equal(matchItem('dcf892n', 'Máy siết DeWalt', extra).status, 'unmatched');
  const [candidate] = buildCandidates(
    [obs('A#0', null, 2000000, { match_status: 'unmatched', code_norm: 'dcf892n', code_raw: 'DCF892N', name_raw: 'Máy siết bu lông pin Dewalt' })],
    [], extra, { windowStart: '2026-11-19' },
  );
  assert.match(candidate.reason_text, /Gần giống: DeWalt DCF892N-B1\./);
  assert.equal(candidate.brand, 'DeWalt', 'brand guessed case-insensitively');
});

test('proposalGap and formatGap', () => {
  assert.equal(formatGap(proposalGap(1000000, 1052000)), '+5,2%');
  assert.equal(formatGap(proposalGap(1000000, 950000)), '-5%');
  assert.equal(proposalGap(null, 1000), null);
  assert.equal(formatGap(null), '');
});
