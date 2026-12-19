// Isolated browser QA entry for /bang-gia and /admin/bang-gia. Never imported by the production app.
// Emulates price_list_items / price_list_syncs / price_list_changes and the price list RPCs in memory,
// over rows from bang-gia.csv. Add ?role=user to view as a non-admin.
// Also mounts the new-quotation pages (/bao-gia-minh-triet/tao-moi, /bao-gia-knm) to check the
// "+ Thêm … vào bảng giá" quick add (price_list_user_create); saving a quotation is not emulated.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, NavLink, Route, Routes } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { ToastContainer } from 'react-toastify';
import PriceList from '../../src/pages/PriceList/PriceList.jsx';
import AdminPriceListPage from '../../src/pages/Admin/AdminPriceListPage.jsx';
import Quotation from '../../src/pages/Quotation/Quotation.jsx';
import QuotationKnm from '../../src/pages/QuotationKnm/QuotationKnm.jsx';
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
// Proposals computed by scripts/previewPriceList.mjs from the NoiBo reports (ids match `items`).
const proposalData = await (await fetch('/__price-proposals.json')).json();
const proposals = proposalData.candidates.map((candidate, index) => ({
  ...candidate, id: index + 1, status: 'open', decided_by_name: null, decided_at: null, decision_note: null, applied_item_id: null, updated_at: initialStamp,
}));
const proposalRun = { id: 1, ...proposalData.run, candidates: proposals.length, opened: proposals.length, refreshed: 0, reopened: 0, superseded: 0, created_at: initialStamp };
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
const role = new URLSearchParams(window.location.search).get('role') === 'user' ? 'user' : 'admin';
const actorName = role === 'user' ? 'Nhân viên (preview)' : 'Quản trị (preview)';
const log = (item, action, delta) => changes.push({
  id: nextChangeId++, item_id: item.id, action, actor_name: actorName, changes: delta, created_at: new Date().toISOString(),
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
  if (name === 'price_list_user_create') {
    // Any active account; only keys that do not exist yet (active or not).
    const data = args.p_item;
    const other = items.find((item) => keyOf(item) === keyOf(data));
    if (other) return fail('23505', `Đã có mã ${other.brand} ${other.sku || other.model} trong bảng giá${other.is_active ? '' : ' (đang ngưng bán)'}.`);
    const row = { ...data, id: nextItemId++, is_active: true, is_manual: true, manual_at: stamp(), last_sync_id: null, updated_at: stamp() };
    items.push(row);
    log(row, 'create', diff({}, row));
    return { data: publicRow(row), error: null };
  }
  if (role !== 'admin' && name.startsWith('admin_')) return fail('42501', 'Chỉ quản trị viên mới được sửa bảng giá.');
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
  if (name.startsWith('admin_price_proposal_')) {
    const proposal = proposals.find((row) => row.id === args.p_id);
    if (!proposal) return fail('P0002', 'Không tìm thấy đề xuất này.');
    if (name === 'admin_price_proposal_observations') {
      return {
        data: proposalData.observations
          .filter((obs) => proposal.evidence_keys.includes(obs.source_key)
            || (proposal.kind === 'update' ? obs.matched_item_id === proposal.item_id : obs.match_status === 'unmatched' && obs.code_norm === proposal.code_norm))
          .map((obs) => ({ ...obs, evidence: proposal.evidence_keys.includes(obs.source_key) }))
          .sort((a, b) => compare(b.sale_date, a.sale_date)),
        error: null,
      };
    }
    if (proposal.status !== 'open') return fail('55000', 'Đề xuất này đã được xử lý.');
    const decide = (status, extra = {}) => Object.assign(proposal, { status, decided_by_name: 'Quản trị (preview)', decided_at: new Date().toISOString(), ...extra });
    if (name === 'admin_price_proposal_reject') {
      decide('rejected', { decision_note: args.p_note || null });
      return { data: proposal, error: null };
    }
    if (name === 'admin_price_proposal_approve') {
      const saved = await globalThis.__priceRpc('admin_price_list_save', {
        p_id: proposal.kind === 'update' ? proposal.item_id : null,
        p_expected_updated_at: proposal.kind === 'update' ? args.p_expected_updated_at : null,
        p_item: args.p_item,
      });
      if (saved.error) return saved;
      decide('approved', { applied_item_id: saved.data.id });
      return { data: { proposal, item: saved.data }, error: null };
    }
  }
  throw new Error(`Unexpected RPC ${name}`);
};

globalThis.__priceTable = async (args) => {
  await delay();
  if (args.table === 'price_proposal_runs') return { data: proposalRun, error: null };
  if (args.table === 'price_list_proposals') {
    let list = proposals;
    for (const [op, key, value] of args.filters) {
      if (op === 'eq') list = list.filter((row) => row[key] === value);
      if (op === 'neq') list = list.filter((row) => row[key] !== value);
    }
    if (args.options?.head) return { data: null, count: list.length, error: null };
    list = [...list].sort((a, b) => {
      for (const [key, ascending] of args.orders) {
        const order = compare(a[key] ?? '', b[key] ?? '') * (ascending === false ? -1 : 1);
        if (order) return order;
      }
      return 0;
    });
    const [from, to] = args.range || [0, list.length - 1];
    return { data: list.slice(from, to + 1), count: list.length, error: null };
  }
  if (args.table === 'knm_company_assets') return { data: [], error: null };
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

const auth = {
  user: { id: ADMIN_ID, email: 'preview@example.invalid' },
  profile: { id: ADMIN_ID, role, status: 'active', full_name: actorName },
};
const link = { marginRight: 16, color: 'inherit' };

createRoot(document.getElementById('root')).render(
  <HelmetProvider>
    <BrowserRouter>
      <AuthContext.Provider value={auth}>
        <p style={{ margin: 0, padding: '8px 24px', fontSize: 12, color: '#64748b' }}>
          Môi trường kiểm thử cục bộ · dữ liệu từ bang-gia.csv · không kết nối database thật · vai trò: {role}
          {' · '}<NavLink to="/bang-gia" style={link}>/bang-gia</NavLink><NavLink to="/admin/bang-gia" style={link}>/admin/bang-gia</NavLink>
          <NavLink to="/bao-gia-minh-triet/tao-moi" style={link}>/bao-gia-minh-triet/tao-moi</NavLink><NavLink to="/bao-gia-knm" style={link}>/bao-gia-knm</NavLink>
        </p>
        <Routes>
          <Route path="/bang-gia" element={<PriceList />} />
          <Route path="/admin/bang-gia" element={<main style={{ maxWidth: 1360, margin: '0 auto', padding: '24px' }}><AdminPriceListPage /></main>} />
          <Route path="/bao-gia-minh-triet/tao-moi" element={<Quotation />} />
          <Route path="/bao-gia-knm" element={<QuotationKnm />} />
        </Routes>
        <ToastContainer />
      </AuthContext.Provider>
    </BrowserRouter>
  </HelmetProvider>,
);
