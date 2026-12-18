// Isolated browser QA entry for /bang-gia and /admin/bang-gia. Never imported by the production app.
// Emulates price_list_items / price_list_syncs / price_list_changes and the price list RPCs in memory,
// over rows from bang-gia.csv. Add ?role=user to view as a non-admin.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, NavLink, Route, Routes } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { ToastContainer } from 'react-toastify';
import PriceList from '../../src/pages/PriceList/PriceList.jsx';
import AdminPriceListPage from '../../src/pages/Admin/AdminPriceListPage.jsx';
import { AuthContext } from '../../src/context/authContext.js';
import '../../src/styles/App.css';
import 'react-toastify/dist/ReactToastify.css';

const ADMIN_ID = '00000000-0000-4000-8000-000000000001';
const FIELDS = ['brand', 'model', 'sku', 'name', 'unit', 'price_retail', 'price_wholesale', 'wholesale_min_qty', 'price_label', 'vat_included', 'price_date', 'note', 'is_active'];
const stamp = () => new Date().toISOString().replace(/Z$/, `${String(Math.floor(Math.random() * 1000)).padStart(3, '0')}+00:00`);
const initialStamp = stamp();
const items = (await (await fetch('/__price-list-items.json')).json()).map((row) => ({
  ...row, is_active: true, is_manual: false, manual_at: null, last_sync_id: 'preview', updated_at: initialStamp,
}));
const changes = [];
let nextItemId = items.length + 1;
let nextChangeId = 1;
const unescapeIlike = (pattern) => pattern.slice(1, -1).replace(/\\(.)/g, '$1');
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const delay = () => new Promise((resolve) => setTimeout(resolve, 120));
const fail = (code, message) => ({ data: null, error: { code, message } });
const keyOf = (row) => `${row.brand.toLowerCase()}|${(row.sku || row.model).toLowerCase()}`;
const publicRow = (row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'search_text'));
const diff = (before, after) => Object.fromEntries(FIELDS
  .filter((field) => (before[field] ?? null) !== (after[field] ?? null))
  .map((field) => [field, [before[field] ?? null, after[field] ?? null]]));
const log = (item, action, delta) => changes.push({
  id: nextChangeId++, item_id: item.id, action, actor_name: 'Quản trị (preview)', changes: delta, created_at: new Date().toISOString(),
});

function locked(id, token) {
  const row = items.find((item) => item.id === id);
  if (!row) return [null, fail('P0002', 'Không tìm thấy mã này trong bảng giá.')];
  if (row.updated_at !== token) return [null, fail('40001', 'Dòng đã bị thay đổi, hãy tải lại.')];
  return [row, null];
}

globalThis.__priceRpc = async (name, args = {}) => {
  await delay();
  if (name === 'price_list_brands' || name === 'admin_price_list_brands') {
    const brands = new Map();
    for (const item of items) {
      const entry = brands.get(item.brand) || { brand: item.brand, item_count: 0, latest_price_date: null, active_count: 0, inactive_count: 0, manual_count: 0 };
      if (item.is_active) entry.item_count += 1;
      entry[item.is_active ? 'active_count' : 'inactive_count'] += 1;
      if (item.is_manual) entry.manual_count += 1;
      if (item.is_active && item.price_date && (!entry.latest_price_date || item.price_date > entry.latest_price_date)) entry.latest_price_date = item.price_date;
      brands.set(item.brand, entry);
    }
    const rows = [...brands.values()].sort((a, b) => compare(a.brand, b.brand));
    return { data: name === 'price_list_brands' ? rows.filter((row) => row.item_count > 0) : rows, error: null };
  }
  if (name === 'admin_price_list_save') {
    const data = args.p_item;
    const other = items.find((item) => keyOf(item) === keyOf(data) && item.id !== args.p_id);
    if (other) return fail('23505', `Đã có mã ${other.brand} ${other.sku || other.model} trong bảng giá${other.is_active ? '' : ' (đang ngưng bán)'}.`);
    if (!args.p_id) {
      const row = { ...data, id: nextItemId++, is_active: true, is_manual: true, manual_at: stamp(), last_sync_id: null, updated_at: stamp() };
      items.push(row);
      log(row, 'create', diff({}, row));
      return { data: publicRow(row), error: null };
    }
    const [row, error] = locked(args.p_id, args.p_expected_updated_at);
    if (error) return error;
    const delta = diff(row, { ...row, ...data });
    if (!Object.keys(delta).length) return { data: publicRow(row), error: null };
    Object.assign(row, data, { is_manual: true, manual_at: stamp(), updated_at: stamp() });
    log(row, 'update', delta);
    return { data: publicRow(row), error: null };
  }
  if (name === 'admin_price_list_set_active') {
    const [row, error] = locked(args.p_id, args.p_expected_updated_at);
    if (error) return error;
    if (row.is_active !== args.p_active) {
      log(row, args.p_active ? 'activate' : 'deactivate', { is_active: [row.is_active, args.p_active] });
      Object.assign(row, { is_active: args.p_active, is_manual: true, manual_at: stamp(), updated_at: stamp() });
    }
    return { data: publicRow(row), error: null };
  }
  if (name === 'admin_price_list_release') {
    const [row, error] = locked(args.p_id, args.p_expected_updated_at);
    if (error) return error;
    if (row.is_manual) {
      Object.assign(row, { is_manual: false, manual_at: null, updated_at: stamp() });
      log(row, 'release', {});
    }
    return { data: publicRow(row), error: null };
  }
  throw new Error(`Unexpected RPC ${name}`);
};

globalThis.__priceTable = async (args) => {
  await delay();
  if (args.table === 'price_list_syncs') {
    return { data: { id: 'preview', total_rows: items.length, inserted: items.length, updated: 0, deactivated: 0, finished_at: initialStamp }, error: null };
  }
  let rows = args.table === 'price_list_changes' ? changes : items;
  for (const [op, key, value] of args.filters) {
    if (op === 'eq') rows = rows.filter((row) => row[key] === value);
    if (op === 'ilike') {
      const needle = unescapeIlike(value);
      rows = rows.filter((row) => row[key].includes(needle));
    }
  }
  if (args.table === 'price_list_changes') return { data: [...rows].sort((a, b) => b.id - a.id).slice(0, args.limit ?? 100), error: null };
  if (args.single) return { data: rows[0] ? publicRow(rows[0]) : null, error: null };
  rows = [...rows].sort((a, b) => compare(a.brand, b.brand) || compare(a.model, b.model) || a.id - b.id);
  const [from, to] = args.range || [0, rows.length - 1];
  return { data: rows.slice(from, to + 1).map(publicRow), count: rows.length, error: null };
};

const role = new URLSearchParams(window.location.search).get('role') === 'user' ? 'user' : 'admin';
const auth = { profile: { id: ADMIN_ID, role, status: 'active', full_name: 'Quản trị (preview)' } };
const link = { marginRight: 16, color: 'inherit' };

createRoot(document.getElementById('root')).render(
  <HelmetProvider>
    <BrowserRouter>
      <AuthContext.Provider value={auth}>
        <p style={{ margin: 0, padding: '8px 24px', fontSize: 12, color: '#64748b' }}>
          Môi trường kiểm thử cục bộ · dữ liệu từ bang-gia.csv · không kết nối database thật · vai trò: {role}
          {' · '}<NavLink to="/bang-gia" style={link}>/bang-gia</NavLink><NavLink to="/admin/bang-gia" style={link}>/admin/bang-gia</NavLink>
        </p>
        <Routes>
          <Route path="/bang-gia" element={<PriceList />} />
          <Route path="/admin/bang-gia" element={<main style={{ maxWidth: 1360, margin: '0 auto', padding: '24px' }}><AdminPriceListPage /></main>} />
        </Routes>
        <ToastContainer />
      </AuthContext.Provider>
    </BrowserRouter>
  </HelmetProvider>,
);
