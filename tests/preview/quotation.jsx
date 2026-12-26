// Isolated browser QA entry for /bao-gia-minh-triet (list, create, edit). Never imported by the
// production app. Emulates quotations, quotation_items, quotation_customers and the quotation RPCs
// in memory (same rules as supabase_quotation_v2.sql), plus a small price list for suggestions.
// Add ?role=admin to view as an administrator.
import { createRoot } from 'react-dom/client';
import { BrowserRouter, NavLink, Route, Routes } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { ToastContainer } from 'react-toastify';
import Quotation from '../../src/pages/Quotation/Quotation.jsx';
import QuotationList from '../../src/pages/Quotation/QuotationList.jsx';
import { AuthContext } from '../../src/context/authContext.js';
import { DEFAULT_TERMS, VAT_EXCLUDED_NOTE } from '../../src/utils/quotation.js';
import '../../src/styles/App.css';
import 'react-toastify/dist/ReactToastify.css';

const STAFF_ID = '00000000-0000-4000-8000-000000000001';
const OTHER_ID = '00000000-0000-4000-8000-000000000002';
const role = new URLSearchParams(window.location.search).get('role') === 'admin' ? 'admin' : 'user';
const profile = { id: STAFF_ID, role, status: 'active', full_name: 'Nguyễn Văn Kiểm Thử', phone: '0901 000 111', email: 'kiemthu@example.invalid' };
const auth = { user: { id: STAFF_ID, email: profile.email }, profile };

const delay = () => new Promise((resolve) => setTimeout(resolve, 150));
const fail = (code, message) => ({ data: null, error: { code, message } });
const nowIso = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const lower = (value) => String(value ?? '').toLowerCase();
const digits = (value) => String(value ?? '').replace(/[^0-9]+/g, '');
const isoDay = (offset) => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);

const customers = [
  { name: 'Công ty TNHH Ánh Dương', contact_name: 'Chị Lan', phone: '0901.234.567', email: 'lan@anhduong.vn', address: '12 Lê Lợi, Q.1, TP.HCM', tax_code: '0312345678' },
  { name: 'Cơ khí Bình Minh', contact_name: '', phone: '028 3821 7486', email: '', address: '', tax_code: '' },
  { name: 'Xây dựng Hòa Phát Nam', contact_name: 'Anh Tú', phone: '0912-226-000', email: 'tu@hpn.vn', address: '45 Nguyễn Trãi, Q.5', tax_code: '0309876543' },
  { name: 'Điện máy Sao Việt', contact_name: 'Anh Khoa', phone: '0977 555 123', email: '', address: 'KCN Tân Bình', tax_code: '' },
].map((customer, index) => ({ id: uuid(), ...customer, deleted_at: null, updated_at: new Date(Date.now() - index * 86400000).toISOString() }));

const PRODUCTS = [
  ['06112A60K0', 'Máy khoan bê tông GBH 2-26', 'Bosch', 2700000],
  ['DHP453Z', 'Máy khoan pin DHP453Z', 'Makita', 1620000],
  ['GWS 060', 'Máy mài góc GWS 060', 'Bosch', 864000],
  ['IW-13', 'Bộ mũi khoan sắt 13 mũi', 'Irwin', 324000],
];
const STATUSES = ['draft', 'created', 'sent', 'confirmed', 'cancelled'];
const quotations = [];
let counter = 0;
function addQuotation({ companyCode = 'minh_triet', customer, status, offset, preparedBy = STAFF_ID, products, discount = 0, discountType = 'amount', shipping = 0, vatMode = 'included' }) {
  counter += 1;
  const date = isoDay(offset);
  const id = uuid();
  const prefix = companyCode === 'minh_tam' ? 'BGMT' : 'BG';
  const items = products.map(([code, name, brand, price], index) => ({
    id: uuid(), quotation_id: id, position: index + 1, product_id: '', product_code: code, product_name: name,
    description: index === 0 ? 'Bảo hành 12 tháng' : '', brand, quantity: index + 1, unit: 'Cái', unit_price: price, vat_rate: 8,
  }));
  const subtotal = items.reduce((sum, item) => sum + item.quantity * item.unit_price, 0);
  const discountValue = discountType === 'percent' ? subtotal * discount / 100 : discount;
  quotations.push({
    id, company_code: companyCode, quotation_no: `${prefix}-${date.replaceAll('-', '')}-${String(counter).padStart(4, '0')}`, quotation_date: date,
    customer_id: customer.id, customer_name: customer.name, contact_name: customer.contact_name, phone: customer.phone,
    email: customer.email, address: customer.address, tax_code: customer.tax_code, note: 'Ghi chú nội bộ: khách quen',
    discount_type: discountType, discount_value: discount, shipping_fee: shipping, vat_mode: vatMode, status,
    total: Math.round(subtotal - discountValue + shipping),
    terms: { ...DEFAULT_TERMS, ...(vatMode === 'included' ? {} : { note: VAT_EXCLUDED_NOTE }) },
    prepared_by: preparedBy, prepared_by_name: preparedBy === STAFF_ID ? profile.full_name : 'Trần Thị Khác',
    prepared_by_phone: '0901 000 111', prepared_by_email: preparedBy === STAFF_ID ? profile.email : '',
    created_at: new Date(Date.now() - offset * 86400000 - counter * 60000).toISOString(), updated_at: nowIso(), deleted_at: null,
    quotation_items: items,
  });
}
addQuotation({ customer: customers[0], status: 'sent', offset: 0, products: [PRODUCTS[0], PRODUCTS[3]], discount: 10, discountType: 'percent', shipping: 50000 });
addQuotation({ customer: customers[1], status: 'draft', offset: 1, products: [PRODUCTS[1]] });
addQuotation({ customer: customers[2], status: 'confirmed', offset: 2, products: [PRODUCTS[2]], vatMode: '8', preparedBy: OTHER_ID });
addQuotation({ companyCode: 'minh_tam', customer: customers[0], status: 'sent', offset: 0, products: [PRODUCTS[0], PRODUCTS[2]] });
addQuotation({ companyCode: 'minh_tam', customer: customers[1], status: 'draft', offset: 1, products: [PRODUCTS[1]] });
for (let index = 0; index < 55; index += 1) {
  addQuotation({
    customer: customers[index % customers.length], status: STATUSES[index % STATUSES.length], offset: 3 + index,
    products: [PRODUCTS[index % PRODUCTS.length]], preparedBy: index % 3 ? STAFF_ID : OTHER_ID,
  });
}

const priceItems = [
  { id: 1, brand: 'Bosch', model: 'GBH 2-26', sku: '06112A60K0', name: 'Máy khoan bê tông', unit: 'Cái', price_retail: 2700000, price_wholesale: 2592000, wholesale_min_qty: 5, price_label: null, vat_included: true, price_date: '2026-12-01' },
  { id: 2, brand: 'Bosch', model: 'GWS 060', sku: '06013756K0', name: 'Máy mài góc', unit: 'Cái', price_retail: 1080000, price_wholesale: null, wholesale_min_qty: null, price_label: null, vat_included: true, price_date: '2026-12-01' },
  { id: 3, brand: 'Makita', model: 'DHP453Z', sku: 'DHP453Z', name: 'Máy khoan pin', unit: 'Cái', price_retail: 1620000, price_wholesale: null, wholesale_min_qty: null, price_label: null, vat_included: true, price_date: '2026-11-20' },
  { id: 4, brand: 'Irwin', model: 'IW-13', sku: '', name: 'Bộ mũi khoan sắt', unit: 'Bộ', price_retail: null, price_wholesale: null, wholesale_min_qty: null, price_label: 'Liên hệ', vat_included: null, price_date: null },
].map((item) => ({ ...item, is_active: true, search_text: lower(`${item.brand} ${item.model} ${item.sku} ${item.name}`) }));

const listRow = (q) => ({
  id: q.id, quotation_no: q.quotation_no, quotation_date: q.quotation_date, customer_name: q.customer_name,
  contact_name: q.contact_name, phone: q.phone, total: q.total, status: q.status, prepared_by: q.prepared_by,
  prepared_by_name: q.prepared_by_name, created_at: q.created_at, updated_at: q.updated_at,
  can_edit: q.prepared_by === STAFF_ID || role === 'admin',
});

function listQuotations(args) {
  const companyCode = args.p_company_code === 'minh_tam' ? 'minh_tam' : 'minh_triet';
  const search = lower(String(args.p_search ?? '').trim());
  const phoneLike = /^[0-9 .()+-]+$/.test(String(args.p_search ?? '').trim());
  const searchDigits = phoneLike ? digits(args.p_search) : '';
  let rows = quotations.filter((q) => !q.deleted_at && q.company_code === companyCode)
    .filter((q) => !search
      || lower([q.quotation_no, q.customer_name, q.contact_name, q.phone, q.tax_code, q.prepared_by_name].join(' ')).includes(search)
      || (searchDigits.length >= 3 && digits(q.phone).includes(searchDigits))
      || q.quotation_items.some((item) => lower([item.product_code, item.product_name, item.description, item.brand].join(' ')).includes(search)))
    .filter((q) => !args.p_status || q.status === args.p_status)
    .filter((q) => !args.p_from || q.quotation_date >= args.p_from)
    .filter((q) => !args.p_to || q.quotation_date <= args.p_to)
    .filter((q) => !args.p_mine || q.prepared_by === STAFF_ID);
  const key = ['created_at', 'quotation_date', 'total', 'quotation_no', 'customer_name'].includes(args.p_sort) ? args.p_sort : 'created_at';
  const value = (q) => (key === 'customer_name' ? lower(q.customer_name) : q[key]);
  rows = [...rows].sort((a, b) => {
    const order = value(a) < value(b) ? -1 : value(a) > value(b) ? 1 : 0;
    return (args.p_desc === false ? order : -order) || (a.created_at < b.created_at ? 1 : -1);
  });
  const total = rows.length;
  return rows.slice(args.p_offset || 0, (args.p_offset || 0) + (args.p_limit || 50)).map((q) => ({ ...listRow(q), total_count: total }));
}

function saveQuotation({ p_payload: payload }) {
  const existing = payload.id ? quotations.find((q) => q.id === payload.id && !q.deleted_at) : null;
  if (payload.id && !existing) return fail('P0002', 'Không tìm thấy báo giá (có thể đã bị xóa).');
  let customerId = payload.customer_id || null;
  if (!customerId && payload.customer_name?.trim()) {
    const customer = { id: uuid(), name: payload.customer_name.trim(), contact_name: payload.contact_name, phone: payload.phone, email: payload.email, address: payload.address, tax_code: payload.tax_code, deleted_at: null, updated_at: nowIso() };
    customers.unshift(customer);
    customerId = customer.id;
  }
  const id = existing?.id || uuid();
  counter += 1;
  const date = payload.quotation_date || isoDay(0);
  const companyCode = existing?.company_code || (payload.company_code === 'minh_tam' ? 'minh_tam' : 'minh_triet');
  const prefix = companyCode === 'minh_tam' ? 'BGMT' : 'BG';
  const record = {
    ...(existing || { created_at: nowIso(), prepared_by: STAFF_ID, quotation_no: `${prefix}-${date.replaceAll('-', '')}-${String(counter).padStart(4, '0')}` }),
    ...payload, id, company_code: companyCode, customer_id: customerId, quotation_no: existing?.quotation_no || `${prefix}-${date.replaceAll('-', '')}-${String(counter).padStart(4, '0')}`,
    updated_at: nowIso(), deleted_at: null,
  };
  delete record.items;
  record.quotation_items = payload.items.map((item) => ({ ...item, id: uuid(), quotation_id: id }));
  const subtotal = record.quotation_items.reduce((sum, item) => sum + item.quantity * item.unit_price, 0);
  record.total = subtotal;
  if (existing) Object.assign(existing, record); else quotations.unshift(record);
  return { data: { id, company_code: companyCode, quotation_no: record.quotation_no, quotation_date: record.quotation_date, status: record.status, updated_at: record.updated_at, customer_id: customerId }, error: null };
}

globalThis.__quotationRpc = async (name, args = {}) => {
  await delay();
  if (name === 'list_quotations') return { data: listQuotations(args), error: null };
  if (name === 'quotation_stats') {
    const companyCode = args.p_company_code === 'minh_tam' ? 'minh_tam' : 'minh_triet';
    const rows = quotations.filter((q) => !q.deleted_at && q.company_code === companyCode && (!args.p_mine || q.prepared_by === STAFF_ID));
    const monthStart = `${isoDay(0).slice(0, 7)}-01`;
    const count = (status) => rows.filter((q) => q.status === status).length;
    const month = rows.filter((q) => q.quotation_date >= monthStart && q.status !== 'cancelled');
    return { data: {
      total: rows.length, draft: count('draft'), created: count('created'), sent: count('sent'), confirmed: count('confirmed'), cancelled: count('cancelled'),
      month_count: month.length, month_value: month.reduce((sum, q) => sum + q.total, 0),
      month_confirmed_value: month.filter((q) => q.status === 'confirmed').reduce((sum, q) => sum + q.total, 0),
    }, error: null };
  }
  if (name === 'search_quotation_customers') {
    const search = lower(String(args.p_search ?? '').trim());
    const active = customers.filter((c) => !c.deleted_at).sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
    if (!search) return { data: active.slice(0, 8), error: null };
    const phoneDigits = /^[0-9 .()+-]+$/.test(search) ? digits(search) : '';
    return { data: active.filter((c) => lower([c.name, c.contact_name, c.phone, c.tax_code].join(' ')).includes(search)
      || (phoneDigits.length >= 3 && digits(c.phone).includes(phoneDigits)))
      .sort((a, b) => Number(lower(b.name).startsWith(search)) - Number(lower(a.name).startsWith(search))).slice(0, 8), error: null };
  }
  if (name === 'save_quotation_v2') return saveQuotation(args);
  if (name === 'set_quotation_status') {
    const q = quotations.find((row) => row.id === args.p_id);
    if (!q) return fail('P0002', 'Không tìm thấy báo giá.');
    Object.assign(q, { status: args.p_status, updated_at: nowIso() });
    return { data: { id: q.id, status: q.status, updated_at: q.updated_at }, error: null };
  }
  if (name === 'delete_quotation_draft') {
    const q = quotations.find((row) => row.id === args.p_id);
    if (q) q.deleted_at = nowIso();
    return { data: null, error: null };
  }
  if (name === 'price_list_brands') {
    return { data: [...new Set(priceItems.map((item) => item.brand))].map((brand) => ({ brand, item_count: 1, latest_price_date: null })), error: null };
  }
  if (name === 'price_list_user_create') {
    const row = { ...args.p_item, id: priceItems.length + 1, is_active: true };
    priceItems.push(row);
    return { data: row, error: null };
  }
  return fail('PGRST202', `RPC ${name} không được giả lập trong preview.`);
};

globalThis.__quotationTable = async (args) => {
  await delay();
  const eq = (key) => args.filters.find(([op, field]) => op === 'eq' && field === key)?.[2];
  if (args.table === 'quotations') {
    const row = quotations.find((q) => q.id === eq('id') && !q.deleted_at);
    return row ? { data: structuredClone(row), error: null } : fail('PGRST116', 'Không tìm thấy báo giá.');
  }
  if (args.table === 'quotation_audit_log') return { data: [], error: null };
  if (args.table === 'price_list_items') {
    const tokens = args.filters.filter(([op]) => op === 'ilike').map(([, , pattern]) => lower(pattern.slice(1, -1).replace(/\\(.)/g, '$1')));
    const rows = priceItems.filter((item) => item.is_active && tokens.every((token) => item.search_text.includes(token)));
    return { data: rows.slice(0, args.limit || rows.length), count: rows.length, error: null };
  }
  return { data: [], error: null };
};

const link = { marginRight: 16, color: 'inherit' };

createRoot(document.getElementById('root')).render(
  <HelmetProvider>
    <BrowserRouter>
      <AuthContext.Provider value={auth}>
        <p style={{ margin: 0, padding: '8px 24px', fontSize: 12, color: '#64748b' }}>
          Môi trường kiểm thử cục bộ · dữ liệu giả lập trong bộ nhớ · không kết nối database thật · vai trò: {role}
          {' · '}<NavLink to="/bao-gia-minh-triet" end style={link}>/bao-gia-minh-triet</NavLink>
          <NavLink to="/bao-gia-minh-triet/tao-moi" style={link}>/bao-gia-minh-triet/tao-moi</NavLink>
          <NavLink to="/bao-gia-minh-tam" end style={link}>/bao-gia-minh-tam</NavLink>
          <NavLink to="/bao-gia-minh-tam/tao-moi" style={link}>/bao-gia-minh-tam/tao-moi</NavLink>
        </p>
        <Routes>
          <Route path="/bao-gia-minh-triet" element={<QuotationList />} />
          <Route path="/bao-gia-minh-triet/tao-moi" element={<Quotation />} />
          <Route path="/bao-gia-minh-triet/:id/chinh-sua" element={<Quotation />} />
          <Route path="/bao-gia-minh-tam" element={<QuotationList companyCode="minh_tam" />} />
          <Route path="/bao-gia-minh-tam/tao-moi" element={<Quotation companyCode="minh_tam" />} />
          <Route path="/bao-gia-minh-tam/:id/chinh-sua" element={<Quotation companyCode="minh_tam" />} />
        </Routes>
        <ToastContainer />
      </AuthContext.Provider>
    </BrowserRouter>
  </HelmetProvider>,
);
