import dayjs from 'dayjs';
import { numberToVietnamese } from './numberToVietnamese.js';
import { formatCurrency } from './numberFormat.js';
import { getQuotationCompany, quotationCompany } from '../data/quotationCompany.js';

export const QUOTATION_STATUSES = {
  draft: 'Bản nháp',
  created: 'Đã tạo',
  sent: 'Đã gửi khách',
  confirmed: 'Khách đã xác nhận',
  cancelled: 'Đã hủy',
};

export const UNITS = ['Cái', 'Bộ', 'Máy', 'Chiếc', 'Hộp', 'Thùng', 'Cuộn', 'Mét', 'Kg', 'Gói', 'Cặp', 'Chai', 'Can', 'Bộ sản phẩm', 'Dịch vụ'];
export const TERM_LABELS = {
  note: 'Giá bán', deliveryPlace: 'Địa điểm giao hàng', deliveryTime: 'Thời gian giao hàng',
  payment: 'Phương thức thanh toán', quality: 'Chất lượng hàng hóa', validity: 'Hiệu lực báo giá',
};

export const VAT_RATES = ['10', '8', '5'];
export const VAT_INCLUDED_NOTE = 'Giá đã bao gồm thuế VAT.';
export const VAT_EXCLUDED_NOTE = 'Giá chưa bao gồm thuế VAT.';

export const DEFAULT_TERMS = {
  note: VAT_INCLUDED_NOTE,
  deliveryPlace: 'Chưa gồm phí vận chuyển nếu có.',
  deliveryTime: 'Giao hàng trong vòng 5–7 ngày kể từ ngày nhận đơn đặt hàng.',
  payment: 'Chuyển khoản. Thanh toán 100% ngay sau khi nhận được thông báo giao hàng.',
  quality: 'Hàng mới 100%.',
  validity: 'Trong vòng 10 ngày kể từ ngày báo giá.',
};

const newItemKey = () => globalThis.crypto?.randomUUID?.() || `item-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export const newItem = () => ({
  key: newItemKey(),
  product_id: '', product_code: '', product_name: '', description: '',
  brand: '', quantity: 1, unit: 'Cái', unit_price: 0, vat_rate: DEFAULT_ITEM_VAT_RATE,
});

/** A copy of a product row that is saved as a new line (new key, no database id). */
export function duplicateItem(item) {
  const copy = { ...item, key: newItemKey() };
  delete copy.id;
  return copy;
}

/**
 * Number typed or pasted in Vietnamese or US style: "2.500.000", "2,500,000",
 * "2.500.000,5", "1,5", "1.5", "2.500.000 đ". Returns `fallback` when it is not a number.
 */
export function parseFlexibleNumber(value, fallback = 0) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  if (value === null || value === undefined) return fallback;
  let text = String(value).toLowerCase().replace(/vnđ|vnd|đ|₫/g, '').replace(/\s+/g, '');
  let negative = false;
  if (text.startsWith('-')) {
    negative = true;
    text = text.slice(1);
  }
  if (!/^[\d.,]*\d[\d.,]*$/.test(text)) return fallback;

  const lastDot = text.lastIndexOf('.');
  const lastComma = text.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    // The separator that comes last is the decimal one; the other groups thousands.
    const [thousands, decimal] = lastDot > lastComma ? [',', '.'] : ['.', ','];
    text = text.split(thousands).join('').replace(decimal, '.');
  } else if (lastDot >= 0) {
    if (/^\d{1,3}(\.\d{3})+$/.test(text)) text = text.replace(/\./g, '');
  } else if (lastComma >= 0) {
    text = /^\d{1,3}(,\d{3})+$/.test(text) ? text.replace(/,/g, '') : text.replace(',', '.');
  }

  const number = Number(text);
  if (!Number.isFinite(number)) return fallback;
  return negative ? -number : number;
}

export function emptyQuotation(profile = {}, user = {}, companyCode = 'minh_triet') {
  const safeProfile = profile || {};
  const safeUser = user || {};
  const company = getQuotationCompany(companyCode);
  return {
    id: '', company_code: company.code, quotation_no: '', quotation_date: dayjs().format('YYYY-MM-DD'),
    customer_id: '', customer_name: '', contact_name: '', phone: '', email: '',
    address: '', tax_code: '', note: '', discount_type: 'amount', discount_value: 0,
    shipping_fee: 0, vat_mode: 'included', status: 'draft', items: [newItem()],
    terms: { ...company.defaultTerms },
    prepared_by_name: safeProfile.full_name || safeProfile.username || safeUser.email || '',
    prepared_by_phone: safeProfile.phone || '',
    prepared_by_email: safeProfile.email || safeUser.email || '',
  };
}

export function normalizeLocalQuotation(value, profile = {}, user = {}, companyCode = 'minh_triet') {
  const company = getQuotationCompany(value?.company_code || companyCode);
  const base = emptyQuotation(profile, user, company.code);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return base;
  const sourceItems = Array.isArray(value.items) && value.items.length ? value.items : base.items;
  return {
    ...base,
    ...value,
    company_code: company.code,
    terms: { ...company.defaultTerms, ...(value.terms && typeof value.terms === 'object' ? value.terms : {}) },
    items: sourceItems.map((item) => ({
      ...newItem(),
      ...(item && typeof item === 'object' ? item : {}),
    })),
  };
}

// vat_mode:
//   'included'         = Gồm VAT: đơn giá đã bao gồm VAT.
//   '5' | '8' | '10'   = Chia VAT: đơn giá chưa VAT, một thuế suất chung cho cả báo giá.
//   'per_item'         = Chia VAT từng sản phẩm: mỗi dòng có vat_rate riêng.
export const VAT_MODES = { included: 'Gồm VAT', common: 'Chia VAT', per_item: 'Chia VAT từng sản phẩm' };
export const DEFAULT_ITEM_VAT_RATE = 8;

export function vatModeKind(data) {
  if (data?.vat_mode === 'per_item') return 'per_item';
  return VAT_RATES.includes(String(data?.vat_mode)) ? 'common' : 'included';
}

export function itemVatRate(item) {
  const rate = Number(item?.vat_rate);
  return VAT_RATES.includes(String(rate)) ? rate : DEFAULT_ITEM_VAT_RATE;
}

export function calculateQuotation(data) {
  const kind = vatModeKind(data);
  const lines = (data.items || []).map((item) => ({
    amount: Math.max(0, Number(item.quantity) || 0) * Math.max(0, Number(item.unit_price) || 0),
    rate: itemVatRate(item),
  }));
  const subtotal = lines.reduce((sum, line) => sum + line.amount, 0);
  const rawDiscount = data.discount_type === 'percent'
    ? subtotal * Math.min(100, Math.max(0, Number(data.discount_value) || 0)) / 100
    : Math.max(0, Number(data.discount_value) || 0);
  const discount = Math.min(subtotal, rawDiscount);
  const shipping = Math.max(0, Number(data.shipping_fee) || 0);
  const preVat = Math.round(Math.max(0, subtotal - discount + shipping));

  // Mỗi phần tử: { rate, base, amount } — một dòng "VAT x%" trong phần tổng tiền, thuế suất giảm dần.
  let vatLines = [];
  if (kind === 'common') {
    const rate = Number(data.vat_mode);
    vatLines = [{ rate, base: preVat, amount: Math.round(preVat * rate / 100) }];
  } else if (kind === 'per_item') {
    // Chiết khấu phân bổ theo tỷ lệ tiền hàng; phí vận chuyển không có thuế suất riêng nên không tính VAT.
    const keepRatio = subtotal > 0 ? (subtotal - discount) / subtotal : 0;
    const bases = new Map();
    // Rows without an amount (e.g. the blank row) do not add an empty "VAT x%: 0" line.
    lines.filter((line) => line.amount > 0)
      .forEach((line) => bases.set(line.rate, (bases.get(line.rate) || 0) + line.amount * keepRatio));
    vatLines = [...bases.entries()].sort((a, b) => b[0] - a[0])
      .map(([rate, base]) => ({ rate, base: Math.round(base), amount: Math.round(base * rate / 100) }));
  }
  const vat = vatLines.reduce((sum, line) => sum + line.amount, 0);
  const total = preVat + vat;
  return {
    subtotal: Math.round(subtotal), discount: Math.round(discount), shipping: Math.round(shipping),
    vatMode: kind, vatExcluded: kind !== 'included', vatLines, preVat, vat, total, words: numberToVietnamese(total),
  };
}

const formatPercent = (value) => String(Number(value) || 0).replace('.', ',');

/**
 * The rows printed under the product table, shared by the print/preview sheet, PDF and Excel
 * so that the product lines always add up to the total shown.
 * preTotalRows: [{ key: 'subtotal' | 'discount' | 'shipping' | 'pre_vat' | 'vat_<rate>', label, value }]
 * (the discount value is negative).
 */
export function buildSummaryRows(quotation, summary) {
  const preTotalRows = [];
  if (summary.discount > 0 || summary.shipping > 0) {
    preTotalRows.push({ key: 'subtotal', label: 'TẠM TÍNH', value: summary.subtotal });
    if (summary.discount > 0) {
      preTotalRows.push({
        key: 'discount',
        label: quotation?.discount_type === 'percent' ? `CHIẾT KHẤU (${formatPercent(quotation.discount_value)}%)` : 'CHIẾT KHẤU',
        value: -summary.discount,
      });
    }
    if (summary.shipping > 0) preTotalRows.push({ key: 'shipping', label: 'PHÍ VẬN CHUYỂN', value: summary.shipping });
  }
  if (summary.vatExcluded) {
    preTotalRows.push({ key: 'pre_vat', label: 'TỔNG TIỀN', value: summary.preVat });
    summary.vatLines.forEach((line) => preTotalRows.push({ key: `vat_${line.rate}`, label: `VAT ${line.rate}%`, value: line.amount }));
  }
  return {
    preTotalRows,
    totalRow: { label: summary.vatExcluded ? 'TỔNG TIỀN ĐÃ GỒM VAT' : 'TỔNG CỘNG ĐÃ GỒM VAT', value: summary.total },
    wordsText: `Bằng chữ: ${summary.words}`,
  };
}

/** VAT rate (in %) that the unit price of `item` excludes under `vatMode` (0 = price includes VAT). */
function excludedVatRate(vatMode, item) {
  const kind = vatModeKind({ vat_mode: vatMode });
  if (kind === 'common') return Number(vatMode);
  if (kind === 'per_item') return itemVatRate(item);
  return 0;
}

/**
 * Re-price the rows after the VAT mode changed from `fromVatMode` to `toVatMode`
 * (raw vat_mode values: 'included' | '5' | '8' | '10' | 'per_item'). The gross price
 * (VAT included) is kept in `source_gross_price`, so going 8% → 10% → included comes back
 * to the exact original price instead of drifting through repeated rounding. The stored
 * gross is only trusted while it still yields the current price under the old mode: after
 * "Giữ nguyên" (mode changed, prices kept) or a per-item rate edit it is stale and ignored.
 * @returns {{ items: Array<Object>, changedCount: number }}
 */
export function convertItemsForVatMode(items, fromVatMode, toVatMode) {
  let changedCount = 0;
  const nextItems = (items || []).map((item) => {
    const unitPrice = Number(item.unit_price) || 0;
    if (unitPrice <= 0) return item;
    const oldRate = excludedVatRate(fromVatMode, item);
    const newRate = excludedVatRate(toVatMode, item);
    if (oldRate === newRate) return item;
    const sourceGross = Number(item.source_gross_price) || 0;
    const sourceMatches = sourceGross > 0 && Math.round(sourceGross / (1 + oldRate / 100)) === Math.round(unitPrice);
    const gross = sourceMatches ? sourceGross : Math.round(unitPrice * (1 + oldRate / 100));
    const nextPrice = newRate === 0 ? Math.round(gross) : Math.round(gross / (1 + newRate / 100));
    changedCount += 1;
    return { ...item, unit_price: nextPrice, source_gross_price: Math.round(gross) };
  });
  return { items: nextItems, changedCount };
}

const formatQuantity = (value) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 }).format(Number(value) || 0);
const hasProductContent = (item) => Boolean(String(item?.product_name || '').trim() || String(item?.description || '').trim());

/**
 * Plain-text summary to paste into Zalo/chat. Never includes the internal `note`.
 */
export function formatQuotationZaloText(quotation, summary, companyCode = quotation?.company_code || 'minh_triet') {
  const company = getQuotationCompany(companyCode);
  const money = (value) => `${formatCurrency(value)} đ`;
  const date = dayjs(quotation.quotation_date);
  const lines = [
    `BÁO GIÁ — ${company.name}`,
    `Số BG: ${quotation.quotation_no || 'Bản nháp (chưa cấp số)'} | Ngày: ${date.isValid() ? date.format('DD/MM/YYYY') : '—'}`,
    `Khách hàng: ${String(quotation.customer_name || '').trim() || '—'}`,
    '',
  ];

  // Blank rows are skipped, unless they carry an amount (the totals below include them).
  const lineAmount = (item) => (Number(item.quantity) || 0) * (Number(item.unit_price) || 0);
  (quotation.items || []).filter((item) => hasProductContent(item) || lineAmount(item) > 0).forEach((item, index) => {
    const name = String(item.product_name || item.description || '').trim() || '(Chưa đặt tên)';
    const brand = String(item.brand || '').trim();
    const quantity = Number(item.quantity) || 0;
    const unitPrice = Number(item.unit_price) || 0;
    const unit = String(item.unit || '').trim();
    const vat = summary.vatMode === 'per_item' ? ` | VAT ${itemVatRate(item)}%` : '';
    lines.push(`${index + 1}. ${name}${brand ? ` (${brand})` : ''} — ${formatQuantity(quantity)}${unit ? ` ${unit}` : ''} × ${formatCurrency(unitPrice)} = ${money(quantity * unitPrice)}${vat}`);
  });

  lines.push('');
  if (summary.discount > 0 || summary.shipping > 0) lines.push(`Tạm tính: ${money(summary.subtotal)}`);
  if (summary.discount > 0) {
    const percent = quotation.discount_type === 'percent' ? ` (${formatPercent(quotation.discount_value)}%)` : '';
    lines.push(`Chiết khấu${percent}: -${money(summary.discount)}`);
  }
  if (summary.shipping > 0) lines.push(`Phí vận chuyển: ${money(summary.shipping)}`);
  if (summary.vatExcluded) {
    lines.push(`Tổng tiền chưa VAT: ${money(summary.preVat)}`);
    summary.vatLines.forEach((line) => lines.push(`VAT ${line.rate}%: ${money(line.amount)}`));
  } else {
    lines.push('VAT: Đã bao gồm');
  }
  lines.push(`TỔNG CỘNG: ${money(summary.total)}`);
  lines.push(`Bằng chữ: ${summary.words}`);
  const validity = String(quotation.terms?.validity || '').trim();
  if (validity) lines.push(`Hiệu lực: ${validity}`);
  const preparedBy = [quotation.prepared_by_name, quotation.prepared_by_phone].map((value) => String(value || '').trim()).filter(Boolean);
  if (preparedBy.length) lines.push(`Người báo giá: ${preparedBy.join(' · ')}`);
  if (company.bank) lines.push(`STK: ${company.bank.accountNo} · ${company.bank.bankName} · ${company.bank.accountName}`);
  return lines.join('\n');
}

export function validateQuotation(data, draft = false) {
  const errors = {};
  if (!data.customer_name?.trim()) errors.customer_name = 'Tên khách hàng là bắt buộc.';
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) errors.email = 'Email không đúng định dạng.';
  if (data.phone && !/^[+()0-9.\s-]{7,20}$/.test(data.phone)) errors.phone = 'Số điện thoại không đúng định dạng.';
  if (!data.quotation_date) errors.quotation_date = 'Chọn ngày báo giá.';
  if (!draft && !(data.items || []).length) errors.items = 'Cần ít nhất một sản phẩm.';
  (data.items || []).forEach((item, index) => {
    if (!draft && !item.product_name?.trim()) errors[`item_${index}_product_name`] = 'Bắt buộc.';
    if (Number(item.quantity) <= 0) errors[`item_${index}_quantity`] = 'Phải > 0.';
    if (Number(item.unit_price) < 0) errors[`item_${index}_unit_price`] = 'Không được âm.';
  });
  return errors;
}

export function quotationPayload(data, status, companyCode = data?.company_code || 'minh_triet') {
  const company = getQuotationCompany(companyCode);
  return {
    ...data, status, company_code: company.code, company_name: company.name,
    items: (data.items || []).filter((item) => item.product_name?.trim() || item.description?.trim()).map((item, index) => ({
      product_id: item.product_id || '', product_code: item.product_code || '',
      product_name: (item.product_name || item.description || '').trim(),
      description: (item.description || '').trim(), brand: item.brand || '', quantity: Number(item.quantity),
      unit: item.unit || 'Cái', unit_price: Number(item.unit_price), vat_rate: itemVatRate(item), position: index + 1,
    })),
  };
}

/**
 * The user-editable part of a quotation, normalized so two forms holding the
 * same content compare equal. Used to detect unsaved changes.
 */
export function editableSnapshot(data) {
  const text = (value) => (value ?? '').toString();
  const number = (value) => Number(value) || 0;

  return JSON.stringify({
    quotation_date: text(data.quotation_date),
    customer_id: text(data.customer_id),
    customer_name: text(data.customer_name),
    contact_name: text(data.contact_name),
    phone: text(data.phone),
    email: text(data.email),
    address: text(data.address),
    tax_code: text(data.tax_code),
    note: text(data.note),
    discount_type: text(data.discount_type || 'amount'),
    discount_value: number(data.discount_value),
    shipping_fee: number(data.shipping_fee),
    vat_mode: text(data.vat_mode),
    // status is saved on its own (set_quotation_status) for saved quotations.
    terms: Object.keys(TERM_LABELS).map((key) => text(data.terms?.[key])),
    prepared_by_name: text(data.prepared_by_name),
    prepared_by_phone: text(data.prepared_by_phone),
    prepared_by_email: text(data.prepared_by_email),
    items: (data.items || [])
      .filter((item) => text(item.product_name).trim() || text(item.description).trim())
      .map((item) => [text(item.product_name), text(item.description), text(item.brand), number(item.quantity), text(item.unit), number(item.unit_price), itemVatRate(item)]),
  });
}

/** A new, unsaved quotation with the same customer and products (number assigned on save). */
export function copyQuotationForNew(source, profile, user, companyCode = source?.company_code || 'minh_triet') {
  const company = getQuotationCompany(companyCode);
  const base = emptyQuotation(profile, user, company.code);
  return {
    ...base,
    company_code: company.code,
    customer_id: source.customer_id || '',
    customer_name: source.customer_name || '',
    contact_name: source.contact_name || '',
    phone: source.phone || '',
    email: source.email || '',
    address: source.address || '',
    tax_code: source.tax_code || '',
    note: source.note || '',
    discount_type: source.discount_type || 'amount',
    discount_value: source.discount_value || 0,
    shipping_fee: source.shipping_fee || 0,
    vat_mode: source.vat_mode || 'included',
    terms: { ...company.defaultTerms, ...(source.terms || {}) },
    items: (source.items?.length ? source.items : base.items).map((item) => ({
      ...newItem(),
      product_name: item.product_name || '',
      description: item.description || '',
      brand: item.brand || '',
      quantity: item.quantity ?? 1,
      unit: item.unit || 'Cái',
      unit_price: item.unit_price ?? 0,
      vat_rate: itemVatRate(item),
    })),
  };
}

export const QUOTATION_LIST_PATH = quotationCompany.basePath;

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The list URL (with its filter query) to return to from the editor; anything else falls back. */
export function quotationListReturnPath(value, fallback = QUOTATION_LIST_PATH, basePath = QUOTATION_LIST_PATH) {
  const pattern = new RegExp(`^${escapeRegExp(basePath)}(?:\\?[^#]*)?$`);
  return typeof value === 'string' && pattern.test(value) ? value : fallback;
}

export function fileSlug(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '');
}
