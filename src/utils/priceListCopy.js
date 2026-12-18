// /bang-gia copy helpers: VAT-inclusive / VAT-exclusive price and row text.
// Kept separate from the quotation tools on purpose (they stay isolated).
import { formatNumber } from './formatters.js';

export const PRICE_VAT_RATES = [8, 10];
export const DEFAULT_PRICE_VAT_RATE = 8;
const VAT_RATE_STORAGE_KEY = 'priceList.vatRate.v1';

/** VAT-exclusive price, rounded to the nearest thousand đồng (integer math, no float drift). */
export function netPrice(gross, rate) {
  return Math.round(Number(gross) / (10 * (100 + Number(rate)))) * 1000;
}

export function formatPrice(value) {
  return `${formatNumber(value)} ₫`;
}

/** Price cell text: the VAT-inclusive price, or its label ("Liên hệ") when there is none. */
export function retailText(item) {
  return item.price_retail == null ? (item.price_label || 'Liên hệ') : formatPrice(item.price_retail);
}

export function canCopyPrice(item) {
  return item.price_retail != null;
}

/** A VAT-exclusive price only makes sense when the listed price is known to include VAT. */
export function canCopyNet(item) {
  return item.price_retail != null && item.vat_included === true;
}

function rowPrefix(item) {
  return `${item.model}${item.sku ? ` [${item.sku}]` : ''} – ${item.name}`;
}

/** Just the number, e.g. "976.000" (gross) or "904.000" (net). Null when not available. */
export function priceCopyText(item, { net = false, rate = DEFAULT_PRICE_VAT_RATE } = {}) {
  if (net) return canCopyNet(item) ? formatNumber(netPrice(item.price_retail, rate)) : null;
  return canCopyPrice(item) ? formatNumber(item.price_retail) : null;
}

/** "model [sku] – name – price (VAT note)". Null when the net variant is not available. */
export function priceRowCopyText(item, { net = false, rate = DEFAULT_PRICE_VAT_RATE } = {}) {
  if (net) {
    if (!canCopyNet(item)) return null;
    return `${rowPrefix(item)} – ${formatPrice(netPrice(item.price_retail, rate))} (chưa VAT ${rate}%)`;
  }
  const note = item.price_retail != null && item.vat_included === true ? ' (đã gồm VAT)' : '';
  return `${rowPrefix(item)} – ${retailText(item)}${note}`;
}

function normalizeRate(value) {
  const rate = Number(value);
  return PRICE_VAT_RATES.includes(rate) ? rate : DEFAULT_PRICE_VAT_RATE;
}

export function loadPriceVatRate() {
  try {
    return normalizeRate(window.localStorage.getItem(VAT_RATE_STORAGE_KEY));
  } catch {
    return DEFAULT_PRICE_VAT_RATE;
  }
}

export function savePriceVatRate(rate) {
  const value = normalizeRate(rate);
  try {
    window.localStorage.setItem(VAT_RATE_STORAGE_KEY, String(value));
  } catch {
    // Private mode / storage disabled: the choice just lasts for this visit.
  }
  return value;
}

export async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}
