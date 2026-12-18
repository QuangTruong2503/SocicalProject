import { stripVietnameseAccents } from './priceListCsv.js';
import { itemVatRate, UNITS, vatModeKind } from './quotation.js';
import { KNM_UNITS, knmItemRate } from './knmQuotation.js';

const UNIT_ALIASES = {
  cai: 'cái',
  bo: 'bộ',
  may: 'máy',
  chiec: 'chiếc',
  hop: 'hộp',
  thung: 'thùng',
  cuon: 'cuộn',
  m: 'mét',
  met: 'mét',
  kg: 'kg',
  goi: 'gói',
  cap: 'cặp',
  chai: 'chai',
  can: 'can',
  binh: 'bình',
  doi: 'đôi',
  cay: 'cây',
  luoi: 'lưỡi',
};

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeCharNoTrim(char) {
  return char
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

/**
 * Format product name from a price-list row, appending `model` only if `name`
 * does not already contain the model token (case/accent-insensitive).
 * @param {{ name?: string, model?: string }} item
 * @returns {string}
 */
export function formatPriceListProductName(item) {
  const name = String(item?.name ?? '').trim();
  const model = String(item?.model ?? '').trim();
  if (!name) return model;
  if (!model) return name;

  const normName = stripVietnameseAccents(name);
  const normModel = stripVietnameseAccents(model);
  if (!normModel) return name;

  const prefix = /^[a-z0-9]/.test(normModel) ? '(?:^|[^a-z0-9])' : '';
  const suffix = /[a-z0-9]$/.test(normModel) ? '(?:$|[^a-z0-9])' : '';
  const pattern = new RegExp(`${prefix}${escapeRegExp(normModel)}${suffix}`);
  if (pattern.test(normName)) return name;

  return `${name} ${model}`;
}

/**
 * Rank price-list items by relevance to the search query:
 * exact model/SKU > model/SKU prefix > model/SKU substring > name match > preferred brand > priced.
 * @param {object[]} items
 * @param {string} query
 * @param {{ preferredBrand?: string, maxItems?: number }} [options]
 * @returns {object[]}
 */
export function rankPriceSuggestions(items, query, { preferredBrand = '', maxItems = 8 } = {}) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];

  const normQuery = stripVietnameseAccents(query);
  const tokens = normQuery.split(' ').filter(Boolean);
  const prefBrand = stripVietnameseAccents(preferredBrand);

  const scored = list.map((item) => {
    const normModel = stripVietnameseAccents(item?.model);
    const normSku = stripVietnameseAccents(item?.sku);
    const normName = stripVietnameseAccents(item?.name);
    const normBrand = stripVietnameseAccents(item?.brand);
    const codeText = `${normModel} ${normSku}`.trim();

    let score = 0;
    if (normQuery) {
      if (normModel === normQuery || (normSku && normSku === normQuery)) score += 100;
      else if (normModel.startsWith(normQuery) || (normSku && normSku.startsWith(normQuery))) score += 60;
      else if (normModel.includes(normQuery) || (normSku && normSku.includes(normQuery))) score += 40;
      else if (tokens.length > 0 && tokens.every((token) => codeText.includes(token))) score += 20;

      if (normName.startsWith(normQuery)) score += 25;
      else if (normName.includes(normQuery)) score += 15;
    }

    if (prefBrand && normBrand === prefBrand) score += 15;
    if (item?.price_retail != null) score += 5;

    return { item, score };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const brandCmp = String(a.item?.brand ?? '').localeCompare(String(b.item?.brand ?? ''), 'vi');
    if (brandCmp !== 0) return brandCmp;
    const modelCmp = String(a.item?.model ?? '').localeCompare(String(b.item?.model ?? ''), 'vi');
    if (modelCmp !== 0) return modelCmp;
    return Number(a.item?.id ?? 0) - Number(b.item?.id ?? 0);
  });

  const sliced = maxItems > 0 ? scored.slice(0, maxItems) : scored;
  return sliced.map((entry) => entry.item);
}

/**
 * Split `text` into segments highlighting accent-insensitive token matches
 * while preserving original Vietnamese casing and diacritics.
 * @param {string} text
 * @param {string} query
 * @returns {{ text: string, matched: boolean }[]}
 */
export function highlightMatchSegments(text, query) {
  const source = String(text ?? '');
  if (!source) return [{ text: '', matched: false }];

  const tokens = [...new Set(stripVietnameseAccents(query).split(' ').filter(Boolean))];
  if (tokens.length === 0) return [{ text: source, matched: false }];

  let normText = '';
  const mapStart = [];
  const mapEnd = [];

  for (let i = 0; i < source.length;) {
    const codePoint = source.codePointAt(i);
    const charLen = codePoint > 0xffff ? 2 : 1;
    const char = source.slice(i, i + charLen);
    const norm = normalizeCharNoTrim(char);
    for (let j = 0; j < norm.length; j += 1) {
      normText += norm[j];
      mapStart.push(i);
      mapEnd.push(i + charLen);
    }
    i += charLen;
  }

  if (!normText) return [{ text: source, matched: false }];

  const ranges = [];
  for (const token of tokens) {
    let from = 0;
    while (from <= normText.length - token.length) {
      const idx = normText.indexOf(token, from);
      if (idx === -1) break;
      const start = mapStart[idx];
      let end = mapEnd[idx + token.length - 1];
      // Keep trailing combining marks attached to the matched base character.
      while (end < source.length && /[\u0300-\u036f]/.test(source[end])) {
        end += 1;
      }
      ranges.push([start, end]);
      from = idx + token.length;
    }
  }

  if (ranges.length === 0) return [{ text: source, matched: false }];

  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const [start, end] of ranges) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }

  const segments = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) segments.push({ text: source.slice(cursor, start), matched: false });
    segments.push({ text: source.slice(start, end), matched: true });
    cursor = end;
  }
  if (cursor < source.length) segments.push({ text: source.slice(cursor), matched: false });

  return segments;
}

function formatCustomUnitLabel(rawUnit) {
  const trimmed = String(rawUnit ?? '').trim();
  if (!trimmed) return '';
  // Preserve uppercase abbreviations like PCS, SET.
  if (/^[A-Z0-9/+.-]+$/.test(trimmed)) return trimmed;
  return trimmed.charAt(0).toLocaleUpperCase('vi') + trimmed.slice(1);
}

/**
 * Map a CSV/price-list unit string into the quotation's unit option list.
 * @param {string | null | undefined} rawUnit
 * @param {string[]} allowedUnits
 * @param {{ fallbackOther?: boolean, currentUnit?: string, currentCustomUnit?: string }} [options]
 * @returns {{ unit: string, customUnit: string }}
 */
export function resolvePriceListUnit(
  rawUnit,
  allowedUnits,
  { fallbackOther = false, currentUnit = 'Cái', currentCustomUnit = '' } = {},
) {
  const trimmed = String(rawUnit ?? '').trim();
  if (!trimmed) {
    return { unit: currentUnit || 'Cái', customUnit: currentCustomUnit || '' };
  }

  const normRaw = stripVietnameseAccents(trimmed);
  const aliased = UNIT_ALIASES[normRaw] ? stripVietnameseAccents(UNIT_ALIASES[normRaw]) : normRaw;

  const match = (allowedUnits || []).find((candidate) => {
    const normCandidate = stripVietnameseAccents(candidate);
    return normCandidate === aliased || normCandidate === normRaw;
  });

  if (match) return { unit: match, customUnit: '' };

  const formatted = formatCustomUnitLabel(trimmed);
  if (fallbackOther) return { unit: 'Khác', customUnit: formatted };
  return { unit: formatted, customUnit: '' };
}

/**
 * For KNM's multiline textarea: return line 1 text when the caret is on line 1,
 * or `null` when the caret has moved to line 2+ so description typing is never interrupted.
 * @param {string} value
 * @param {number | null | undefined} caretPosition
 * @returns {string | null}
 */
export function extractFirstLineQuery(value, caretPosition) {
  const text = String(value ?? '');
  if (typeof caretPosition === 'number' && caretPosition >= 0 && text.slice(0, caretPosition).includes('\n')) {
    return null;
  }
  return text.split('\n')[0];
}

function pickRawPrice(priceItem, priceTier) {
  if (priceTier === 'wholesale' && priceItem?.price_wholesale != null) {
    return Number(priceItem.price_wholesale);
  }
  if (priceItem?.price_retail != null) {
    return Number(priceItem.price_retail);
  }
  return null;
}

/**
 * Apply a selected price-list item onto a Minh Triet quotation row.
 */
export function applyPriceItemToMinhTrietRow(
  currentRow,
  priceItem,
  { vatMode = 'included', priceTier = 'retail' } = {},
) {
  const row = currentRow || {};
  const rawPrice = pickRawPrice(priceItem, priceTier);
  const kind = vatModeKind({ vat_mode: vatMode });
  const rate = kind === 'common'
    ? (Number(vatMode) || 0)
    : kind === 'per_item'
      ? itemVatRate(row)
      : 0;

  let unitPrice = row.unit_price ?? 0;
  let vatSplitApplied = null;
  let isContactPrice = false;

  if (rawPrice == null) {
    isContactPrice = true;
  } else if (kind !== 'included' && priceItem?.vat_included === true && rate > 0) {
    unitPrice = Math.round(rawPrice / (1 + rate / 100));
    vatSplitApplied = { rawPrice, rate, netPrice: unitPrice };
  } else {
    unitPrice = rawPrice;
  }

  const resolvedUnit = resolvePriceListUnit(priceItem?.unit, UNITS, {
    fallbackOther: false,
    currentUnit: row.unit || 'Cái',
  });

  return {
    item: {
      ...row,
      product_name: formatPriceListProductName(priceItem),
      product_code: priceItem?.sku || priceItem?.model || row.product_code || '',
      brand: priceItem?.brand || row.brand || '',
      unit: resolvedUnit.unit,
      unit_price: unitPrice,
    },
    meta: {
      priceTier,
      rawPrice,
      vatSplitApplied,
      isContactPrice,
    },
  };
}

/**
 * Apply a selected price-list item onto a KNM quotation row.
 * Replaces line 1 of `description` while preserving lines 2+ intact.
 */
export function applyPriceItemToKnmRow(
  currentRow,
  priceItem,
  { quotation, priceTier = 'retail' } = {},
) {
  const row = currentRow || {};
  const rawPrice = pickRawPrice(priceItem, priceTier);
  const vatMode = quotation?.vatMode || 'included';
  const vatSplit = vatMode !== 'included';
  const autoSplit = vatSplit && Boolean(quotation?.autoSplitVat);
  const rate = knmItemRate(row, quotation);

  const existingLines = String(row.description ?? '').split('\n');
  const restLines = existingLines.slice(1);
  const nextDescription = [formatPriceListProductName(priceItem), ...restLines].join('\n');

  let unitPrice = row.unitPrice ?? 0;
  let grossUnitPrice = row.grossUnitPrice ?? null;
  let vatSplitApplied = null;
  let isContactPrice = false;

  if (rawPrice == null) {
    isContactPrice = true;
  } else if (!vatSplit) {
    unitPrice = rawPrice;
    grossUnitPrice = null;
  } else if (autoSplit) {
    grossUnitPrice = rawPrice;
    unitPrice = rate > 0 ? Math.round(rawPrice / (1 + rate / 100)) : rawPrice;
  } else if (priceItem?.vat_included === true && rate > 0) {
    unitPrice = Math.round(rawPrice / (1 + rate / 100));
    grossUnitPrice = null;
    vatSplitApplied = { rawPrice, rate, netPrice: unitPrice };
  } else {
    unitPrice = rawPrice;
    grossUnitPrice = null;
  }

  const resolvedUnit = resolvePriceListUnit(priceItem?.unit, KNM_UNITS, {
    fallbackOther: true,
    currentUnit: row.unit || 'Cái',
    currentCustomUnit: row.customUnit || '',
  });

  return {
    item: {
      ...row,
      description: nextDescription,
      brand: priceItem?.brand || row.brand || '',
      unit: resolvedUnit.unit,
      customUnit: resolvedUnit.customUnit,
      unitPrice,
      grossUnitPrice,
    },
    meta: {
      priceTier,
      rawPrice,
      vatSplitApplied,
      isContactPrice,
    },
  };
}
