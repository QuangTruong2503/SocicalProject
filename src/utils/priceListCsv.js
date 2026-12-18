// Bảng giá (bang-gia.csv) — parse, normalize and search helpers.
// Pure JS (no Node APIs): used by scripts/sync-price-list.mjs and the /bang-gia page.

export const PRICE_LIST_HEADERS = ['model', 'hang', 'ten_ngan', 'dvt', 'gia_le', 'gia_si', 'sl_si', 'vat', 'cap_nhat', 'ghi_chu'];

const SKU_PATTERN = /Mã hàng:\s*([A-Z0-9-]+)/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const INTEGER_PATTERN = /^\d+$/;

/**
 * RFC 4180 style parser: BOM, quoted fields, "" escapes, commas/newlines in quotes, CRLF or LF.
 * @param {string} text
 * @returns {string[][]}
 */
export function parseCsv(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];

    if (inQuotes) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }

  if (inQuotes) throw new Error('File CSV có dấu ngoặc kép chưa đóng.');
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((cells) => !(cells.length === 1 && cells[0].trim() === ''));
}

/** Lowercase, strip Vietnamese diacritics (đ → d) and collapse whitespace. */
export function stripVietnameseAccents(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Escape \, % and _ so user text is matched literally inside an ilike pattern. */
export function escapeIlikePattern(text) {
  return String(text ?? '').replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * Turn a user query into at most `maxTokens` accent-free, ilike-escaped tokens.
 * @returns {string[]}
 */
export function normalizeSearchTokens(query, maxTokens = 6) {
  const tokens = stripVietnameseAccents(query).split(' ').filter(Boolean);
  return [...new Set(tokens)].slice(0, maxTokens).map(escapeIlikePattern);
}

export function buildSearchText({ brand, model, name, sku }) {
  return stripVietnameseAccents([brand, model, name, sku].filter(Boolean).join(' '));
}

export function priceListItemKey({ brand, model, sku }) {
  return `${String(brand).toLowerCase()}|${String(sku || model).toLowerCase()}`;
}

function parseInteger(raw, field, line, errors) {
  const value = raw.trim();
  if (!value) return null;
  if (!INTEGER_PATTERN.test(value)) {
    errors.push({ line, message: `${field} không phải số: "${value}"` });
    return null;
  }
  return Number.parseInt(value, 10);
}

/**
 * Normalize one CSV record into the shape price_list_import_batch expects.
 * @param {Record<string, string>} record
 * @param {number} line 1-based line number in the file (header = 1)
 */
export function normalizePriceRow(record, line = 0) {
  const errors = [];
  const warnings = [];
  const get = (key) => String(record[key] ?? '').trim();

  const brand = get('hang');
  const model = get('model');
  const name = get('ten_ngan');
  const note = get('ghi_chu') || null;
  const sku = note?.match(SKU_PATTERN)?.[1] ?? null;

  if (!brand) errors.push({ line, message: 'Thiếu hãng (hang).' });
  if (!model) errors.push({ line, message: 'Thiếu model.' });
  if (!name) errors.push({ line, message: 'Thiếu tên (ten_ngan).' });

  const rawRetail = get('gia_le');
  let priceRetail = null;
  let priceLabel = null;
  if (INTEGER_PATTERN.test(rawRetail)) priceRetail = Number.parseInt(rawRetail, 10);
  else if (rawRetail) priceLabel = rawRetail;

  const priceWholesale = parseInteger(get('gia_si'), 'gia_si', line, errors);
  const wholesaleMinQty = parseInteger(get('sl_si'), 'sl_si', line, errors);

  const rawVat = get('vat');
  let vatIncluded = null;
  if (rawVat === 'da_gom') vatIncluded = true;
  else if (rawVat) warnings.push({ line, message: `Giá trị vat lạ: "${rawVat}" (lưu là null).` });

  const rawDate = get('cap_nhat');
  let priceDate = null;
  if (DATE_PATTERN.test(rawDate) && !Number.isNaN(Date.parse(`${rawDate}T00:00:00Z`))) priceDate = rawDate;
  else if (rawDate) errors.push({ line, message: `Ngày cập nhật sai định dạng YYYY-MM-DD: "${rawDate}"` });

  const unit = get('dvt').toLowerCase() || null;

  const row = {
    brand,
    model,
    sku,
    name,
    unit,
    price_retail: priceRetail,
    price_wholesale: priceWholesale,
    wholesale_min_qty: wholesaleMinQty,
    price_label: priceLabel,
    vat_included: vatIncluded,
    price_date: priceDate,
    note,
    search_text: buildSearchText({ brand, model, name, sku }),
  };

  return { row, errors, warnings };
}

/**
 * Parse and validate a whole bang-gia.csv.
 * @param {string} text
 * @returns {{ rows: object[], errors: {line:number,message:string}[], warnings: {line:number,message:string}[], duplicates: object[] }}
 */
export function parsePriceListCsv(text) {
  const table = parseCsv(text);
  if (table.length === 0) {
    return { rows: [], errors: [{ line: 0, message: 'File CSV rỗng.' }], warnings: [], duplicates: [] };
  }

  const header = table[0].map((cell) => cell.trim());
  const missing = PRICE_LIST_HEADERS.filter((name) => !header.includes(name));
  if (missing.length > 0) {
    return { rows: [], errors: [{ line: 1, message: `Thiếu cột: ${missing.join(', ')}` }], warnings: [], duplicates: [] };
  }

  const rows = [];
  const errors = [];
  const warnings = [];
  const seen = new Map();
  const duplicates = [];

  table.slice(1).forEach((cells, index) => {
    const line = index + 2;
    if (cells.length !== header.length) {
      errors.push({ line, message: `Số cột ${cells.length} khác header (${header.length}).` });
      return;
    }
    const record = Object.fromEntries(header.map((name, column) => [name, cells[column]]));
    const result = normalizePriceRow(record, line);
    errors.push(...result.errors);
    warnings.push(...result.warnings);
    if (result.errors.length > 0) return;

    const key = priceListItemKey(result.row);
    if (seen.has(key)) {
      duplicates.push({ key, line, firstLine: seen.get(key), brand: result.row.brand, model: result.row.model, sku: result.row.sku });
      return;
    }
    seen.set(key, line);
    rows.push(result.row);
  });

  return { rows, errors, warnings, duplicates };
}
