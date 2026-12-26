import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { getQuotationCompany } from '../data/quotationCompany.js';
import {
  buildSummaryRows, calculateQuotation, convertItemsForVatMode, DEFAULT_TERMS, duplicateItem, editableSnapshot,
  emptyQuotation, formatQuotationZaloText, parseFlexibleNumber, quotationListReturnPath, quotationPayload,
} from './quotation.js';
import {
  currentMonthRange, nextQuotationListParams, readQuotationListParams, sortParams,
} from './quotationList.js';
import { parsePastedProducts, parseProductImportRows } from './quotationImport.js';
import { buildQuotationWorkbook } from './quotationExcel.js';
import { computePdfStampPlacement } from './quotationPdf.js';

const item = (overrides = {}) => ({
  key: 'k', product_name: 'Máy khoan GBH 2-26', description: 'Công suất 830W', brand: 'Bosch',
  quantity: 2, unit: 'Cái', unit_price: 1000000, vat_rate: 8, ...overrides,
});

const quotation = (overrides = {}) => ({
  quotation_no: 'BG-20261219-0001', quotation_date: '2026-12-19', customer_name: 'Công ty Ánh Dương',
  discount_type: 'amount', discount_value: 0, shipping_fee: 0, vat_mode: 'included',
  note: 'Ghi chú nội bộ: khách quen, giảm thêm nếu hỏi', terms: { ...DEFAULT_TERMS },
  prepared_by_name: 'Nhân viên A', prepared_by_phone: '0901 234 567',
  items: [item()], ...overrides,
});

test('parseFlexibleNumber reads Vietnamese and US number styles', () => {
  assert.equal(parseFlexibleNumber('2.500.000'), 2500000);
  assert.equal(parseFlexibleNumber('2,500,000'), 2500000);
  assert.equal(parseFlexibleNumber('2.500.000 đ'), 2500000);
  assert.equal(parseFlexibleNumber('2.500.000 VNĐ'), 2500000);
  assert.equal(parseFlexibleNumber('1.250.000₫'), 1250000);
  assert.equal(parseFlexibleNumber('1,5'), 1.5);
  assert.equal(parseFlexibleNumber('1.5'), 1.5);
  assert.equal(parseFlexibleNumber('2,500,000.75'), 2500000.75);
  assert.equal(parseFlexibleNumber('2.500.000,5'), 2500000.5);
  assert.equal(parseFlexibleNumber(' 750 000 '), 750000);
  assert.equal(parseFlexibleNumber(1200), 1200);
  assert.equal(parseFlexibleNumber('-3'), -3);
  assert.equal(parseFlexibleNumber('abc'), 0);
  assert.equal(parseFlexibleNumber('abc', 7), 7);
  assert.equal(parseFlexibleNumber(null, 1), 1);
  assert.equal(parseFlexibleNumber('', 1), 1);
  assert.equal(parseFlexibleNumber(Number.NaN, 4), 4);
  assert.equal(parseFlexibleNumber('1.2.3,4.5', 9), 9);
});

test('buildSummaryRows: included without discount or shipping keeps only the total', () => {
  const data = quotation();
  const summary = calculateQuotation(data);
  const rows = buildSummaryRows(data, summary);
  assert.deepEqual(rows.preTotalRows, []);
  assert.deepEqual(rows.totalRow, { label: 'TỔNG CỘNG ĐÃ GỒM VAT', value: 2000000 });
  assert.equal(rows.wordsText, `Bằng chữ: ${summary.words}`);
});

test('buildSummaryRows: discount (%) and shipping add up to the total', () => {
  const data = quotation({ discount_type: 'percent', discount_value: 7.5, shipping_fee: 50000 });
  const summary = calculateQuotation(data);
  const rows = buildSummaryRows(data, summary);
  assert.deepEqual(rows.preTotalRows.map((row) => row.key), ['subtotal', 'discount', 'shipping']);
  assert.equal(rows.preTotalRows[1].label, 'CHIẾT KHẤU (7,5%)');
  assert.equal(rows.preTotalRows[1].value, -150000);
  const sum = rows.preTotalRows.reduce((total, row) => total + row.value, 0);
  assert.equal(sum, rows.totalRow.value);
  assert.equal(rows.totalRow.value, 1900000);
  const amountOnly = buildSummaryRows(quotation({ discount_value: 100000 }), calculateQuotation(quotation({ discount_value: 100000 })));
  assert.equal(amountOnly.preTotalRows[1].label, 'CHIẾT KHẤU');
});

test('buildSummaryRows: common and per-item VAT keep the documented order', () => {
  const common = quotation({ vat_mode: '8', discount_value: 100000, shipping_fee: 20000 });
  const commonRows = buildSummaryRows(common, calculateQuotation(common));
  assert.deepEqual(commonRows.preTotalRows.map((row) => row.key), ['subtotal', 'discount', 'shipping', 'pre_vat', 'vat_8']);
  assert.equal(commonRows.totalRow.label, 'TỔNG TIỀN ĐÃ GỒM VAT');

  const perItem = quotation({
    vat_mode: 'per_item', discount_type: 'percent', discount_value: 10, shipping_fee: 30000,
    items: [item({ vat_rate: 5 }), item({ vat_rate: 8 }), item({ vat_rate: 10 })],
  });
  const summary = calculateQuotation(perItem);
  const rows = buildSummaryRows(perItem, summary);
  assert.deepEqual(rows.preTotalRows.map((row) => row.key), ['subtotal', 'discount', 'shipping', 'pre_vat', 'vat_10', 'vat_8', 'vat_5']);
  const preVat = rows.preTotalRows.find((row) => row.key === 'pre_vat').value;
  const vat = rows.preTotalRows.filter((row) => row.key.startsWith('vat_')).reduce((total, row) => total + row.value, 0);
  assert.equal(preVat + vat, rows.totalRow.value);

  const noAdjustments = quotation({ vat_mode: '10' });
  assert.deepEqual(buildSummaryRows(noAdjustments, calculateQuotation(noAdjustments)).preTotalRows.map((row) => row.key), ['pre_vat', 'vat_10']);
});

test('convertItemsForVatMode returns to the exact list price after several mode changes', () => {
  const start = [item({ unit_price: 1080000, source_gross_price: 1080000 })];
  const to8 = convertItemsForVatMode(start, 'included', '8');
  assert.equal(to8.changedCount, 1);
  assert.equal(to8.items[0].unit_price, 1000000);
  const to10 = convertItemsForVatMode(to8.items, '8', '10');
  assert.equal(to10.items[0].unit_price, Math.round(1080000 / 1.1));
  const back = convertItemsForVatMode(to10.items, '10', 'included');
  assert.equal(back.items[0].unit_price, 1080000);
  assert.equal(back.items[0].source_gross_price, 1080000);
});

test('convertItemsForVatMode ignores a stale gross price after prices were kept', () => {
  // From the price list (2.700.000 incl. VAT), mode switched to 8% with "Giữ nguyên":
  // 2.700.000 is now a pre-VAT price, so its gross is 2.916.000, not the old list price.
  const kept = [item({ unit_price: 2700000, source_gross_price: 2700000 })];
  const to10 = convertItemsForVatMode(kept, '8', '10');
  assert.equal(to10.items[0].source_gross_price, 2916000);
  assert.equal(to10.items[0].unit_price, Math.round(2916000 / 1.1));
  assert.equal(convertItemsForVatMode(kept, '8', 'included').items[0].unit_price, 2916000);
});

test('convertItemsForVatMode re-prices typed prices from the current price', () => {
  const typed = [item({ unit_price: 1000000 }), item({ unit_price: 0 }), item({ unit_price: 500000, vat_rate: 8 })];
  const result = convertItemsForVatMode(typed, '8', 'included');
  assert.equal(result.changedCount, 2);
  assert.deepEqual(result.items.map((row) => row.unit_price), [1080000, 0, 540000]);
  assert.equal(result.items[1], typed[1], 'rows without a price are left untouched');

  // per_item uses each row's own rate; rows whose rate does not change are not counted.
  const mixed = [item({ unit_price: 100000, vat_rate: 8 }), item({ unit_price: 100000, vat_rate: 10 })];
  const fromPerItem = convertItemsForVatMode(mixed, 'per_item', '8');
  assert.equal(fromPerItem.changedCount, 1);
  assert.deepEqual(fromPerItem.items.map((row) => row.unit_price), [100000, 101852]);
  assert.equal(convertItemsForVatMode(mixed, '8', '8').changedCount, 0);
});

test('runtime source_gross_price and duplicated rows never leak into the saved payload or dirty check', () => {
  const base = quotation({ items: [item({ id: 'db-1' })] });
  const withGross = quotation({ items: [item({ id: 'db-1', source_gross_price: 1080000 })] });
  assert.equal(editableSnapshot(base), editableSnapshot(withGross));
  assert.ok(!('source_gross_price' in quotationPayload(withGross, 'draft').items[0]));

  const copy = duplicateItem(withGross.items[0]);
  assert.notEqual(copy.key, withGross.items[0].key);
  assert.ok(!('id' in copy));
  for (const field of ['product_name', 'description', 'brand', 'quantity', 'unit', 'unit_price', 'vat_rate', 'source_gross_price']) {
    assert.equal(copy[field], withGross.items[0][field]);
  }
});

test('parsePastedProducts maps 1–6 columns, skips headers and reads VN/US numbers', () => {
  const six = parsePastedProducts('Tên sản phẩm\tMô tả\tThương hiệu\tSố lượng\tĐVT\tĐơn giá\r\nMáy khoan\t830W\tBosch\t2\tBộ\t2.500.000\r\n');
  assert.deepEqual(six, [{ product_name: 'Máy khoan', description: '830W', brand: 'Bosch', quantity: 2, unit: 'Bộ', unit_price: 2500000 }]);
  assert.deepEqual(parsePastedProducts('Máy cắt\tMakita\t3\tCái\t1,250,000'), [
    { product_name: 'Máy cắt', description: '', brand: 'Makita', quantity: 3, unit: 'Cái', unit_price: 1250000 },
  ]);
  assert.deepEqual(parsePastedProducts('Đá cắt\t10\tViên\t15.000')[0], {
    product_name: 'Đá cắt', description: '', brand: '', quantity: 10, unit: 'Viên', unit_price: 15000,
  });
  assert.deepEqual(parsePastedProducts('Mũi khoan\t1,5\t20000')[0], {
    product_name: 'Mũi khoan', description: '', brand: '', quantity: 1.5, unit: 'Cái', unit_price: 20000,
  });
  assert.deepEqual(parsePastedProducts('Găng tay\t45.000 đ')[0], {
    product_name: 'Găng tay', description: '', brand: '', quantity: 1, unit: 'Cái', unit_price: 45000,
  });
  assert.deepEqual(parsePastedProducts('Dịch vụ lắp đặt\nBảo trì')[1], {
    product_name: 'Bảo trì', description: '', brand: '', quantity: 1, unit: 'Cái', unit_price: 0,
  });
  // A header without known words is detected because quantity and price are not numbers.
  assert.equal(parsePastedProducts('Hàng\tSL\tGiá\nỐc vít\t100\t500').length, 1);
  // Blank lines, rows without a name and trailing empty columns are ignored; bad numbers fall back.
  const messy = parsePastedProducts('\n\tBosch\t1\tCái\t100\nKìm\t\tabc\t\txyz\t\n\n');
  assert.deepEqual(messy, [{ product_name: 'Kìm', description: '', brand: '', quantity: 1, unit: 'Cái', unit_price: 0 }]);
  // Every line uses the widest line's layout: a row whose last cells are empty keeps its columns.
  const ragged = parsePastedProducts('Tên\tHãng\tSố lượng\tĐVT\tĐơn giá\nMáy khoan\tBosch\t2\tCái\t2.500.000\nThước\t\t3');
  assert.deepEqual(ragged[1], { product_name: 'Thước', description: '', brand: '', quantity: 3, unit: 'Cái', unit_price: 0 });
  assert.deepEqual(parsePastedProducts('   '), []);
});

test('parseProductImportRows reads formatted prices and skips the header row', () => {
  const rows = parseProductImportRows([
    ['Tên sản phẩm', 'Mô tả', 'Thương hiệu', 'Số lượng', 'ĐVT', 'Đơn giá', 'Thành tiền'],
    ['Máy khoan', '', 'Bosch', 2, 'Cái', '2,500,000', 5000000],
    ['Máy mài', '', 'Makita', '', '', '2.500.000'],
    ['Máy cắt', '', '', -1, 'Bộ', 1250000],
    ['', 'Chỉ có mô tả', '', 1, 'Cái', 1],
  ]);
  assert.deepEqual(rows.map((row) => [row.product_name, row.quantity, row.unit, row.unit_price]), [
    ['Máy khoan', 2, 'Cái', 2500000],
    ['Máy mài', 1, 'Cái', 2500000],
    ['Máy cắt', 1, 'Bộ', 1250000],
  ]);
  // Without a header the first row is data.
  assert.equal(parseProductImportRows([['Kìm', '', '', 1, 'Cái', 90000]]).length, 1);
});

test('formatQuotationZaloText summarizes items and totals without the internal note', () => {
  const included = quotation({ discount_type: 'percent', discount_value: 10, shipping_fee: 50000 });
  const text = formatQuotationZaloText(included, calculateQuotation(included));
  assert.match(text, /^BÁO GIÁ — CÔNG TY CP THẾ GIỚI TBCN MINH TRIẾT\n/);
  assert.match(text, /Số BG: BG-20261219-0001 \| Ngày: 19\/12\/2026/);
  assert.match(text, /1\. Máy khoan GBH 2-26 \(Bosch\) — 2 Cái × 1\.000\.000 = 2\.000\.000 đ/);
  assert.match(text, /Tạm tính: 2\.000\.000 đ/);
  assert.match(text, /Chiết khấu \(10%\): -200\.000 đ/);
  assert.match(text, /Phí vận chuyển: 50\.000 đ/);
  assert.match(text, /VAT: Đã bao gồm/);
  assert.match(text, /TỔNG CỘNG: 1\.850\.000 đ/);
  assert.match(text, /Bằng chữ: /);
  assert.match(text, /Hiệu lực: Trong vòng 10 ngày/);
  assert.doesNotMatch(text, /Ghi chú nội bộ|khách quen/);

  const perItem = quotation({ vat_mode: 'per_item', quotation_no: '', items: [item({ vat_rate: 10 }), item({ product_name: '', description: '', unit_price: 0 })] });
  const perItemText = formatQuotationZaloText(perItem, calculateQuotation(perItem));
  assert.match(perItemText, /Số BG: Bản nháp \(chưa cấp số\)/);
  assert.match(perItemText, /= 2\.000\.000 đ \| VAT 10%/);
  assert.match(perItemText, /Tổng tiền chưa VAT: 2\.000\.000 đ\nVAT 10%: 200\.000 đ\nTỔNG CỘNG: 2\.200\.000 đ/);
  assert.doesNotMatch(perItemText, /Tạm tính|Chiết khấu|Phí vận chuyển|\n2\. /);
  const unnamed = quotation({ items: [item({ product_name: '', description: '', brand: '' })] });
  assert.match(formatQuotationZaloText(unnamed, calculateQuotation(unnamed)), /1\. \(Chưa đặt tên\) — 2 Cái/);
});

test('computePdfStampPlacement follows the dragged position and stays on the page', () => {
  const base = { stampWidth: 26, stampHeight: 26, defaultCenterX: 156, defaultCenterY: 200 };
  const atDefault = computePdfStampPlacement({ ...base, stampPosition: { x: 78, y: 60, scale: 1 } });
  assert.deepEqual([atDefault.centerX, atDefault.centerY], [156, 200]);
  const moved = computePdfStampPlacement({ ...base, stampPosition: { x: 50, y: 110 } });
  assert.ok(Math.abs(moved.centerX - (156 - 0.28 * 182)) < 1e-9);
  assert.ok(Math.abs(moved.centerY - (200 + 0.5 * 42)) < 1e-9);
  const farRight = computePdfStampPlacement({ ...base, stampPosition: { x: 150, y: 400 } });
  assert.ok(farRight.x + base.stampWidth <= 210 - 14);
  assert.ok(farRight.y + base.stampHeight <= 297 - 18);
  const missing = computePdfStampPlacement({ ...base, stampPosition: null });
  assert.deepEqual([missing.centerX, missing.centerY], [156, 200]);
});

test('buildQuotationWorkbook writes subtotal rows, words row, merges and moves the signature picture', async () => {
  const template = await readFile(new URL('../../public/templates/bao-gia-minh-triet.xlsx', import.meta.url));
  const data = quotation({
    vat_mode: '8', discount_type: 'percent', discount_value: 10, shipping_fee: 50000,
    items: [item(), item({ product_name: 'Máy mài' }), item({ product_name: 'Máy cắt' })],
  });
  const summary = calculateQuotation(data);
  const zip = await JSZip.loadAsync(await (await buildQuotationWorkbook(template, data, summary)).arrayBuffer());
  const sheet = await zip.file('xl/worksheets/sheet1.xml').async('string');
  for (const label of ['TẠM TÍNH', 'CHIẾT KHẤU (10%)', 'PHÍ VẬN CHUYỂN', 'TỔNG TIỀN<', 'VAT 8%', 'TỔNG TIỀN ĐÃ GỒM VAT', `Bằng chữ: ${summary.words}`]) {
    assert.ok(sheet.includes(label), label);
  }
  assert.doesNotMatch(sheet, /Ghi chú nội bộ/);
  const merges = [...sheet.matchAll(/<mergeCell ref=/g)].length;
  assert.match(sheet, new RegExp(`<mergeCells count="${merges}">`));
  // 7 template merges + 5 subtotal rows + 1 words row.
  assert.equal(merges, 13);
  // totalShift = 2 extra products + 5 subtotal rows + 1 words row.
  const totalShift = 2 + 5 + 1;
  const drawing = await zip.file('xl/drawings/drawing1.xml').async('string');
  const picture = drawing.match(/<xdr:twoCellAnchor[\s\S]*?name="Picture 2"[\s\S]*?<\/xdr:twoCellAnchor>/)[0];
  assert.deepEqual([...picture.matchAll(/<xdr:row>(\d+)<\/xdr:row>/g)].map((match) => Number(match[1])), [27 + totalShift, 35 + totalShift]);
  const styles = await zip.file('xl/styles.xml').async('string');
  const xfCount = Number(styles.match(/<cellXfs count="(\d+)"/)[1]);
  assert.equal([...styles.match(/<cellXfs[\s\S]*?<\/cellXfs>/)[0].matchAll(/<xf /g)].length, xfCount);
  const fontCount = Number(styles.match(/<fonts count="(\d+)"/)[1]);
  assert.equal([...styles.match(/<fonts[\s\S]*?<\/fonts>/)[0].matchAll(/<font>/g)].length, fontCount);
});

test('list filters, sort and page round-trip through the URL', () => {
  const defaults = readQuotationListParams(new URLSearchParams(''));
  assert.deepEqual(defaults, { q: '', status: '', from: '', to: '', mine: false, sort: { key: 'created_at', desc: true }, page: 0 });

  const parsed = readQuotationListParams(new URLSearchParams('q=+GBH%202-26+&status=sent&from=2026-12-01&to=2026-12-19&mine=1&sort=customer_name&page=3'));
  assert.deepEqual(parsed, {
    q: 'GBH 2-26', status: 'sent', from: '2026-12-01', to: '2026-12-19', mine: true,
    sort: { key: 'customer_name', desc: false }, page: 2,
  });
  // Unknown or malformed values fall back to the defaults.
  const junk = readQuotationListParams(new URLSearchParams('status=hacked&from=19/12/2026&sort=drop&dir=sideways&page=-4&mine=yes'));
  assert.deepEqual([junk.status, junk.from, junk.sort, junk.page, junk.mine], ['', '', { key: 'created_at', desc: true }, 0, false]);
  assert.equal(readQuotationListParams(new URLSearchParams('sort=total&dir=asc')).sort.desc, false);
  assert.equal(readQuotationListParams(new URLSearchParams('sort=customer_name&dir=desc')).sort.desc, true);

  assert.deepEqual(sortParams({ key: 'created_at', desc: true }), { sort: '', dir: '' });
  assert.deepEqual(sortParams({ key: 'created_at', desc: false }), { sort: '', dir: 'asc' });
  assert.deepEqual(sortParams({ key: 'customer_name', desc: false }), { sort: 'customer_name', dir: 'asc' });

  const current = new URLSearchParams('q=bosch&status=sent&page=4');
  assert.equal(nextQuotationListParams(current, { status: '' }).toString(), 'q=bosch');
  assert.equal(nextQuotationListParams(current, { mine: true }).toString(), 'q=bosch&status=sent&mine=1');
  assert.equal(nextQuotationListParams(current, { page: 5 }, { keepPage: true }).toString(), 'q=bosch&status=sent&page=5');
  assert.equal(current.toString(), 'q=bosch&status=sent&page=4', 'the input is not mutated');

  assert.deepEqual(currentMonthRange(new Date(2026, 1, 7)), { from: '2026-02-01', to: '2026-02-07' });
});

test('the editor returns only to the Minh Triết list (with its filters)', () => {
  assert.equal(quotationListReturnPath('/bao-gia-minh-triet?q=bosch&page=2'), '/bao-gia-minh-triet?q=bosch&page=2');
  assert.equal(quotationListReturnPath('/bao-gia-minh-triet'), '/bao-gia-minh-triet');
  assert.equal(quotationListReturnPath('https://evil.example/bao-gia-minh-triet'), '/bao-gia-minh-triet');
  assert.equal(quotationListReturnPath('/bao-gia-knm'), '/bao-gia-minh-triet');
  assert.equal(quotationListReturnPath('/bao-gia-minh-triet/x/chinh-sua'), '/bao-gia-minh-triet');
  assert.equal(quotationListReturnPath(undefined, '/x'), '/x');
});

test('Minh Tâm company config, defaults, payload, Zalo text and return path', () => {
  const mt = getQuotationCompany('minh_tam');
  assert.equal(mt.code, 'minh_tam');
  assert.equal(mt.numberPrefix, 'BGMT');
  assert.equal(mt.basePath, '/bao-gia-minh-tam');
  assert.equal(mt.supportsExcel, false);
  assert.equal(mt.bank.accountNo, '153339');
  assert.equal(mt.logo, '/templates/minh-tam-logo.png');

  const draft = emptyQuotation({ full_name: 'Phong' }, { email: 'a@b.vn' }, 'minh_tam');
  assert.equal(draft.company_code, 'minh_tam');
  assert.match(draft.terms.validity, /7 ngày/);

  const payload = quotationPayload(draft, 'draft');
  assert.equal(payload.company_code, 'minh_tam');
  assert.equal(payload.company_name, mt.name);

  const data = quotation({
    company_code: 'minh_tam',
    quotation_no: 'BGMT-20261226-0001',
    terms: mt.defaultTerms,
  });
  const zalo = formatQuotationZaloText(data, calculateQuotation(data));
  assert.ok(zalo.includes(mt.name));
  assert.ok(zalo.includes('BGMT-20261226-0001'));
  assert.ok(zalo.includes('153339'));
  assert.doesNotMatch(zalo, /Ghi chú nội bộ/);

  assert.equal(
    quotationListReturnPath('/bao-gia-minh-tam?status=sent&page=2', '/bao-gia-minh-tam', '/bao-gia-minh-tam'),
    '/bao-gia-minh-tam?status=sent&page=2',
  );
  assert.equal(
    quotationListReturnPath('/bao-gia-minh-triet', '/bao-gia-minh-tam', '/bao-gia-minh-tam'),
    '/bao-gia-minh-tam',
  );
});
