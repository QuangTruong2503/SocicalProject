import { supabase } from '../lib/supabase.js';
import { createServiceResult, normalizeServiceError } from './serviceHelpers.js';
import { normalizeSearchTokens } from '../utils/priceListCsv.js';

// Tables/RPCs: supabase/migrations/20261218030305_price_list.sql (docs/price-list.md).
const ITEMS = 'price_list_items';
const SYNCS = 'price_list_syncs';
const ITEM_SELECT = 'id, brand, model, sku, name, unit, price_retail, price_wholesale, wholesale_min_qty, price_label, vat_included, price_date, note';
export const PRICE_LIST_PAGE_SIZE = 50;
export const PRICE_SUGGESTION_FETCH_LIMIT = 20;

const SUGGESTION_CACHE_TTL_MS = 60_000;
const SUGGESTION_CACHE_MAX = 50;
const suggestionCache = new Map();

export function clearPriceSuggestionCache() {
  suggestionCache.clear();
}

function failure(error, fallback, scope) {
  console.error(`[priceListService] ${scope} failed`, error);
  if (['PGRST205', 'PGRST202', '42P01', '42883'].includes(error?.code)) {
    return createServiceResult(null, 'Bảng giá chưa được cài trên máy chủ. Vui lòng liên hệ quản trị viên.');
  }
  if (error?.code === '42501') {
    return createServiceResult(null, 'Tài khoản của bạn không có quyền xem bảng giá.');
  }
  return createServiceResult(null, normalizeServiceError(error, fallback));
}

async function run(scope, fallback, request) {
  try {
    const result = await request();
    if (result.error) return failure(result.error, fallback, scope);
    return createServiceResult(result);
  } catch (error) {
    return failure(error, fallback, scope);
  }
}

/**
 * @returns {Promise<import('./serviceHelpers.js').ServiceResult<{ items: object[], total: number }>>}
 */
export async function searchPriceList({ q = '', brand = '', page = 1, pageSize = PRICE_LIST_PAGE_SIZE } = {}) {
  const safePage = Math.max(1, Number(page) || 1);
  const from = (safePage - 1) * pageSize;
  const result = await run('search', 'Không tải được bảng giá. Vui lòng thử lại.', () => {
    let query = supabase.from(ITEMS).select(ITEM_SELECT, { count: 'exact' }).eq('is_active', true);
    if (brand) query = query.eq('brand', brand);
    for (const token of normalizeSearchTokens(q, 6)) query = query.ilike('search_text', `%${token}%`);
    return query
      .order('brand', { ascending: true })
      .order('model', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
  });
  if (result.error) return result;
  return createServiceResult({ items: result.data.data ?? [], total: result.data.count ?? 0 });
}

/** @returns {Promise<import('./serviceHelpers.js').ServiceResult<{ brand: string, item_count: number, latest_price_date: string | null }[]>>} */
export async function getPriceBrands() {
  const result = await run('brands', 'Không tải được danh sách hãng.', () => supabase.rpc('price_list_brands'));
  if (result.error) return result;
  return createServiceResult((result.data.data ?? []).map((row) => ({ ...row, item_count: Number(row.item_count) || 0 })));
}

function createFailure(error) {
  console.error('[priceListService] userCreate failed', error);
  const code = error?.code ?? null;
  if (code === '23505' || code === '22023') {
    // The server message names the existing item or the invalid field.
    return { ...createServiceResult(null, error.message || 'Không thêm được mã vào bảng giá.'), code };
  }
  if (code === '42501') {
    return { ...createServiceResult(null, 'Tài khoản của bạn không có quyền thêm mã vào bảng giá.'), code };
  }
  if (code === 'PGRST202' || code === '42883') {
    return {
      ...createServiceResult(null, 'Chức năng thêm nhanh vào bảng giá chưa được cài trên máy chủ (thiếu migration price_list_user_create).'),
      code,
    };
  }
  return { ...createServiceResult(null, normalizeServiceError(error, 'Không thêm được mã vào bảng giá.')), code };
}

/**
 * Active users add a NEW code straight into price_list_items (marked "Nhập tay", logged in
 * price_list_changes). Existing codes are rejected with 23505; see
 * supabase/migrations/20261219033524_price_list_user_create.sql.
 * @param {object} item payload from validatePriceItem (src/utils/priceListAdmin.js)
 * @returns {Promise<import('./serviceHelpers.js').ServiceResult<object> & { code?: string | null }>}
 */
export async function createUserPriceItem(item) {
  try {
    const result = await supabase.rpc('price_list_user_create', { p_item: item });
    if (result.error) return createFailure(result.error);
    // The new code must show up in the combobox right away, not after the 60s cache TTL.
    clearPriceSuggestionCache();
    return createServiceResult(result.data);
  } catch (error) {
    return createFailure(error);
  }
}

/** @returns {Promise<import('./serviceHelpers.js').ServiceResult<object | null>>} */
export async function getLastSync() {
  const result = await run('lastSync', 'Không tải được thời điểm cập nhật.', () => supabase
    .from(SYNCS)
    .select('id, total_rows, inserted, updated, deactivated, finished_at')
    .eq('status', 'completed')
    .order('finished_at', { ascending: false })
    .limit(1)
    .maybeSingle());
  if (result.error) return result;
  return createServiceResult(result.data.data ?? null);
}

/**
 * Lightweight prefix/token suggestion query against price_list_items (no count: 'exact').
 * Cached in-memory for 60s by normalized tokens and limit.
 * @returns {Promise<import('./serviceHelpers.js').ServiceResult<{ items: object[], hasMore: boolean }>>}
 */
export async function suggestPriceList({ q = '', limit = PRICE_SUGGESTION_FETCH_LIMIT } = {}) {
  const tokens = normalizeSearchTokens(q, 6);
  if (tokens.length === 0) {
    return createServiceResult({ items: [], hasMore: false });
  }

  const safeLimit = Math.min(Math.max(1, Number(limit) || PRICE_SUGGESTION_FETCH_LIMIT), 30);
  const cacheKey = `${tokens.join('\u0000')}\u0001${safeLimit}`;
  const now = Date.now();
  const cached = suggestionCache.get(cacheKey);
  if (cached && now - cached.at < SUGGESTION_CACHE_TTL_MS) {
    // Refresh insertion order for LRU eviction.
    suggestionCache.delete(cacheKey);
    suggestionCache.set(cacheKey, cached);
    return createServiceResult(cached.value);
  }

  const result = await run('suggest', 'Không tải được gợi ý bảng giá.', () => {
    let query = supabase.from(ITEMS).select(ITEM_SELECT).eq('is_active', true);
    for (const token of tokens) query = query.ilike('search_text', `%${token}%`);
    return query
      .order('brand', { ascending: true })
      .order('model', { ascending: true })
      .order('id', { ascending: true })
      .limit(safeLimit + 1);
  });
  if (result.error) return result;

  const rows = result.data.data ?? [];
  const value = {
    items: rows.slice(0, safeLimit),
    hasMore: rows.length > safeLimit,
  };

  if (suggestionCache.has(cacheKey)) suggestionCache.delete(cacheKey);
  else if (suggestionCache.size >= SUGGESTION_CACHE_MAX) {
    const oldestKey = suggestionCache.keys().next().value;
    if (oldestKey !== undefined) suggestionCache.delete(oldestKey);
  }
  suggestionCache.set(cacheKey, { at: now, value });

  return createServiceResult(value);
}
