import { supabase } from '../lib/supabase.js';
import { createServiceResult, normalizeServiceError } from './serviceHelpers.js';

// Đề xuất giá từ nhóm bán hàng: supabase/migrations/20261218140000_price_list_proposals.sql (docs/price-list.md mục 6).
const PROPOSALS = 'price_list_proposals';
const RUNS = 'price_proposal_runs';
const PROPOSAL_SELECT = 'id, kind, status, item_id, brand, model, sku, name, unit, current_price, proposed_price, '
  + 'min_gross, median_gross, max_gross, order_count, obs_count, last_sale_date, vat_uncertain, reason_code, '
  + 'reason_text, decided_by_name, decided_at, decision_note, applied_item_id, updated_at';
export const PROPOSAL_PAGE_SIZE = 50;
export const PROPOSAL_KINDS = ['', 'update', 'create'];

const ERROR_MESSAGES = {
  55000: 'Đề xuất này vừa được xử lý. Danh sách sẽ tải lại.',
  40001: 'Mã trong bảng giá vừa được người khác thay đổi. Hãy tải lại rồi duyệt tiếp.',
  42501: 'Chỉ quản trị viên mới được duyệt đề xuất giá.',
  P0002: 'Không tìm thấy đề xuất hoặc mã trong bảng giá.',
};

function failure(error, fallback, scope) {
  console.error(`[priceProposalsService] ${scope} failed`, error);
  const code = error?.code ?? null;
  if (['PGRST205', 'PGRST202', '42P01', '42883'].includes(code)) {
    return { ...createServiceResult(null, 'Chức năng đề xuất giá chưa được cài trên máy chủ (thiếu migration price_list_proposals).'), code };
  }
  if (code === '23505' || code === '22023') return { ...createServiceResult(null, error.message || fallback), code };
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
 * Open proposals (most orders first) or decided ones (latest first).
 * @param {{ status?: 'open' | 'decided', kind?: '' | 'update' | 'create', page?: number }} options
 */
export async function listPriceProposals({ status = 'open', kind = '', page = 1, pageSize = PROPOSAL_PAGE_SIZE } = {}) {
  const safePage = Math.max(1, Number(page) || 1);
  const from = (safePage - 1) * pageSize;
  const result = await run('list', 'Không tải được đề xuất giá. Vui lòng thử lại.', () => {
    let query = supabase.from(PROPOSALS).select(PROPOSAL_SELECT, { count: 'exact' });
    query = status === 'open' ? query.eq('status', 'open') : query.neq('status', 'open');
    if (kind) query = query.eq('kind', kind);
    query = status === 'open'
      ? query.order('order_count', { ascending: false }).order('last_sale_date', { ascending: false })
      : query.order('decided_at', { ascending: false });
    return query.order('id', { ascending: false }).range(from, from + pageSize - 1);
  });
  if (result.error) return result;
  return createServiceResult({ items: result.data.data ?? [], total: result.data.count ?? 0 });
}

export async function countOpenProposals() {
  const result = await run('count', 'Không đếm được đề xuất giá.', () => supabase.from(PROPOSALS)
    .select('id', { count: 'exact', head: true })
    .eq('status', 'open'));
  if (result.error) return result;
  return createServiceResult(result.data.count ?? 0);
}

/** The latest run of scripts/price-proposals.mjs, or null. */
export async function getLastProposalRun() {
  const result = await run('lastRun', 'Không tải được lần tổng hợp gần nhất.', () => supabase.from(RUNS)
    .select('id, run_date, window_start, report_files, observations, candidates, opened, refreshed, reopened, superseded, created_at')
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle());
  if (result.error) return result;
  return createServiceResult(result.data.data ?? null);
}

export async function getProposalObservations(id) {
  const result = await run('observations', 'Không tải được các đơn đã bán.', () => supabase.rpc('admin_price_proposal_observations', { p_id: id }));
  if (result.error) return result;
  return createServiceResult(result.data.data ?? []);
}

/**
 * Applies the edited item (admin_price_list_save) and closes the proposal in one transaction.
 * Resolves to the saved item, like savePriceItem, so PriceItemDialog can use it as `saveItem`.
 */
export async function approvePriceProposal(id, expectedUpdatedAt, item) {
  const result = await run('approve', 'Không duyệt được đề xuất.', () => supabase.rpc('admin_price_proposal_approve', {
    p_id: id,
    p_expected_updated_at: expectedUpdatedAt ?? null,
    p_item: item,
  }));
  if (result.error) return result;
  return createServiceResult(result.data.data?.item ?? null);
}

export async function rejectPriceProposal(id, note = '') {
  const result = await run('reject', 'Không bỏ qua được đề xuất.', () => supabase.rpc('admin_price_proposal_reject', {
    p_id: id,
    p_note: String(note ?? '').trim() || null,
  }));
  if (result.error) return result;
  return createServiceResult(result.data.data);
}
