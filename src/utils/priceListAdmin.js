// Form logic and history labels for /admin/bang-gia (docs/price-list.md, "Quản trị").
import { buildSearchText, priceListItemKey } from './priceListCsv.js';
import { formatPrice } from './priceListCopy.js';

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_TEXT = { brand: 60, model: 120, sku: 60, name: 300, unit: 30, priceLabel: 60, note: 500 };

function today() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Form state for a new item. Prices are whole numbers (MoneyInput); other fields are strings. */
export function emptyPriceItem(brand = '') {
  return {
    brand, model: '', sku: '', name: '', unit: 'cái',
    priceRetail: 0, contactOnly: false, priceLabel: 'Liên hệ',
    hasWholesale: false, priceWholesale: 0, wholesaleMinQty: '',
    vatIncluded: true, priceDate: today(), note: '',
  };
}

/** Form state for an existing row from price_list_items. */
export function priceItemToForm(item) {
  return {
    brand: item.brand ?? '',
    model: item.model ?? '',
    sku: item.sku ?? '',
    name: item.name ?? '',
    unit: item.unit ?? '',
    priceRetail: item.price_retail ?? 0,
    contactOnly: item.price_retail == null,
    priceLabel: item.price_label ?? 'Liên hệ',
    hasWholesale: item.price_wholesale != null,
    priceWholesale: item.price_wholesale ?? 0,
    wholesaleMinQty: item.wholesale_min_qty == null ? '' : String(item.wholesale_min_qty),
    vatIncluded: item.vat_included !== false,
    priceDate: item.price_date ?? '',
    note: item.note ?? '',
  };
}

function isRealDate(value) {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const [, year, month, day] = match.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * Checks the form and builds the admin_price_list_save payload.
 * @returns {{ errors: Record<string, string>, item: object | null }}
 */
export function validatePriceItem(form) {
  const errors = {};
  const text = (field) => String(form[field] ?? '').trim().replace(/\s+/g, ' ');
  const brand = text('brand');
  const model = text('model');
  const sku = text('sku');
  const name = text('name');
  const unit = text('unit').toLowerCase();
  const priceLabel = text('priceLabel');
  const note = String(form.note ?? '').trim();
  const priceDate = text('priceDate');
  const minQtyText = text('wholesaleMinQty');

  if (!brand) errors.brand = 'Nhập hãng.';
  if (!model) errors.model = 'Nhập model.';
  if (!name) errors.name = 'Nhập tên sản phẩm.';
  for (const [field, value] of Object.entries({ brand, model, sku, name, unit, priceLabel, note })) {
    if (value.length > MAX_TEXT[field]) errors[field] = `Tối đa ${MAX_TEXT[field]} ký tự.`;
  }

  const retail = Number(form.priceRetail) || 0;
  if (!form.contactOnly && retail <= 0) errors.priceRetail = 'Nhập giá lẻ, hoặc chọn "Chưa có giá".';

  const wholesale = Number(form.priceWholesale) || 0;
  let minQty = null;
  if (form.hasWholesale) {
    if (wholesale <= 0) errors.priceWholesale = 'Nhập giá sỉ.';
    if (minQtyText) {
      minQty = Number(minQtyText);
      if (!Number.isInteger(minQty) || minQty <= 0) errors.wholesaleMinQty = 'Số lượng phải là số nguyên dương.';
    }
  }

  if (priceDate && !isRealDate(priceDate)) errors.priceDate = 'Ngày không hợp lệ.';

  if (Object.keys(errors).length) return { errors, item: null };

  return {
    errors,
    item: {
      brand,
      model,
      sku: sku || null,
      name,
      unit: unit || null,
      price_retail: form.contactOnly ? null : retail,
      price_label: form.contactOnly ? (priceLabel || 'Liên hệ') : null,
      price_wholesale: form.hasWholesale ? wholesale : null,
      wholesale_min_qty: form.hasWholesale ? minQty : null,
      vat_included: Boolean(form.vatIncluded),
      price_date: priceDate || null,
      note: note || null,
      search_text: buildSearchText({ brand, model, name, sku }),
    },
  };
}

/** True when an edit changes the row's key (hãng + mã hàng/model), which the CSV sync matches on. */
export function priceKeyChanged(original, form) {
  if (!original) return false;
  const next = { brand: String(form.brand ?? '').trim(), model: String(form.model ?? '').trim(), sku: String(form.sku ?? '').trim() };
  if (!next.brand || !next.model) return false;
  return priceListItemKey(original) !== priceListItemKey(next);
}

export const CHANGE_ACTION_LABELS = {
  create: 'Thêm mới',
  update: 'Sửa',
  deactivate: 'Ngưng bán',
  activate: 'Mở bán',
  release: 'Theo lại CSV',
  sync_update: 'CSV cập nhật',
  sync_deactivate: 'CSV ngưng bán',
};

const FIELD_LABELS = {
  brand: 'Hãng',
  model: 'Model',
  sku: 'Mã hàng',
  name: 'Tên',
  unit: 'ĐVT',
  price_retail: 'Giá lẻ',
  price_wholesale: 'Giá sỉ',
  wholesale_min_qty: 'SL lấy giá sỉ',
  price_label: 'Nhãn giá',
  vat_included: 'VAT',
  price_date: 'Ngày giá',
  note: 'Ghi chú',
  is_active: 'Trạng thái',
};

const FIELD_ORDER = Object.keys(FIELD_LABELS);

export function diffLabel(field) {
  return FIELD_LABELS[field] ?? field;
}

function formatValue(field, value) {
  if (value === null || value === undefined || value === '') return '—';
  switch (field) {
    case 'price_retail':
    case 'price_wholesale':
      return formatPrice(value);
    case 'vat_included':
      return value ? 'Đã gồm VAT' : 'Chưa gồm VAT';
    case 'is_active':
      return value ? 'Đang bán' : 'Ngưng bán';
    case 'price_date': {
      const match = DATE_PATTERN.exec(String(value));
      return match ? `${match[3]}/${match[2]}/${match[1]}` : String(value);
    }
    default:
      return String(value);
  }
}

/** "Giá lẻ: 976.000 ₫ → 1.020.000 ₫" */
export function formatChange(field, [before, after]) {
  return `${diffLabel(field)}: ${formatValue(field, before)} → ${formatValue(field, after)}`;
}

/** A history entry's changes as display lines, in form order. */
export function changeLines(changes) {
  return Object.entries(changes ?? {})
    .sort(([a], [b]) => (FIELD_ORDER.indexOf(a) + 1 || 99) - (FIELD_ORDER.indexOf(b) + 1 || 99))
    .map(([field, pair]) => formatChange(field, pair));
}
