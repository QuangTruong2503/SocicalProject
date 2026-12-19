import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { FaRotateRight } from 'react-icons/fa6';
import Dialog from '../../components/dialog/Dialog.jsx';
import MoneyInput from '../../components/quotation/MoneyInput.jsx';
import { getAdminPriceBrands, getPriceItem, savePriceItem } from '../../services/priceListAdminService.js';
import { emptyPriceItem, priceItemToForm, priceKeyChanged, validatePriceItem } from '../../utils/priceListAdmin.js';
import styles from './PriceAdmin.module.css';

/**
 * Add (itemId null) or edit one price list row. Used by /admin/bang-gia and, for admins, /bang-gia.
 * The row is re-read on open so the save carries its latest updated_at (optimistic lock).
 *
 * The "Đề xuất giá" tab reuses it: `prefill` overrides form fields after loading, `saveItem`
 * replaces savePriceItem (same signature and result), `intro` is shown above the form.
 * Quick add for any active user (quotations, /bang-gia) passes `loadBrands={getPriceBrands}`:
 * the default admin_price_list_brands RPC is admin-only (42501 for everyone else).
 */
export default function PriceItemDialog({
  itemId = null, initialBrand = '', prefill = null, saveItem = savePriceItem, loadBrands = getAdminPriceBrands, intro = null,
  submitLabel = '', onClose, onSaved,
}) {
  const id = useId();
  const [reload, setReload] = useState(0);
  const requestKey = itemId ? `${itemId}:${reload}` : 'new';
  const [state, setState] = useState(() => ({
    key: itemId ? null : 'new', form: { ...emptyPriceItem(initialBrand), ...prefill }, original: null, token: null, error: '',
  }));
  const prefillRef = useRef(prefill);
  const loadBrandsRef = useRef(loadBrands);
  const [brands, setBrands] = useState([]);
  const [fieldErrors, setFieldErrors] = useState({});
  const [saveError, setSaveError] = useState(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const loading = state.key !== requestKey;

  useEffect(() => {
    let active = true;
    // Both getAdminPriceBrands and getPriceBrands return rows with `.brand`.
    loadBrandsRef.current().then((result) => {
      if (active && !result.error) setBrands(result.data.map((row) => row.brand));
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!itemId) return undefined;
    let active = true;
    getPriceItem(itemId).then((result) => {
      if (!active) return;
      setFieldErrors({});
      setSaveError(null);
      setState(result.error
        ? { key: requestKey, form: emptyPriceItem(), original: null, token: null, error: result.error }
        : { key: requestKey, form: { ...priceItemToForm(result.data), ...prefillRef.current }, original: result.data, token: result.data.updated_at, error: '' });
    });
    return () => { active = false; };
  }, [itemId, requestKey]);

  const { form, original } = state;
  const set = (field) => (value) => {
    setState((current) => ({ ...current, form: { ...current.form, [field]: value } }));
    setFieldErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
  };
  const onText = (field) => (event) => set(field)(event.target.value);
  const onCheck = (field) => (event) => set(field)(event.target.checked);

  async function submit(event) {
    event.preventDefault();
    if (lock.current || loading || state.error) return;
    const { errors, item } = validatePriceItem(form);
    setFieldErrors(errors);
    if (!item) {
      setSaveError({ message: 'Kiểm tra lại các ô được đánh dấu.' });
      return;
    }
    lock.current = true;
    setBusy(true);
    setSaveError(null);
    try {
      const result = await saveItem(itemId, state.token, item);
      if (result.error) {
        setSaveError({ message: result.error, conflict: result.code === '40001' });
        return;
      }
      toast.success(itemId ? `Đã lưu ${result.data.brand} ${result.data.model}.` : `Đã thêm ${result.data.brand} ${result.data.model}.`);
      onSaved?.(result.data);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const field = (name) => ({
    id: `${id}-${name}`,
    'aria-invalid': fieldErrors[name] ? true : undefined,
    'aria-describedby': fieldErrors[name] ? `${id}-${name}-error` : undefined,
    disabled: busy,
  });
  const error = (name) => fieldErrors[name] && <span id={`${id}-${name}-error`} className={styles.fieldError}>{fieldErrors[name]}</span>;
  const keyChanged = priceKeyChanged(original, form);
  const title = itemId ? `Sửa giá${original ? ` · ${original.brand} ${original.model}` : ''}` : 'Thêm mã vào bảng giá';

  return (
    <Dialog title={title} onClose={onClose} busy={busy} variant="wide">
      {state.error ? (
        <div className={styles.banner} role="alert">
          <p>{state.error}</p>
          <button type="button" className={styles.button} onClick={() => setReload((value) => value + 1)}>
            <FaRotateRight aria-hidden="true" /> Thử lại
          </button>
        </div>
      ) : loading ? (
        <p className={styles.muted} aria-live="polite">Đang tải dữ liệu mới nhất…</p>
      ) : (
        <form className={styles.form} onSubmit={submit} noValidate>
          {intro}
          <div className={styles.notice}>
            {itemId
              ? original?.is_manual
                ? 'Dòng này đang ở chế độ Nhập tay: đồng bộ CSV không ghi đè.'
                : 'Sau khi lưu, dòng này được đánh dấu Nhập tay: đồng bộ CSV sẽ không ghi đè nữa (bỏ đánh dấu bằng "Theo lại CSV").'
              : 'Mã thêm trên web được đánh dấu Nhập tay: đồng bộ CSV không ghi đè và không ngưng bán.'}
          </div>

          <div className={styles.grid3}>
            <label className={styles.field} htmlFor={`${id}-brand`}>
              <span>Hãng *</span>
              <input {...field('brand')} list={`${id}-brands`} value={form.brand} onChange={onText('brand')} autoComplete="off" maxLength={60} data-dialog-initial />
              <datalist id={`${id}-brands`}>{brands.map((brand) => <option key={brand} value={brand} />)}</datalist>
              {error('brand')}
            </label>
            <label className={styles.field} htmlFor={`${id}-model`}>
              <span>Model *</span>
              <input {...field('model')} value={form.model} onChange={onText('model')} autoComplete="off" maxLength={120} />
              {error('model')}
            </label>
            <label className={styles.field} htmlFor={`${id}-sku`}>
              <span>Mã hàng</span>
              <input {...field('sku')} value={form.sku} onChange={onText('sku')} autoComplete="off" maxLength={60} placeholder="Không bắt buộc" />
              {error('sku')}
            </label>
          </div>
          {keyChanged && (
            <p className={styles.warning} role="status">
              Bạn đang đổi hãng / mã hàng (hoặc model khi không có mã hàng). Đồng bộ CSV khớp dòng theo khóa này,
              nên lần sync sau có thể thêm lại dòng cũ từ CSV.
            </p>
          )}

          <label className={styles.field} htmlFor={`${id}-name`}>
            <span>Tên sản phẩm *</span>
            <input {...field('name')} value={form.name} onChange={onText('name')} autoComplete="off" maxLength={300} />
            {error('name')}
          </label>

          <div className={styles.grid3}>
            <label className={styles.field} htmlFor={`${id}-unit`}>
              <span>ĐVT</span>
              <input {...field('unit')} value={form.unit} onChange={onText('unit')} autoComplete="off" maxLength={30} />
              {error('unit')}
            </label>
            <label className={styles.field} htmlFor={`${id}-priceDate`}>
              <span>Ngày giá</span>
              <input {...field('priceDate')} type="date" value={form.priceDate} onChange={onText('priceDate')} />
              {error('priceDate')}
            </label>
            <label className={styles.check}>
              <input type="checkbox" checked={form.vatIncluded} onChange={onCheck('vatIncluded')} disabled={busy} />
              Giá đã gồm VAT
            </label>
          </div>

          <fieldset className={styles.priceBox}>
            <legend>Giá lẻ</legend>
            <div className={styles.grid2}>
              {form.contactOnly ? (
                <label className={styles.field} htmlFor={`${id}-priceLabel`}>
                  <span>Hiển thị thay cho giá</span>
                  <input {...field('priceLabel')} value={form.priceLabel} onChange={onText('priceLabel')} maxLength={60} placeholder="Liên hệ" />
                  {error('priceLabel')}
                </label>
              ) : (
                <label className={styles.field} htmlFor={`${id}-priceRetail`}>
                  <span>Giá lẻ (₫) *</span>
                  <MoneyInput {...field('priceRetail')} value={form.priceRetail} onChange={set('priceRetail')} />
                  {error('priceRetail')}
                </label>
              )}
              <label className={styles.check}>
                <input type="checkbox" checked={form.contactOnly} onChange={onCheck('contactOnly')} disabled={busy} />
                Chưa có giá (hiện "Liên hệ")
              </label>
            </div>
          </fieldset>

          <fieldset className={`${styles.priceBox} ${form.hasWholesale ? '' : styles.priceBoxCollapsed}`}>
            <legend>
              <label className={styles.check}>
                <input type="checkbox" checked={form.hasWholesale} onChange={onCheck('hasWholesale')} disabled={busy} />
                Có giá sỉ
              </label>
            </legend>
            {form.hasWholesale && (
              <div className={styles.grid2}>
                <label className={styles.field} htmlFor={`${id}-priceWholesale`}>
                  <span>Giá sỉ (₫) *</span>
                  <MoneyInput {...field('priceWholesale')} value={form.priceWholesale} onChange={set('priceWholesale')} />
                  {error('priceWholesale')}
                </label>
                <label className={styles.field} htmlFor={`${id}-wholesaleMinQty`}>
                  <span>Từ số lượng</span>
                  <input {...field('wholesaleMinQty')} inputMode="numeric" value={form.wholesaleMinQty} onChange={onText('wholesaleMinQty')} placeholder="Không bắt buộc" />
                  {error('wholesaleMinQty')}
                </label>
              </div>
            )}
          </fieldset>

          <label className={styles.field} htmlFor={`${id}-note`}>
            <span>Ghi chú</span>
            <textarea {...field('note')} rows={2} value={form.note} onChange={onText('note')} maxLength={500} />
            {error('note')}
          </label>

          {saveError && (
            <div className={styles.banner} role="alert">
              <p>{saveError.message}</p>
              {saveError.conflict && (
                <button type="button" className={styles.button} onClick={() => setReload((value) => value + 1)} disabled={busy}>
                  <FaRotateRight aria-hidden="true" /> Tải lại (bỏ phần đang sửa)
                </button>
              )}
            </div>
          )}

          <div className={styles.dialogActions}>
            <button type="button" className={styles.button} onClick={onClose} disabled={busy}>Hủy</button>
            <button type="submit" className={`${styles.button} ${styles.primary}`} disabled={busy}>
              {busy ? 'Đang lưu…' : submitLabel || (itemId ? 'Lưu thay đổi' : 'Thêm mã')}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
