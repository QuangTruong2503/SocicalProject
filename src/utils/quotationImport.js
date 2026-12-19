import * as XLSX from 'xlsx';
import { downloadWorkbook } from './fileSaver.js';
import { parseFlexibleNumber } from './quotation.js';

const TEMPLATE_HEADERS = ['Tên sản phẩm', 'Mô tả', 'Thương hiệu', 'Số lượng', 'ĐVT', 'Đơn giá'];
const TEMPLATE_EXAMPLE = ['Máy khoan bê tông Bosch GBH 2-26', 'Công suất 830W, kèm phụ kiện', 'Bosch', 1, 'Cái', 2500000];

export function downloadProductImportTemplate() {
  const sheet = XLSX.utils.aoa_to_sheet([TEMPLATE_HEADERS, TEMPLATE_EXAMPLE]);
  sheet['!cols'] = [{ wch: 42 }, { wch: 42 }, { wch: 18 }, { wch: 10 }, { wch: 10 }, { wch: 14 }];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, 'San pham');
  downloadWorkbook(workbook, 'Mau-nhap-san-pham.xlsx');
}

// Cùng thứ tự cột với file mẫu nhập để có thể sửa rồi nhập lại; cột Thành tiền chỉ để tham khảo.
export function exportProductsToExcel(items, filename = 'Danh-sach-san-pham.xlsx') {
  const rows = (items || [])
    .filter((item) => item.product_name?.trim() || item.description?.trim())
    .map((item) => {
      const quantity = Number(item.quantity) || 0;
      const unitPrice = Number(item.unit_price) || 0;
      return [item.product_name || '', item.description || '', item.brand || '', quantity, item.unit || '', unitPrice, quantity * unitPrice];
    });
  if (!rows.length) throw new Error('Chưa có sản phẩm nào để xuất.');
  const sheet = XLSX.utils.aoa_to_sheet([[...TEMPLATE_HEADERS, 'Thành tiền'], ...rows]);
  sheet['!cols'] = [{ wch: 42 }, { wch: 42 }, { wch: 18 }, { wch: 10 }, { wch: 10 }, { wch: 14 }, { wch: 16 }];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, 'San pham');
  downloadWorkbook(workbook, filename);
  return rows.length;
}

const text = (value) => String(value ?? '').trim();
const fold = (value) => text(value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');

// A quantity that is empty, not a number or not positive falls back to 1.
const toQuantity = (value) => {
  const quantity = parseFlexibleNumber(value, 1);
  return quantity > 0 ? Math.max(0.001, quantity) : 1;
};
const toUnitPrice = (value) => Math.max(0, Math.round(parseFlexibleNumber(value, 0)));

const IMPORT_HEADER_WORDS = ['ten san pham', 'product', 'stt'];

/**
 * Rows of the import template (A Tên sản phẩm, B Mô tả, C Thương hiệu, D Số lượng, E ĐVT,
 * F Đơn giá). Extra columns (G "Thành tiền" from exportProductsToExcel) are ignored.
 */
export function parseProductImportRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const first = list[0] || [];
  const isHeader = IMPORT_HEADER_WORDS.some((word) => fold(first[0]).includes(word));
  return list.slice(isHeader ? 1 : 0)
    .map((row) => ({
      product_name: text(row?.[0]),
      description: text(row?.[1]),
      brand: text(row?.[2]),
      quantity: toQuantity(row?.[3]),
      unit: text(row?.[4]) || 'Cái',
      unit_price: toUnitPrice(row?.[5]),
    }))
    .filter((item) => item.product_name);
}

export async function parseProductImportFile(file) {
  const buffer = await file.arrayBuffer();
  // raw: numeric cells come back as numbers; prices typed as text ("2.500.000") are parsed below.
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false, raw: true });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) throw new Error('Không tìm thấy sheet dữ liệu trong file.');

  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: false, defval: '', raw: true });
  const items = parseProductImportRows(rows);

  if (!items.length) {
    throw new Error('Không tìm thấy sản phẩm hợp lệ trong file (cột A cần có Tên sản phẩm).');
  }
  return items;
}

const PASTE_HEADER_WORDS = ['ten san pham', 'so luong', 'don gia', 'qty', 'price', 'product'];

// Columns by how many cells a pasted row has (2–6 columns from Excel / Google Sheets).
const PASTE_LAYOUTS = {
  6: ['product_name', 'description', 'brand', 'quantity', 'unit', 'unit_price'],
  5: ['product_name', 'brand', 'quantity', 'unit', 'unit_price'],
  4: ['product_name', 'quantity', 'unit', 'unit_price'],
  3: ['product_name', 'quantity', 'unit_price'],
  2: ['product_name', 'unit_price'],
  1: ['product_name'],
};

function splitPastedLine(line) {
  if (line.includes('\t')) return line.split('\t');
  return [line];
}

function mapPastedCells(cells, width) {
  const layout = PASTE_LAYOUTS[width];
  const value = (field) => {
    const index = layout.indexOf(field);
    return index >= 0 ? cells[index] : undefined;
  };
  return {
    product_name: text(value('product_name')),
    description: text(value('description')),
    brand: text(value('brand')),
    quantity: toQuantity(value('quantity')),
    unit: text(value('unit')) || 'Cái',
    unit_price: toUnitPrice(value('unit_price')),
  };
}

function looksLikePastedHeader(cells, width) {
  const folded = cells.map(fold);
  if (folded.some((cell) => PASTE_HEADER_WORDS.some((word) => cell.includes(word)))) return true;
  const layout = PASTE_LAYOUTS[width] || [];
  const quantityIndex = layout.indexOf('quantity');
  const priceIndex = layout.indexOf('unit_price');
  if (quantityIndex < 0 || priceIndex < 0) return false;
  const notNumber = (cell) => Number.isNaN(parseFlexibleNumber(cell, Number.NaN));
  return notNumber(cells[quantityIndex]) && notNumber(cells[priceIndex]);
}

/**
 * Rows copied from Excel / Google Sheets (tab-separated, one product per line), mapped by the
 * number of columns of the widest line, so every line uses the same layout (a line whose last
 * cells are blank keeps its columns). A header line is skipped. Same item shape as
 * parseProductImportFile.
 */
export function parsePastedProducts(input) {
  const lines = String(input ?? '').replace(/\r\n?/g, '\n').split('\n')
    .filter((line) => line.trim());
  if (!lines.length) return [];
  const rows = lines.map((line) => {
    const cells = splitPastedLine(line).map((cell) => cell.trim());
    // Trailing empty cells (a copied selection that ends in blank columns) do not count.
    while (cells.length > 1 && !cells[cells.length - 1]) cells.pop();
    return cells;
  });
  const width = Math.min(6, Math.max(...rows.map((cells) => cells.length)));
  const start = looksLikePastedHeader(rows[0], width) ? 1 : 0;
  return rows.slice(start).map((cells) => mapPastedCells(cells, width)).filter((item) => item.product_name);
}
