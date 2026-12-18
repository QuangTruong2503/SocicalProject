import { useCallback, useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import {
  FaArrowUpRightFromSquare, FaClockRotateLeft, FaEye, FaEyeSlash, FaMagnifyingGlass, FaPen, FaPlus, FaRotateLeft, FaRotateRight, FaXmark,
} from 'react-icons/fa6';
import ConfirmDialog from '../../components/dialog/ConfirmDialog.jsx';
import {
  adminSearchPriceItems, ADMIN_PRICE_PAGE_SIZE, getAdminPriceBrands, releasePriceItem, setPriceItemActive,
} from '../../services/priceListAdminService.js';
import { countOpenProposals } from '../../services/priceProposalsService.js';
import { formatDateTime, formatNumber } from '../../utils/formatters.js';
import { formatPrice, retailText } from '../../utils/priceListCopy.js';
import PriceItemDialog from '../PriceList/PriceItemDialog.jsx';
import PriceHistoryDrawer from '../PriceList/PriceHistoryDrawer.jsx';
import PriceProposalsPanel from '../PriceList/PriceProposalsPanel.jsx';
import { Pagination } from './AdminTableParts.jsx';
import adminStyles from './Admin.module.css';
import listStyles from '../PriceList/PriceList.module.css';
import styles from '../PriceList/PriceAdmin.module.css';

const SEARCH_DEBOUNCE_MS = 300;
const STATUS_LABELS = { all: 'Tất cả', active: 'Đang bán', inactive: 'Ngưng bán', manual: 'Nhập tay' };
/** ?tab=de-xuat opens the proposals tab (linkable from the NoiBo summary). */
const PROPOSALS_TAB = 'de-xuat';

function formatPriceDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '—';
}

const itemLabel = (item) => `${item.brand} ${item.model}${item.sku ? ` [${item.sku}]` : ''}`;

export default function AdminPriceListPage() {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [brand, setBrand] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(0);
  const [reloadToken, setReloadToken] = useState(0);
  const [response, setResponse] = useState({ key: null, data: { items: [], total: 0 }, error: '' });
  const [brands, setBrands] = useState([]);
  const [editing, setEditing] = useState(null); // { id } or { id: null } for a new item
  const [historyItem, setHistoryItem] = useState(null);
  const [confirm, setConfirm] = useState(null); // { kind: 'deactivate' | 'release', item }
  const [busyId, setBusyId] = useState(null);
  const [params, setParams] = useSearchParams();
  const view = params.get('tab') === PROPOSALS_TAB ? 'proposals' : 'list';
  const [openProposals, setOpenProposals] = useState(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(query.trim());
      setPage(0);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    let active = true;
    getAdminPriceBrands().then((result) => {
      if (active && !result.error) setBrands(result.data);
    });
    return () => { active = false; };
  }, [reloadToken]);

  const requestKey = JSON.stringify([search, brand, status, page, reloadToken]);
  const loading = response.key !== requestKey;
  const error = response.key === requestKey ? response.error : '';
  const result = response.data;

  useEffect(() => {
    let active = true;
    adminSearchPriceItems({ q: search, brand, status, page: page + 1 }).then((next) => {
      if (!active) return;
      setResponse((current) => ({ key: requestKey, data: next.error ? current.data : next.data, error: next.error || '' }));
    });
    return () => { active = false; };
  }, [search, brand, status, page, requestKey]);

  useEffect(() => {
    let active = true;
    countOpenProposals().then((next) => {
      if (active && !next.error) setOpenProposals(next.data);
    });
    return () => { active = false; };
  }, [reloadToken]);

  const reload = useCallback(() => setReloadToken((value) => value + 1), []);
  const showView = (next) => {
    const nextParams = new URLSearchParams(params);
    if (next === 'proposals') nextParams.set('tab', PROPOSALS_TAB); else nextParams.delete('tab');
    setParams(nextParams, { replace: true });
  };
  const filter = (setter) => (value) => {
    setter(value);
    setPage(0);
  };

  const totals = brands.reduce((sum, row) => ({
    active: sum.active + row.active_count,
    inactive: sum.inactive + row.inactive_count,
    manual: sum.manual + row.manual_count,
  }), { active: 0, inactive: 0, manual: 0 });
  const statusCounts = { all: totals.active + totals.inactive, ...totals };

  async function runAction(item, request, success) {
    if (busyId) return;
    setBusyId(item.id);
    try {
      const outcome = await request();
      if (outcome.error) {
        toast.error(outcome.error);
        if (['40001', 'P0002'].includes(outcome.code)) reload();
        return;
      }
      toast.success(success);
      reload();
    } finally {
      setBusyId(null);
      setConfirm(null);
    }
  }

  const deactivate = (item) => runAction(item, () => setPriceItemActive(item.id, item.updated_at, false), `Đã ngưng bán ${itemLabel(item)}.`);
  const activate = (item) => runAction(item, () => setPriceItemActive(item.id, item.updated_at, true), `Đã mở bán lại ${itemLabel(item)}.`);
  const release = (item) => runAction(item, () => releasePriceItem(item.id, item.updated_at), `${itemLabel(item)} sẽ theo CSV từ lần đồng bộ sau.`);

  return (
    <>
      <Helmet><title>Quản trị · Bảng giá</title></Helmet>
      <header className={adminStyles.pageHeader}>
        <div><span>QUẢN TRỊ HỆ THỐNG</span><h1>BẢNG GIÁ</h1></div>
        <div className={adminStyles.headerActions}>
          <Link to="/bang-gia" className={adminStyles.actionButton}><FaArrowUpRightFromSquare aria-hidden="true" />Trang tra cứu</Link>
          {view === 'list' && (
            <button type="button" className={`${styles.button} ${styles.primary}`} onClick={() => setEditing({ id: null })}>
              <FaPlus aria-hidden="true" /> Thêm mã
            </button>
          )}
        </div>
      </header>

      <div className={styles.tabs} role="tablist" aria-label="Bảng giá">
        <button type="button" role="tab" className={styles.tab} aria-selected={view === 'list'} onClick={() => showView('list')}>Bảng giá</button>
        <button type="button" role="tab" className={styles.tab} aria-selected={view === 'proposals'} onClick={() => showView('proposals')}>
          Đề xuất giá{openProposals > 0 && <span>{formatNumber(openProposals)}</span>}
        </button>
      </div>

      {view === 'proposals' ? <PriceProposalsPanel onChanged={reload} /> : (
      <>

      <p className={styles.muted}>
        Mã sửa hoặc thêm ở đây được đánh dấu <strong>Nhập tay</strong>: đồng bộ CSV (Cap_Nhat_Bang_Gia.bat) không ghi đè và không ngưng bán.
        Bấm <strong>Theo lại CSV</strong> để lần đồng bộ sau cập nhật lại dòng đó từ file.
      </p>

      <section className={`${listStyles.toolbar} ${styles.adminToolbar}`} aria-label="Bộ lọc">
        <div className={styles.filters}>
          <label className={`${listStyles.search} ${styles.adminSearch}`}>
            <FaMagnifyingGlass aria-hidden="true" />
            <span className={listStyles.srOnly}>Tìm mã hàng</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Tìm model, tên, mã hàng…"
              autoComplete="off"
            />
            {query && (
              <button type="button" className={listStyles.clear} onClick={() => setQuery('')} aria-label="Xóa từ khóa">
                <FaXmark aria-hidden="true" />
              </button>
            )}
          </label>
          <select className={styles.select} value={brand} onChange={(event) => filter(setBrand)(event.target.value)} aria-label="Lọc theo hãng">
            <option value="">Tất cả hãng</option>
            {brands.map((row) => (
              <option key={row.brand} value={row.brand}>{row.brand} ({formatNumber(row.active_count + row.inactive_count)})</option>
            ))}
          </select>
        </div>
        <div className={listStyles.chips} role="group" aria-label="Lọc theo trạng thái">
          {Object.entries(STATUS_LABELS).map(([value, label]) => (
            <button key={value} type="button" className={listStyles.chip} aria-pressed={status === value} onClick={() => filter(setStatus)(value)}>
              {label}{brands.length > 0 && <span>{formatNumber(statusCounts[value])}</span>}
            </button>
          ))}
        </div>
      </section>

      <p className={listStyles.count} aria-live="polite">
        {loading ? 'Đang tải…' : result.total > 0 ? `${formatNumber(result.total)} mã` : ''}
      </p>

      {error ? (
        <div className={listStyles.state} role="alert">
          <p>{error}</p>
          <button type="button" className={styles.button} onClick={reload}><FaRotateRight aria-hidden="true" /> Thử lại</button>
        </div>
      ) : !loading && result.items.length === 0 ? (
        <div className={listStyles.state}><p>Không có mã nào phù hợp.</p></div>
      ) : (
        <div className={listStyles.tableWrap} aria-busy={loading}>
          <table className={listStyles.table}>
            <thead>
              <tr>
                <th scope="col">Hãng</th>
                <th scope="col">Model</th>
                <th scope="col">Tên sản phẩm</th>
                <th scope="col" className={listStyles.num}>Giá lẻ</th>
                <th scope="col" className={listStyles.num}>Giá sỉ</th>
                <th scope="col">Ngày giá</th>
                <th scope="col">Trạng thái</th>
                <th scope="col">Cập nhật</th>
                <th scope="col"><span className={listStyles.srOnly}>Thao tác</span></th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((item) => {
                const busy = busyId === item.id;
                return (
                  <tr key={item.id} className={item.is_active ? undefined : styles.inactive}>
                    <td data-label="Hãng" className={listStyles.brand}>{item.brand}</td>
                    <td data-label="Model" className={listStyles.model}>
                      <div>
                        <strong>{item.model}</strong>
                        {item.sku && <span className={listStyles.sku}>{item.sku}</span>}
                      </div>
                    </td>
                    <td data-label="Tên" className={listStyles.name}>{item.name}</td>
                    <td data-label="Giá lẻ" className={listStyles.num}>
                      <div>
                        <span className={item.price_retail == null ? listStyles.contact : listStyles.price}>{retailText(item)}</span>
                        {item.vat_included === true && <span className={listStyles.vat}>Đã gồm VAT</span>}
                      </div>
                    </td>
                    <td data-label="Giá sỉ" className={listStyles.num}>
                      {item.price_wholesale != null
                        ? <div>{formatPrice(item.price_wholesale)}{item.wholesale_min_qty && <span className={listStyles.sub}>từ {formatNumber(item.wholesale_min_qty)}</span>}</div>
                        : '—'}
                    </td>
                    <td data-label="Ngày giá">{formatPriceDate(item.price_date)}</td>
                    <td data-label="Trạng thái">
                      <div className={styles.statusCell}>
                        {item.is_active
                          ? <span className={styles.badge}>Đang bán</span>
                          : <span className={`${styles.badge} ${styles.badgeInactive}`}>Ngưng bán</span>}
                        {item.is_manual && <span className={`${styles.badge} ${styles.badgeManual}`} title="Đồng bộ CSV không ghi đè dòng này">Nhập tay</span>}
                      </div>
                    </td>
                    <td data-label="Cập nhật" className={styles.updated}>{formatDateTime(item.updated_at)}</td>
                    <td className={listStyles.actions}>
                      <div className={styles.rowActions}>
                        <button type="button" className={styles.small} onClick={() => setEditing({ id: item.id })} disabled={busy} aria-label={`Sửa ${itemLabel(item)}`}>
                          <FaPen aria-hidden="true" /> Sửa
                        </button>
                        <button type="button" className={styles.small} onClick={() => setHistoryItem(item)} aria-label={`Lịch sử ${itemLabel(item)}`}>
                          <FaClockRotateLeft aria-hidden="true" /> Lịch sử
                        </button>
                        {item.is_active ? (
                          <button type="button" className={styles.small} onClick={() => setConfirm({ kind: 'deactivate', item })} disabled={busy} aria-label={`Ngưng bán ${itemLabel(item)}`}>
                            <FaEyeSlash aria-hidden="true" /> Ngưng bán
                          </button>
                        ) : (
                          <button type="button" className={styles.small} onClick={() => activate(item)} disabled={busy} aria-label={`Mở bán ${itemLabel(item)}`}>
                            <FaEye aria-hidden="true" /> Mở bán
                          </button>
                        )}
                        {item.is_manual && (
                          <button type="button" className={styles.small} onClick={() => setConfirm({ kind: 'release', item })} disabled={busy} aria-label={`Theo lại CSV ${itemLabel(item)}`}>
                            <FaRotateLeft aria-hidden="true" /> Theo lại CSV
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {!error && (
        <Pagination page={page} pageSize={ADMIN_PRICE_PAGE_SIZE} totalCount={result.total} disabled={loading} onPageChange={setPage} />
      )}
      </>
      )}

      {editing && (
        <PriceItemDialog
          itemId={editing.id}
          initialBrand={brand}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
        />
      )}
      {historyItem && <PriceHistoryDrawer item={historyItem} onClose={() => setHistoryItem(null)} />}
      {confirm?.kind === 'deactivate' && (
        <ConfirmDialog
          title="Ngưng bán mã này?"
          message={`${itemLabel(confirm.item)} sẽ ẩn khỏi trang Bảng giá và được đánh dấu Nhập tay, nên đồng bộ CSV không tự mở bán lại. Có thể mở bán lại bất cứ lúc nào.`}
          confirmLabel="Ngưng bán"
          danger
          busy={busyId === confirm.item.id}
          onConfirm={() => deactivate(confirm.item)}
          onCancel={() => setConfirm(null)}
        />
      )}
      {confirm?.kind === 'release' && (
        <ConfirmDialog
          title="Theo lại CSV?"
          message={`Bỏ đánh dấu Nhập tay của ${itemLabel(confirm.item)}. Lần đồng bộ CSV sau sẽ ghi đè giá và trạng thái theo file; nếu mã không có trong file thì sẽ bị ngưng bán.`}
          confirmLabel="Theo lại CSV"
          busy={busyId === confirm.item.id}
          onConfirm={() => release(confirm.item)}
          onCancel={() => setConfirm(null)}
        />
      )}
    </>
  );
}
