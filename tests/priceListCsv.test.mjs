import test from 'node:test';
import assert from 'node:assert/strict';
import {
  escapeIlikePattern,
  normalizePriceRow,
  normalizeSearchTokens,
  parseCsv,
  parsePriceListCsv,
  priceListItemKey,
  stripVietnameseAccents,
} from '../src/utils/priceListCsv.js';

const HEADER = 'model,hang,ten_ngan,dvt,gia_le,gia_si,sl_si,vat,cap_nhat,ghi_chu';

test('parseCsv handles BOM, quotes, escaped quotes, commas/newlines in quotes, CRLF and LF', () => {
  const rows = parseCsv('\uFEFFa,b,c\r\n"x, y","say ""hi""","line1\nline2"\nlast,,\n');
  assert.deepEqual(rows, [
    ['a', 'b', 'c'],
    ['x, y', 'say "hi"', 'line1\nline2'],
    ['last', '', ''],
  ]);
  assert.throws(() => parseCsv('a,"open'), /ngoặc kép/);
});

test('stripVietnameseAccents removes diacritics including đ/Đ and collapses spaces', () => {
  assert.equal(stripVietnameseAccents('  MÁY KHOAN   Động lực đá '), 'may khoan dong luc da');
  assert.equal(stripVietnameseAccents('ĐỒNG HỒ điều áp'), 'dong ho dieu ap');
});

test('search tokens are accent-free, deduplicated, capped and ilike-escaped', () => {
  assert.deepEqual(normalizeSearchTokens('Khoan  khoan 600'), ['khoan', '600']);
  assert.deepEqual(normalizeSearchTokens('HSS-CO 5% a_b c\\d'), ['hss-co', '5\\%', 'a\\_b', 'c\\\\d']);
  assert.equal(normalizeSearchTokens('a b c d e f g h').length, 6);
  assert.equal(escapeIlikePattern('100%_\\'), '100\\%\\_\\\\');
  assert.deepEqual(normalizeSearchTokens('   '), []);
});

test('normalizePriceRow extracts Bosch SKU, handles "Liên hệ", blanks, units, VAT and dates', () => {
  const bosch = normalizePriceRow({
    model: 'GSB 600', hang: 'Bosch', ten_ngan: 'Khoan động lực GSB 600 (bộ hộp công cụ)', dvt: 'Bộ',
    gia_le: '1602000', gia_si: '', sl_si: '', vat: 'da_gom', cap_nhat: '2026-12-02',
    ghi_chu: 'Mã hàng: 06011A03K2; Bảng giá Bosch Q4/2026',
  }, 5);
  assert.deepEqual(bosch.errors, []);
  assert.equal(bosch.row.sku, '06011A03K2');
  assert.equal(bosch.row.unit, 'bộ');
  assert.equal(bosch.row.price_retail, 1602000);
  assert.equal(bosch.row.vat_included, true);
  assert.equal(bosch.row.price_date, '2026-12-02');
  assert.equal(bosch.row.search_text, 'bosch gsb 600 khoan dong luc gsb 600 (bo hop cong cu) 06011a03k2');

  const contact = normalizePriceRow({ model: 'X1', hang: 'IRWIN', ten_ngan: 'Mũi', dvt: '', gia_le: 'Liên hệ', vat: '', cap_nhat: '', ghi_chu: '' });
  assert.equal(contact.row.price_retail, null);
  assert.equal(contact.row.price_label, 'Liên hệ');
  assert.equal(contact.row.vat_included, null);
  assert.equal(contact.row.price_date, null);
  assert.equal(contact.row.unit, null);
  assert.equal(contact.row.note, null);

  const blank = normalizePriceRow({ model: 'Y', hang: 'DeWalt', ten_ngan: 'Thước', dvt: '6/60', gia_le: '', vat: '', cap_nhat: '' });
  assert.equal(blank.row.price_retail, null);
  assert.equal(blank.row.price_label, null);
  assert.equal(blank.row.unit, '6/60');
  assert.equal(normalizePriceRow({ model: 'Z', hang: 'TOTAL', ten_ngan: 'Kìm', dvt: 'PCS', gia_le: '1' }).row.unit, 'pcs');

  const wholesale = normalizePriceRow({ model: 'VENUS OXY', hang: 'Tanaka', ten_ngan: 'Đồng hồ', gia_le: '1354000', gia_si: '1236000', sl_si: '10', vat: 'da_gom' });
  assert.equal(wholesale.row.price_wholesale, 1236000);
  assert.equal(wholesale.row.wholesale_min_qty, 10);

  const odd = normalizePriceRow({ model: 'A', hang: 'B', ten_ngan: 'C', gia_le: '1', vat: 'chua_gom', cap_nhat: '18/11/2026', gia_si: 'abc' }, 9);
  assert.equal(odd.warnings.length, 1);
  assert.deepEqual(odd.errors.map((error) => error.line), [9, 9]);
});

test('parsePriceListCsv validates headers and column counts and detects duplicate keys', () => {
  assert.match(parsePriceListCsv('').errors[0].message, /rỗng/);
  assert.match(parsePriceListCsv('model,hang\nA,B').errors[0].message, /Thiếu cột/);

  const csv = [
    `\uFEFF${HEADER}`,
    'GSB 600,Bosch,Khoan GSB 600,cái,976000,,,da_gom,2026-12-02,"Mã hàng: 06011A03K0; Bảng giá"',
    'GSB 600,Bosch,"Khoan GSB 600 (valy, 100 món)",bộ,1660000,,,da_gom,2026-12-02,"Mã hàng: 06011A03K1; Bảng giá"',
    '3711,Makita,"MÁY ĐÁNH CẠNH(6,35MM/1/4"")",cái,1718000,,,da_gom,2026-11-18,',
    '3711,makita,Trùng,cái,1,,,da_gom,,',
    'bad,row',
  ].join('\r\n');
  const result = parsePriceListCsv(csv);
  assert.equal(result.rows.length, 3);
  assert.equal(result.rows[2].name, 'MÁY ĐÁNH CẠNH(6,35MM/1/4")');
  assert.deepEqual(result.duplicates.map((dup) => [dup.line, dup.firstLine, dup.key]), [[5, 4, 'makita|3711']]);
  assert.deepEqual(result.errors.map((error) => error.line), [6]);
  assert.equal(priceListItemKey(result.rows[0]), 'bosch|06011a03k0');
  assert.equal(priceListItemKey({ brand: 'Makita', model: '4100NH', sku: null }), 'makita|4100nh');
});
