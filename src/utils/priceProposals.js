import { stripVietnameseAccents } from './priceListCsv.js';

// Đề xuất giá từ nhóm bán hàng (docs/price-list.md mục 6). Pure functions: scripts/price-proposals.mjs
// builds observations and candidates with them; the admin tab only uses the labels and formatters.

export const DEFAULT_VAT_RATE = 8;
export const DEFAULT_WINDOW_DAYS = 30;
/** Sold above the list price by more than this share → "sold_above". */
export const ABOVE_TOLERANCE = 0.005;
/** Sold at least this share below the list price … */
export const GAP_THRESHOLD = 0.05;
/** … in at least this many different orders → "repeated_gap". */
export const GAP_MIN_ORDERS = 2;

export const PROPOSAL_REASON_LABELS = {
  sold_above: 'Bán cao hơn bảng giá',
  repeated_gap: 'Lệch giá lặp lại',
  no_price: 'Bảng giá chưa có giá',
  new_code: 'Mã chưa có trong bảng giá',
};

export const BASIS_SOURCE_LABELS = {
  explicit: 'Đơn ghi rõ',
  derived: 'Suy từ tổng tiền',
  inferred: 'Chưa chắc',
};

const NET_PATTERN = /(chua|truoc)\s*(thue\s*)?vat|pre[_\s-]?vat|excl/;
const GROSS_PATTERN = /(da|gom|bao gom)\s*(thue\s*)?vat|vat[_\s-]?included|incl/;
const SHIPPING_PATTERN = /van chuyen|\bvc\b|ship/;

const roundThousand = (value) => Math.max(1000, Math.round(value / 1000) * 1000);
const fold = (text) => stripVietnameseAccents(text);
const compact = (text) => fold(text).replace(/[^a-z0-9]/g, '');

export function median(values) {
  const list = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!list.length) return null;
  const middle = Math.floor(list.length / 2);
  return list.length % 2 ? list[middle] : Math.round((list[middle - 1] + list[middle]) / 2);
}

/**
 * Comparable form of a product code: accents and case dropped, only letters and digits kept.
 * Returns '' for codes that cannot identify an item (empty, "[số định danh ẩn]", "Ø22 × 50 mm"…).
 */
export function normalizeCode(raw) {
  const text = fold(raw);
  if (!/^[a-z0-9]/.test(text)) return '';
  const code = text.replace(/[^a-z0-9]/g, '');
  return code.length >= 2 ? code : '';
}

function vatRateOf(order, text) {
  const fromText = text.match(/vat\s*(\d{1,2})\s*%/);
  if (fromText) return Number(fromText[1]);
  const rate = Number(order?.vat_rate);
  return Number.isFinite(rate) && rate > 0 && rate <= 20 ? rate : DEFAULT_VAT_RATE;
}

function near(a, b) {
  return Math.abs(a - b) <= Math.max(1000, Math.abs(b) * 0.003);
}

/**
 * Whether an order's unit prices include VAT.
 * 1. `item_price_basis` written on the order → explicit.
 * 2. `total_amount` equals the line sum (± shipping) or the sum × (1 + VAT), or the note says so → derived.
 * 3. Otherwise "gồm VAT" (most orders are), flagged as inferred.
 * @returns {{ basis: 'net' | 'gross', source: 'explicit' | 'derived' | 'inferred', rate: number, includesShipping: boolean }}
 */
export function detectPriceBasis(order) {
  const written = fold(order?.item_price_basis);
  const note = fold(order?.note);
  const rate = vatRateOf(order, `${written} ${note}`);

  if (written) {
    const includesShipping = SHIPPING_PATTERN.test(written);
    if (NET_PATTERN.test(written)) return { basis: 'net', source: 'explicit', rate, includesShipping };
    if (GROSS_PATTERN.test(written)) return { basis: 'gross', source: 'explicit', rate, includesShipping };
  }

  const lines = (order?.items ?? []).filter((line) => Number(line?.unit_price) > 0 && Number(line?.qty) > 0);
  const sum = lines.reduce((total, line) => total + Number(line.unit_price) * Number(line.qty), 0);
  const total = Number(order?.total_amount);
  const ship = Number(order?.shipping_fee) || 0;
  if (sum > 0 && total > 0) {
    const factor = 1 + rate / 100;
    const gross = near(total, sum) || near(total, sum + ship);
    const net = near(total, sum * factor) || near(total, (sum + ship) * factor) || near(total, sum * factor + ship);
    if (gross !== net) return { basis: gross ? 'gross' : 'net', source: 'derived', rate, includesShipping: false };
  }

  if (NET_PATTERN.test(note)) return { basis: 'net', source: 'derived', rate, includesShipping: false };
  if (GROSS_PATTERN.test(note)) return { basis: 'gross', source: 'derived', rate, includesShipping: false };
  return { basis: 'gross', source: 'inferred', rate, includesShipping: false };
}

export function toGross(price, basis, rate = DEFAULT_VAT_RATE) {
  return basis === 'net' ? Math.round(price * (1 + rate / 100)) : Math.round(price);
}

/**
 * Lookup tables over price_list_items rows ({ id, brand, model, sku, name, price_retail, price_label, is_active }).
 */
export function buildItemIndex(items) {
  const bySku = new Map();
  const byModel = new Map();
  const brands = new Map();
  const add = (map, key, item) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  };
  for (const item of items ?? []) {
    add(bySku, compact(item.sku), item);
    add(byModel, compact(item.model), item);
    if (item.brand && !brands.has(item.brand)) brands.set(item.brand, { spaced: fold(item.brand), packed: compact(item.brand) });
  }
  return { bySku, byModel, brands };
}

function brandsIn(name, index) {
  const spaced = ` ${fold(name).replace(/[^a-z0-9]+/g, ' ')} `;
  const packed = compact(name);
  return [...index.brands].filter(([, b]) => spaced.includes(` ${b.spaced.replace(/[^a-z0-9]+/g, ' ')} `)
    || (b.packed.length >= 5 && packed.includes(b.packed))).map(([brand]) => brand);
}

/**
 * Matches a sold line to one price-list item: SKU first, then model. Several brands sharing the code
 * are narrowed by the brand named in the line, then by active rows; what is left over is ambiguous.
 * @returns {{ status: 'matched' | 'ambiguous' | 'unmatched', item: object | null }}
 */
export function matchItem(codeNorm, name, index) {
  if (!codeNorm) return { status: 'unmatched', item: null };
  let found = index.bySku.get(codeNorm) ?? index.byModel.get(codeNorm) ?? [];
  if (found.length > 1) {
    const named = brandsIn(name, index);
    const byBrand = found.filter((item) => named.includes(item.brand));
    if (byBrand.length) found = byBrand;
  }
  if (found.length > 1) {
    const active = found.filter((item) => item.is_active !== false);
    if (active.length) found = active;
  }
  if (found.length === 1) return { status: 'matched', item: found[0] };
  return { status: found.length ? 'ambiguous' : 'unmatched', item: null };
}

/**
 * Items whose code extends, or is extended by, an unmatched code by a few characters
 * (DCF892N ↔ DCF892N-B1). Shown as a hint only: GBH 2-26DRE and GBH 2-26 are different machines.
 */
export function similarItems(codeNorm, index, limit = 2) {
  if (!codeNorm || codeNorm.length < 4) return [];
  const found = [];
  const seen = new Set();
  for (const map of [index.bySku, index.byModel]) {
    for (const [key, items] of map) {
      if (key.length < 4 || key === codeNorm || Math.abs(key.length - codeNorm.length) > 4) continue;
      if (!key.startsWith(codeNorm) && !codeNorm.startsWith(key)) continue;
      for (const item of items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        found.push(item);
      }
    }
  }
  return found
    .sort((a, b) => Number(b.is_active !== false) - Number(a.is_active !== false) || String(a.model).localeCompare(String(b.model)))
    .slice(0, limit);
}

export function guessBrand(name, index) {
  const named = brandsIn(name, index);
  return named.length === 1 ? named[0] : null;
}

/**
 * Sold lines of the daily NoiBo reports as observations (one per order line with a price).
 * @param {{ date: string, orders?: object[] }[]} reports
 * @param {ReturnType<typeof buildItemIndex>} index
 */
export function extractObservations(reports, index) {
  const observations = [];
  const stats = { orders: 0, lines: 0, no_price: 0, no_code: 0, matched: 0, unmatched: 0, ambiguous: 0 };
  for (const report of reports) {
    for (const order of report.orders ?? []) {
      if (!order?.id) continue;
      stats.orders += 1;
      const basis = detectPriceBasis(order);
      (order.items ?? []).forEach((line, lineIndex) => {
        stats.lines += 1;
        const unitPrice = Math.round(Number(line?.unit_price));
        if (!(unitPrice > 0)) {
          stats.no_price += 1;
          return;
        }
        const codeNorm = normalizeCode(line.code);
        if (!codeNorm) {
          stats.no_code += 1;
          return;
        }
        const match = matchItem(codeNorm, line.name, index);
        stats[match.status] += 1;
        observations.push({
          source_key: `${order.id}#${lineIndex}`,
          sale_date: order.date || report.date,
          order_id: order.id,
          customer: order.customer || order.invoice_company || null,
          sales_entity: order.sales_entity || null,
          code_raw: String(line.code).trim(),
          code_norm: codeNorm,
          name_raw: String(line.name ?? '').trim(),
          qty: Number(line.qty) || null,
          unit_price: unitPrice,
          price_basis: basis.basis,
          basis_source: basis.source,
          vat_rate: basis.rate,
          gross_price: toGross(unitPrice, basis.basis, basis.rate),
          includes_shipping: basis.includesShipping,
          matched_item_id: match.item?.id ?? null,
          match_status: match.status,
        });
      });
    }
  }
  return { observations, stats };
}

const formatMoney = (value) => `${Number(value).toLocaleString('vi-VN')} đ`;
const distinctOrders = (list) => new Set(list.map((obs) => obs.order_id)).size;

function summary(all, triggers) {
  const gross = all.map((obs) => obs.gross_price);
  return {
    min_gross: Math.min(...gross),
    median_gross: median(gross),
    max_gross: Math.max(...gross),
    order_count: distinctOrders(triggers),
    obs_count: triggers.length,
    last_sale_date: all.map((obs) => obs.sale_date).sort().at(-1),
    vat_uncertain: triggers.every((obs) => obs.basis_source === 'inferred'),
    evidence_keys: triggers.map((obs) => obs.source_key).sort(),
  };
}

/** The rule for one item that has a list price, or null when its sales look normal. */
export function evaluateItem(item, observations) {
  const usable = observations.filter((obs) => !obs.includes_shipping);
  if (!usable.length) return null;
  const current = Number.isFinite(Number(item.price_retail)) && item.price_retail !== null ? Number(item.price_retail) : null;

  let reason;
  let triggers;
  if (current === null) {
    reason = 'no_price';
    triggers = usable;
  } else {
    const above = usable.filter((obs) => obs.gross_price > current * (1 + ABOVE_TOLERANCE));
    const below = usable.filter((obs) => obs.gross_price <= current * (1 - GAP_THRESHOLD));
    if (above.length) {
      reason = 'sold_above';
      triggers = above;
    } else if (distinctOrders(below) >= GAP_MIN_ORDERS) {
      reason = 'repeated_gap';
      triggers = below;
    } else {
      return null;
    }
  }

  const proposed = roundThousand(median(triggers.map((obs) => obs.gross_price)));
  if (current !== null && proposed === current) return null;
  const stats = summary(usable, triggers);
  const inactive = item.is_active === false ? ' Mã đang ngưng bán.' : '';
  const texts = {
    no_price: `Bảng giá ghi "${item.price_label || 'Liên hệ'}", đã bán ở ${stats.order_count} đơn.`,
    sold_above: `Bán cao hơn bảng giá ở ${stats.order_count} đơn, cao nhất ${formatMoney(Math.max(...triggers.map((obs) => obs.gross_price)))}.`,
    repeated_gap: `Bán thấp hơn bảng giá từ ${GAP_THRESHOLD * 100}% trở lên ở ${stats.order_count} đơn.`,
  };
  return {
    proposal_key: `item:${item.id}`,
    kind: 'update',
    item_id: item.id,
    code_norm: compact(item.sku || item.model),
    brand: item.brand,
    model: item.model,
    sku: item.sku ?? null,
    name: item.name,
    unit: item.unit ?? null,
    current_price: current,
    proposed_price: proposed,
    reason_code: reason,
    reason_text: texts[reason] + inactive,
    ...stats,
  };
}

/**
 * Proposals for the observations inside the window: updates for matched items, new items for codes
 * that match nothing. Ambiguous lines are only counted.
 * @param {object[]} observations
 * @param {object[]} items price_list_items rows (the ones observations point at)
 * @param {ReturnType<typeof buildItemIndex>} index
 * @param {{ windowStart: string }} options
 */
export function buildCandidates(observations, items, index, { windowStart }) {
  const inWindow = observations.filter((obs) => obs.sale_date >= windowStart);
  const itemsById = new Map(items.map((item) => [item.id, item]));
  const byItem = new Map();
  const byCode = new Map();
  for (const obs of inWindow) {
    if (obs.match_status === 'matched' && itemsById.has(obs.matched_item_id)) {
      if (!byItem.has(obs.matched_item_id)) byItem.set(obs.matched_item_id, []);
      byItem.get(obs.matched_item_id).push(obs);
    } else if (obs.match_status === 'unmatched') {
      if (!byCode.has(obs.code_norm)) byCode.set(obs.code_norm, []);
      byCode.get(obs.code_norm).push(obs);
    }
  }

  const candidates = [];
  for (const [id, list] of byItem) {
    const candidate = evaluateItem(itemsById.get(id), list);
    if (candidate) candidates.push({ ...candidate, window_start: windowStart });
  }
  for (const [code, list] of byCode) {
    const usable = list.filter((obs) => !obs.includes_shipping);
    if (!usable.length) continue;
    const latest = [...usable].sort((a, b) => a.sale_date.localeCompare(b.sale_date) || a.source_key.localeCompare(b.source_key)).at(-1);
    const stats = summary(usable, usable);
    const similar = similarItems(code, index).map((item) => `${item.brand} ${item.sku || item.model}`);
    candidates.push({
      proposal_key: `code:${code}`,
      kind: 'create',
      item_id: null,
      code_norm: code,
      brand: guessBrand(latest.name_raw, index),
      model: latest.code_raw,
      sku: null,
      name: latest.name_raw || latest.code_raw,
      unit: null,
      current_price: null,
      proposed_price: roundThousand(stats.median_gross),
      reason_code: 'new_code',
      reason_text: `Mã chưa có trong bảng giá, đã bán ở ${stats.order_count} đơn.${similar.length ? ` Gần giống: ${similar.join(', ')}.` : ''}`,
      window_start: windowStart,
      ...stats,
    });
  }
  return candidates.sort((a, b) => a.proposal_key.localeCompare(b.proposal_key));
}

/** Signed share between the list price and the proposed price, e.g. 0.052 for +5.2%. */
export function proposalGap(current, proposed) {
  if (!(Number(current) > 0) || !(Number(proposed) > 0)) return null;
  return (Number(proposed) - Number(current)) / Number(current);
}

export function formatGap(gap) {
  if (gap === null || !Number.isFinite(gap)) return '';
  const percent = Math.round(gap * 1000) / 10;
  return `${percent > 0 ? '+' : ''}${percent.toLocaleString('vi-VN')}%`;
}

/** The other reading of an observation's price, for lines whose VAT basis is not certain. */
export function alternateGross(observation) {
  const rate = Number(observation?.vat_rate) || DEFAULT_VAT_RATE;
  const other = observation?.price_basis === 'net' ? 'gross' : 'net';
  return toGross(Number(observation?.unit_price), other, rate);
}
