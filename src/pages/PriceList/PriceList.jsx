import { useCallback, useEffect, useMemo, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { toast } from 'react-toastify';
import { FaMagnifyingGlass, FaXmark, FaRotateRight, FaChevronLeft, FaChevronRight, FaPen, FaGear, FaPlus } from 'react-icons/fa6';
import { useAuth } from '../../hooks/useAuth.js';
import {
  createUserPriceItem, getLastSync, getPriceBrands, searchPriceList, PRICE_LIST_PAGE_SIZE,
} from '../../services/priceListService.js';
import { buildQuickAddPrefill } from '../../utils/priceListSuggestions.js';
import { formatDateTime, formatNumber } from '../../utils/formatters.js';
import { formatPrice, loadPriceVatRate, PRICE_VAT_RATES, retailText, savePriceVatRate, writeClipboard } from '../../utils/priceListCopy.js';
import { splitBrands } from '../../utils/priceListBrands.js';
import BrandMenu from './BrandMenu.jsx';
import CopyMenu from './CopyMenu.jsx';
import PriceItemDialog from './PriceItemDialog.jsx';
import styles from './PriceList.module.css';

const SEARCH_DEBOUNCE_MS = 300;

function formatPriceDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '—';
}

export default function PriceList() {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [brand, setBrand] = useState('');
  const [page, setPage] = useState(1);
  const [response, setResponse] = useState({ key: null, data: { items: [], total: 0 }, error: '' });
  const [brands, setBrands] = useState([]);
  const [lastSync, setLastSync] = useState(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [vatRate, setVatRate] = useState(loadPriceVatRate);
  const [openMenuId, setOpenMenuId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  // Quick add: the dialog's prefill while it is open (null when closed).
  const [adding, setAdding] = useState(null);
  const { profile } = useAuth();
  const isAdmin = profile?.role === 'admin' && profile?.status !== 'suspended';
  // Any active account may add a NEW code (price_list_user_create); editing stays admin-only.
  const canAdd = Boolean(profile) && profile.status !== 'suspended';
  const openAdd = () => {
    setOpenMenuId(null);
    setAdding(buildQuickAddPrefill({ query: search, brand }));
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(query.trim());
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    let active = true;
    Promise.all([getPriceBrands(), getLastSync()]).then(([brandResult, syncResult]) => {
      if (!active) return;
      if (!brandResult.error) setBrands(brandResult.data);
      if (!syncResult.error) setLastSync(syncResult.data);
    });
    return () => { active = false; };
  }, [reloadToken]);

  // Loading/error are derived from which request the latest response belongs to,
  // so stale responses are ignored and previous rows stay visible (dimmed) while loading.
  const requestKey = `${search}\u0000${brand}\u0000${page}\u0000${reloadToken}`;
  const loading = response.key !== requestKey;
  const error = response.key === requestKey ? response.error : '';
  const result = response.data;

  useEffect(() => {
    let active = true;
    searchPriceList({ q: search, brand, page }).then((next) => {
      if (!active) return;
      setResponse((current) => ({
        key: requestKey,
        data: next.error ? current.data : next.data,
        error: next.error || '',
      }));
    });
    return () => { active = false; };
  }, [search, brand, page, requestKey]);

  const selectBrand = (value) => {
    setBrand(value);
    setPage(1);
  };

  const chooseVatRate = (rate) => setVatRate(savePriceVatRate(rate));
  const closeMenu = useCallback(() => setOpenMenuId(null), []);

  const copy = useCallback(async (text, message) => {
    if (await writeClipboard(text)) toast.success(message);
    else toast.error('Không chép được. Hãy thử lại.');
  }, []);

  const totalAll = brands.reduce((sum, item) => sum + item.item_count, 0);
  const { featured: featuredBrands, others: otherBrands } = useMemo(() => splitBrands(brands), [brands]);
  const pageCount = Math.max(1, Math.ceil(result.total / PRICE_LIST_PAGE_SIZE));
  const firstIndex = result.total === 0 ? 0 : (page - 1) * PRICE_LIST_PAGE_SIZE + 1;
  const lastIndex = Math.min(page * PRICE_LIST_PAGE_SIZE, result.total);

  return (
    <div className={styles.page}>
      <Helmet><title>Bảng giá — ZepLao Tools Suite</title></Helmet>

      <header className={styles.hero}>
        <div>
          <span className={styles.eyebrow}>Tra cứu nội bộ</span>
          <h1>Bảng giá</h1>
          <p className={styles.meta}>
            {lastSync?.finished_at
              ? <>Cập nhật lần cuối: <strong>{formatDateTime(lastSync.finished_at)}</strong></>
              : 'Chưa có lần đồng bộ nào.'}
            {totalAll > 0 && <> · {formatNumber(totalAll)} mã · {brands.length} hãng</>}
          </p>
        </div>
        {(canAdd || isAdmin) && (
          <div className={styles.heroActions}>
            {canAdd && (
              <button type="button" className={`${styles.button} ${styles.primaryButton}`} onClick={openAdd}>
                <FaPlus aria-hidden="true" /> Thêm mã
              </button>
            )}
            {isAdmin && (
              <Link to="/admin/bang-gia" className={styles.button}>
                <FaGear aria-hidden="true" /> Quản trị bảng giá
              </Link>
            )}
          </div>
        )}
      </header>

      <section className={styles.toolbar} aria-label="Bộ lọc">
        <label className={styles.search}>
          <FaMagnifyingGlass aria-hidden="true" />
          <span className={styles.srOnly}>Tìm sản phẩm</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Tìm model, tên, mã hàng… (gõ không dấu được)"
            autoComplete="off"
          />
          {query && (
            <button type="button" className={styles.clear} onClick={() => setQuery('')} aria-label="Xóa từ khóa">
              <FaXmark aria-hidden="true" />
            </button>
          )}
        </label>

        <div className={styles.chips} role="group" aria-label="Lọc theo hãng">
          <button type="button" className={styles.chip} aria-pressed={brand === ''} onClick={() => selectBrand('')}>
            Tất cả{totalAll > 0 && <span>{formatNumber(totalAll)}</span>}
          </button>
          {featuredBrands.map((item) => (
            <button
              key={item.brand}
              type="button"
              className={styles.chip}
              aria-pressed={brand === item.brand}
              onClick={() => selectBrand(item.brand)}
            >
              {item.brand}<span>{formatNumber(item.item_count)}</span>
            </button>
          ))}
          <BrandMenu brands={otherBrands} selected={brand} onSelect={selectBrand} />
        </div>

        <div className={styles.vatRates} role="group" aria-label="Thuế suất để tính giá chưa VAT">
          <span>Giá chưa VAT tính theo</span>
          {PRICE_VAT_RATES.map((rate) => (
            <button
              key={rate}
              type="button"
              className={styles.chip}
              aria-pressed={vatRate === rate}
              onClick={() => chooseVatRate(rate)}
            >
              VAT {rate}%
            </button>
          ))}
        </div>
      </section>

      <p className={styles.count} aria-live="polite">
        {loading ? 'Đang tải…' : result.total > 0
          ? `${formatNumber(firstIndex)}–${formatNumber(lastIndex)} / ${formatNumber(result.total)} kết quả`
          : ''}
      </p>

      {error ? (
        <div className={styles.state} role="alert">
          <p>{error}</p>
          <button type="button" className={styles.button} onClick={() => setReloadToken((token) => token + 1)}>
            <FaRotateRight aria-hidden="true" /> Thử lại
          </button>
        </div>
      ) : !loading && result.items.length === 0 ? (
        <div className={styles.state}>
          <p>{search || brand ? 'Không tìm thấy sản phẩm phù hợp.' : 'Bảng giá chưa có dữ liệu.'}</p>
          {canAdd && (search || brand) && (
            <button type="button" className={`${styles.button} ${styles.primaryButton} ${styles.addMissing}`} onClick={openAdd}>
              <FaPlus aria-hidden="true" /> {search ? `Thêm "${search}" vào bảng giá` : 'Thêm mã mới vào bảng giá'}
            </button>
          )}
        </div>
      ) : (
        <div className={styles.tableWrap} aria-busy={loading}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Hãng</th>
                <th scope="col">Model</th>
                <th scope="col">Tên sản phẩm</th>
                <th scope="col">ĐVT</th>
                <th scope="col" className={styles.num}>Giá lẻ</th>
                <th scope="col" className={styles.num}>Giá sỉ</th>
                <th scope="col">Ngày giá</th>
                <th scope="col">Ghi chú</th>
                <th scope="col"><span className={styles.srOnly}>Thao tác</span></th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((item) => (
                <tr key={item.id}>
                  <td data-label="Hãng" className={styles.brand}>{item.brand}</td>
                  <td data-label="Model" className={styles.model}>
                    <div>
                      <strong>{item.model}</strong>
                      {item.sku && <span className={styles.sku}>{item.sku}</span>}
                    </div>
                  </td>
                  <td data-label="Tên" className={styles.name}>{item.name}</td>
                  <td data-label="ĐVT">{item.unit || '—'}</td>
                  <td data-label="Giá lẻ" className={styles.num}>
                    <div>
                      <span className={item.price_retail == null ? styles.contact : styles.price}>{retailText(item)}</span>
                      {item.vat_included === true && <span className={styles.vat}>Đã gồm VAT</span>}
                    </div>
                  </td>
                  <td data-label="Giá sỉ" className={styles.num}>
                    {item.price_wholesale != null
                      ? <div>{formatPrice(item.price_wholesale)}{item.wholesale_min_qty && <span className={styles.sub}>từ {formatNumber(item.wholesale_min_qty)}</span>}</div>
                      : '—'}
                  </td>
                  <td data-label="Ngày giá">{formatPriceDate(item.price_date)}</td>
                  <td data-label="Ghi chú" className={styles.note}>{item.note || '—'}</td>
                  <td className={styles.actions}>
                    <CopyMenu
                      item={item}
                      rate={vatRate}
                      open={openMenuId === item.id}
                      onOpen={() => setOpenMenuId(item.id)}
                      onClose={closeMenu}
                      onCopy={copy}
                    />
                    {isAdmin && (
                      <button
                        type="button"
                        className={styles.iconButton}
                        onClick={() => { setOpenMenuId(null); setEditingId(item.id); }}
                        aria-label={`Sửa giá ${item.model}`}
                      >
                        <FaPen aria-hidden="true" /> Sửa
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!error && result.total > PRICE_LIST_PAGE_SIZE && (
        <nav className={styles.pager} aria-label="Phân trang">
          <button type="button" className={styles.button} disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}>
            <FaChevronLeft aria-hidden="true" /> Trước
          </button>
          <span>Trang {formatNumber(page)} / {formatNumber(pageCount)}</span>
          <button type="button" className={styles.button} disabled={page >= pageCount || loading} onClick={() => setPage((value) => value + 1)}>
            Sau <FaChevronRight aria-hidden="true" />
          </button>
        </nav>
      )}

      {editingId && (
        <PriceItemDialog
          itemId={editingId}
          onClose={() => setEditingId(null)}
          onSaved={() => { setEditingId(null); setReloadToken((token) => token + 1); }}
        />
      )}

      {adding && (
        <PriceItemDialog
          itemId={null}
          prefill={adding}
          loadBrands={getPriceBrands}
          saveItem={(_id, _token, item) => createUserPriceItem(item)}
          submitLabel="Thêm vào bảng giá"
          onClose={() => setAdding(null)}
          onSaved={() => { setAdding(null); setReloadToken((token) => token + 1); }}
        />
      )}
    </div>
  );
}
