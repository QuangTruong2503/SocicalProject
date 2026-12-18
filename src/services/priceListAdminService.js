import { supabase } from '../lib/supabase.js';
import { createServiceResult, normalizeServiceError } from './serviceHelpers.js';
import { normalizeSearchTokens } from '../utils/priceListCsv.js';

// Admin side of the price list: supabase/migrations/20261218041755_price_list_admin.sql (docs/price-list.md).
const ITEMS = 'price_list_items';
const CHANGES = 'price_list_changes';
const ADMIN_SELECT = 'id, brand, model, sku, name, unit, price_retail, price_wholesale, wholesale_min_qty, price_label, '
  + 'vat_included, price_date, note, is_active, is_manual, manual_at, last_sync_id, updated_at';
export const ADMIN_PRICE_PAGE_SIZE = 50;
export const PRICE_STATUS_FILTERS = ['all', 'active', 'inactive', 'manual'];

const ERROR_MESSAGES = {
  40001: 'Dòng này vừa được người khác thay đổi. Hãy tải lại rồi sửa tiếp.',
  23505: null, // The server message names the existing item.
  42501: 'Chỉ quản trị viên mới được sửa bảng giá.',
  P0002: 'Không tìm thấy mã này (có thể đã bị xóa).',
};

function failure(error, fallback, scope) {
  console.error(`[priceListAdminService] ${scope} failed`, error);
  const code = error?.code ?? null;
  if (['PGRST205', 'PGRST202', '42P01', '42883'].includes(code)) {
    return { ...createServiceResult(null, 'Chức năng quản trị bảng giá chưa được cài trên máy chủ (thiếu migration price_list_admin).'), code };
  }
  if (code === '23505' || code === '22023') {
    return { ...createServiceResult(null, error.message || fallback), code };
  }
  if (code && ERROR_MESSAGES[code]) return { ...createServiceResult(null, ERROR_MESSAGES[code]), code };
  return { ...createServiceResult(null, normalizeServiceError(error, fallback)), code };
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
 * All rows (admins also see inactive ones), filtered by search, brand and status.
 * @returns {Promise<import('./serviceHelpers.js').ServiceResult<{ items: object[], total: number }>>}
 */
export async function adminSearchPriceItems({ q = '', brand = '', status = 'all', page = 1, pageSize = ADMIN_PRICE_PAGE_SIZE } = {}) {
  const safePage = Math.max(1, Number(page) || 1);
  const from = (safePage - 1) * pageSize;
  const result = await run('search', 'Không tải được bảng giá. Vui lòng thử lại.', () => {
    let query = supabase.from(ITEMS).select(ADMIN_SELECT, { count: 'exact' });
    if (brand) query = query.eq('brand', brand);
    if (status === 'active') query = query.eq('is_active', true);
    if (status === 'inactive') query = query.eq('is_active', false);
    if (status === 'manual') query = query.eq('is_manual', true);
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

/** The latest copy of one row, with the updated_at token the save RPCs need. */
export async function getPriceItem(id) {
  const result = await run('get', 'Không tải được mã hàng.', () => supabase.from(ITEMS).select(ADMIN_SELECT).eq('id', id).maybeSingle());
  if (result.error) return result;
  if (!result.data.data) return { ...createServiceResult(null, ERROR_MESSAGES.P0002), code: 'P0002' };
  return createServiceResult(result.data.data);
}

/** Create (id null) or update. The token is the row's updated_at exactly as read (string). */
export async function savePriceItem(id, expectedUpdatedAt, item) {
  const result = await run('save', 'Không lưu được mã hàng.', () => supabase.rpc('admin_price_list_save', {
    p_id: id ?? null,
    p_expected_updated_at: id ? expectedUpdatedAt : null,
    p_item: item,
  }));
  if (result.error) return result;
  return createServiceResult(result.data.data);
}

export async function setPriceItemActive(id, expectedUpdatedAt, active) {
  const result = await run('setActive', active ? 'Không mở bán lại được.' : 'Không ngưng bán được.', () => supabase.rpc('admin_price_list_set_active', {
    p_id: id, p_expected_updated_at: expectedUpdatedAt, p_active: active,
  }));
  if (result.error) return result;
  return createServiceResult(result.data.data);
}

export async function releasePriceItem(id, expectedUpdatedAt) {
  const result = await run('release', 'Không bỏ được đánh dấu nhập tay.', () => supabase.rpc('admin_price_list_release', {
    p_id: id, p_expected_updated_at: expectedUpdatedAt,
  }));
  if (result.error) return result;
  return createServiceResult(result.data.data);
}

export async function getPriceItemHistory(id) {
  const result = await run('history', 'Không tải được lịch sử thay đổi.', () => supabase.from(CHANGES)
    .select('id, action, actor_name, changes, created_at')
    .eq('item_id', id)
    .order('id', { ascending: false })
    .limit(100));
  if (result.error) return result;
  return createServiceResult(result.data.data ?? []);
}

/** @returns {Promise<import('./serviceHelpers.js').ServiceResult<{ brand: string, active_count: number, inactive_count: number, manual_count: number }[]>>} */
export async function getAdminPriceBrands() {
  const result = await run('brands', 'Không tải được danh sách hãng.', () => supabase.rpc('admin_price_list_brands'));
  if (result.error) return result;
  return createServiceResult((result.data.data ?? []).map((row) => ({
    brand: row.brand,
    active_count: Number(row.active_count) || 0,
    inactive_count: Number(row.inactive_count) || 0,
    manual_count: Number(row.manual_count) || 0,
  })));
}
