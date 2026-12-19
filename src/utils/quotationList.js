import { QUOTATION_STATUSES } from './quotation.js';

// Filters, sort and page of /bao-gia-minh-triet live in the URL so they survive opening a
// quotation and coming back (Đóng or the browser Back button), and can be shared as a link.
//   q, status, from, to (YYYY-MM-DD), mine=1, sort (omitted for created_at), dir=asc|desc, page (1-based, omitted for 1)

export const QUOTATION_SORT_KEYS = ['created_at', 'quotation_date', 'total', 'quotation_no', 'customer_name'];

/** Text-like columns sort A→Z first; dates and amounts newest/largest first. */
export const defaultSortDesc = (key) => key !== 'quotation_no' && key !== 'customer_name';

const dateOrEmpty = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value : '');

export function readQuotationListParams(params) {
  const get = (key) => params.get(key) || '';
  const status = Object.hasOwn(QUOTATION_STATUSES, get('status')) ? get('status') : '';
  const sortKey = QUOTATION_SORT_KEYS.includes(get('sort')) ? get('sort') : 'created_at';
  const dir = get('dir');
  const desc = dir === 'asc' ? false : dir === 'desc' ? true : defaultSortDesc(sortKey);
  const pageNumber = Number.parseInt(get('page'), 10);
  return {
    q: get('q').trim(),
    status,
    from: dateOrEmpty(get('from')),
    to: dateOrEmpty(get('to')),
    mine: get('mine') === '1',
    sort: { key: sortKey, desc },
    page: Number.isFinite(pageNumber) && pageNumber > 1 ? pageNumber - 1 : 0,
  };
}

/** URL values for a sort; the default (newest first) writes nothing. */
export function sortParams({ key, desc }) {
  if (key === 'created_at' && desc) return { sort: '', dir: '' };
  return { sort: key === 'created_at' ? '' : key, dir: desc ? 'desc' : 'asc' };
}

/**
 * New query string after `changes` ({ key: value }; '', null, undefined or false remove the key,
 * true writes '1'). Changing anything but the page goes back to page 1.
 */
export function nextQuotationListParams(current, changes, { keepPage = false } = {}) {
  const next = new URLSearchParams(current);
  Object.entries(changes).forEach(([key, value]) => {
    if (value === '' || value === null || value === undefined || value === false) next.delete(key);
    else next.set(key, value === true ? '1' : String(value));
  });
  if (!keepPage) next.delete('page');
  return next;
}

/** First day of the current month and today (local time), as YYYY-MM-DD. */
export function currentMonthRange(now = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  const year = now.getFullYear();
  const month = pad(now.getMonth() + 1);
  return { from: `${year}-${month}-01`, to: `${year}-${month}-${pad(now.getDate())}` };
}
