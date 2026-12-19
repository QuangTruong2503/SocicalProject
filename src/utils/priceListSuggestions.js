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

// ─── Quick add ("+ Thêm … vào bảng giá") ────────────────────────────────────

// Short letter-only words that are never part of a model: no-accent Vietnamese, filler words and
// short brand names (longer letter-only words are never model parts anyway).
const MODEL_STOPWORDS = new Set([
  'may', 'cat', 'mai', 'bua', 'pin', 'sac', 'bo', 'cai', 'dong', 'luc', 'be', 'tong', 'co', 'cua', 'xich', 'go',
  'sat', 'thep', 'mui', 'luoi', 'da', 'dien', 'khi', 'nen', 'han', 'bom', 'nuoc', 'hut', 'bui', 'rua', 'xe', 'vit',
  'van', 'bat', 'oc', 'dau', 'kim', 'kep', 'kem', 'day', 'cuon', 'hop', 'loai', 'dung', 'cho', 'va', 'voi', 'theo',
  'tay', 'cam', 'ban', 'de', 'hang', 'cong', 'suat', 'toc', 'do', 'kho', 'tron', 'vuon', 'phun', 'son', 'lam', 'mat',
  'quat', 'den', 'ong', 'keo', 'mo', 'lo', 'xo', 'tu', 'dac', 'kich', 'nang', 'bai', 'ca', 'cu', 'che', 'chi', 'cuc',
  'dao', 'dia', 'gia', 'giay', 'goc', 'hai', 'hoa', 'khay', 'lap', 'le', 'ly', 'mau', 'met', 'moc', 'mot', 'nam',
  'nho', 'nut', 'phi', 'qua', 'ray', 'sao', 'so', 'sung', 'tam', 'tan', 'the', 'thu', 'to', 'tra', 'tru', 've', 'vo',
  'xay', 'xit', 'xop', 'tui', 'bao', 'bi', 'binh', 'cay', 'chai', 'can', 'cap', 'cot', 'doi', 'dinh', 'duc', 'gan',
  'khoa', 'lot', 'ma', 'moi', 'noi', 'pha', 'phu', 'ren', 'roi', 'soi', 'tem', 'thau', 'tia', 'tua', 'tuyp', 'uon',
  'vam', 'vat', 'xa', 'xuc', 'dua', 'chot', 'rut', 'set', 'kit', 'box', 'size', 'new', 'mini', 'for', 'and', 'with',
  'type', 'inox', 'combo', 'sata', 'dca', 'ken', 'aeg', 'max', 'jet', 'yato', 'king', 'tony', 'mt',
]);
// Units that turn the number before them into a spec ("600 W", "8 inch").
const UNIT_WORDS = new Set([
  'w', 'kw', 'hp', 'v', 'vac', 'vdc', 'a', 'ah', 'mah', 'mm', 'cm', 'm', 'km', 'kg', 'g', 'l', 'ml', 'lit', 'hz',
  'bar', 'psi', 'mpa', 'nm', 'rpm', 'inch', 'in', 'cc', 'kva', 'ton', 'pha',
]);
const MEASURE_UNIT = '(?:w|kw|hp|v|vac|vdc|a|ah|mah|mm|cm|m|km|kg|g|mg|l|ml|lit|lít|hz|khz|bar|psi|mpa|nm|rpm|inch|in|cc|kva|tấn|tan|ton|°c|độ|mét|met|pha|%)';
// "600W", "5.0Ah", "Ø10mm", "100×6.0×16MM", "100%".
const MEASURE_PATTERN = new RegExp(`^[øφ]?\\d+(?:[.,]\\d+)?(?:[x×*]\\d+(?:[.,]\\d+)?)*${MEASURE_UNIT}$`, 'iu');
// "2,5", "1/4", "13/16inch", "12x250x310", "185MMX30MM20T".
const NUMERIC_SPEC_PATTERNS = [
  /^\d+[.,]\d+$/,
  /^\d+(?:[.,]\d+)?\/\d+(?:inch|in|mm|cm|m)?$/i,
  /\d(?:mm|cm|m)?[x×*]\d/i,
];
// '10"', '3/4"', "6''" (inches).
const INCH_MARK = /^\d[\d.,/]*(?:["”″]|'')/;

function hasVietnameseMarks(token) {
  return /[đĐ]/.test(token) || /[\u0300-\u036f]/.test(token.normalize('NFD'));
}

function isModelLetters(token) {
  if (token.length > 4 || MODEL_STOPWORDS.has(token.toLowerCase())) return false;
  // "GSB" or "gsb", but not "Bosch" / "Pin".
  return token === token.toUpperCase() || token === token.toLowerCase();
}

/** 'code' | 'number' | 'letters' | 'unit' | 'spec' | 'word' | 'sep' */
function classifyModelToken(raw, brandWords) {
  if (INCH_MARK.test(raw)) return 'spec';
  const token = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}%]+$/gu, '');
  if (!token) return 'sep';
  if (hasVietnameseMarks(token)) return 'word';
  const lower = token.toLowerCase();
  if (brandWords.has(lower)) return 'word';
  if (/\d/.test(token)) {
    if (MEASURE_PATTERN.test(token) || NUMERIC_SPEC_PATTERNS.some((pattern) => pattern.test(token))) return 'spec';
    if (/^\d+$/.test(token)) return 'number';
    return /^[a-z0-9][a-z0-9._+-]*$/i.test(token) ? 'code' : 'sep';
  }
  if (!/^[a-z]+(?:-[a-z]+)*$/i.test(token)) return 'sep';
  if (UNIT_WORDS.has(lower)) return 'unit';
  return isModelLetters(token) ? 'letters' : 'word';
}

function cleanModelToken(raw) {
  return raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}%]+$/gu, '');
}

function splitModelTokens(text) {
  const tokens = [];
  // Brackets and list punctuation end a run: "GSB 13 RE (06012171K0)" is two candidates, not one.
  for (const raw of String(text).replace(/[()[\]{};|]|,(?!\d)/g, ' | ').split(/\s+/)) {
    if (!raw) continue;
    // "PIN(230MM/BL)" / "16/LB1200F": each side stands alone; fractions ("1/4", "13/16inch") stay whole.
    if (raw.includes('/') && !NUMERIC_SPEC_PATTERNS[1].test(cleanModelToken(raw)) && !INCH_MARK.test(raw)) {
      raw.split('/').forEach((part, index) => {
        if (index > 0) tokens.push('/');
        if (part) tokens.push(part);
      });
    } else {
      tokens.push(raw);
    }
  }
  return tokens;
}

/**
 * Best-effort model code from what the user typed, for the quick-add dialog's "Model *".
 * "GSB600" → "GSB600"; "Máy khoan động lực Bosch GSB 600" → "GSB 600"; "Khoan bê tông GBH 2-26 DRE"
 * → "GBH 2-26 DRE". Specs and units ("600W", "18V", "5.0Ah", "10mm", "1/4inch") and Vietnamese words are
 * skipped. Returns '' when no clear model stands out, so the user types it.
 * @param {string} text
 * @param {{ brand?: string }} [options] brand words are never part of the model
 * @returns {string}
 */
export function guessModelFromProductText(text, { brand = '' } = {}) {
  const source = String(text ?? '').split('\n')[0].trim();
  if (!source) return '';
  const brandWords = new Set(String(brand ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));

  const tokens = [];
  for (const raw of splitModelTokens(source)) {
    let kind = classifyModelToken(raw, brandWords);
    const previous = tokens.at(-1);
    if (kind === 'unit') {
      if (previous?.kind === 'number') {
        previous.kind = 'spec';
        kind = 'spec';
      } else {
        kind = isModelLetters(cleanModelToken(raw)) ? 'letters' : 'word';
      }
    }
    tokens.push({ text: cleanModelToken(raw), kind });
  }

  if (tokens.length === 1) {
    const [only] = tokens;
    return (only.kind === 'code' || only.kind === 'number') && only.text.length <= 60 ? only.text : '';
  }

  // Runs of model-like tokens, trimmed to at most one letters-only word on each side of the digits.
  const runs = [];
  let current = [];
  for (const token of [...tokens, { kind: 'sep' }]) {
    if (token.kind === 'code' || token.kind === 'number' || token.kind === 'letters') {
      current.push(token);
      continue;
    }
    if (current.length) runs.push(current);
    current = [];
  }

  let weak = '';
  for (const run of runs) {
    const digitIndexes = run.flatMap((token, index) => (token.kind === 'letters' ? [] : [index]));
    if (!digitIndexes.length) continue;
    const first = digitIndexes[0];
    const last = digitIndexes.at(-1);
    const start = first > 0 ? first - 1 : first;
    const end = last < run.length - 1 ? last + 1 : last;
    const part = run.slice(start, end + 1);
    const candidate = part.map((token) => token.text).join(' ');
    if (candidate.length > 120) continue;
    const strong = part.some((token) => token.kind === 'letters')
      || part.some((token) => token.kind === 'code' && /[a-z]/i.test(token.text));
    if (strong) return candidate;
    // A bare number is only a guess when it is long enough to be a catalogue code ("3711", "14-563-22").
    if (!weak && candidate.replace(/\D/g, '').length >= 4) weak = candidate;
  }
  return weak;
}

function localToday() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * Form prefill for PriceItemDialog when a user adds a code that is not in the price list yet.
 * @param {{ query?: string, brand?: string, unit?: string, grossPrice?: number | null }} [input]
 *   grossPrice is the VAT-inclusive unit price (the price list stores prices with VAT).
 */
export function buildQuickAddPrefill({ query = '', brand = '', unit = '', grossPrice = null } = {}) {
  const name = String(query ?? '').split('\n')[0].trim();
  const cleanBrand = String(brand ?? '').trim();
  const price = Number(grossPrice);
  return {
    brand: cleanBrand,
    model: guessModelFromProductText(name, { brand: cleanBrand }),
    name,
    unit: String(unit ?? '').trim().toLowerCase() || 'cái',
    priceRetail: price > 0 ? Math.round(price) : 0,
    vatIncluded: true,
    contactOnly: false,
    priceDate: localToday(),
  };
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
      // Runtime only (never saved): the VAT-inclusive list price, so a later VAT-mode
      // change can re-price this row exactly (convertItemsForVatMode).
      source_gross_price: priceItem?.vat_included === true && rawPrice != null ? rawPrice : null,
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
