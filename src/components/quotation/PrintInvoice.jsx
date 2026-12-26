import { forwardRef, useRef } from 'react';
import dayjs from 'dayjs';
import { FaEnvelope, FaGlobe, FaLocationDot, FaPhone } from 'react-icons/fa6';
import { formatCurrency } from '../../utils/numberFormat.js';
import { buildSummaryRows, itemVatRate, TERM_LABELS } from '../../utils/quotation.js';
import styles from '../../pages/Quotation/Quotation.module.css';
import { getQuotationCompany } from '../../data/quotationCompany.js';
import productStyles from '../../pages/Quotation/QuotationProduct.module.css';

function setRef(ref, value) {
  if (typeof ref === 'function') ref(value);
  else if (ref && typeof ref === 'object') ref.current = value;
}

const DRAFT_NUMBER_LABEL = 'BẢN NHÁP (chưa cấp số)';

function computeValidUntil(quotation) {
  const match = String(quotation.terms?.validity || '').match(/(\d+)\s*ngày/i);
  if (!match || !dayjs(quotation.quotation_date).isValid()) return null;
  const days = Number(match[1]);
  return { date: dayjs(quotation.quotation_date).add(days, 'day').format('DD/MM/YYYY'), days };
}

const formatSignedCurrency = (value) => (value < 0 ? `-${formatCurrency(Math.abs(value))}` : formatCurrency(value));

const PrintInvoice = forwardRef(function PrintInvoice({
  quotation, summary, companyCode, preview = false,
  stamp, stampPosition, stampEditable = false, onStampDrag, onStampDragEnd,
}, ref) {
  const containerRef = useRef(null);
  const footerRef = useRef(null);
  const draggingRef = useRef(false);
  const company = getQuotationCompany(companyCode || quotation?.company_code || 'minh_triet');

  const handlePointerDown = (event) => {
    if (!stampEditable) return;
    event.preventDefault();
    draggingRef.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event) => {
    if (!draggingRef.current || !footerRef.current) return;
    const rect = footerRef.current.getBoundingClientRect();
    const x = Math.min(150, Math.max(-50, ((event.clientX - rect.left) / rect.width) * 100));
    const y = Math.min(400, Math.max(-200, ((event.clientY - rect.top) / rect.height) * 100));
    onStampDrag?.({ x, y });
  };

  const handlePointerUp = (event) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    onStampDragEnd?.();
  };

  const validUntil = computeValidUntil(quotation);
  const quotationDate = dayjs(quotation.quotation_date);
  const quotationDateText = quotationDate.isValid() ? quotationDate.format('DD/MM/YYYY') : '—';
  const quotationNumber = quotation.quotation_no || DRAFT_NUMBER_LABEL;
  const perItemVat = summary.vatMode === 'per_item';
  const labelSpan = perItemVat ? 7 : 6;
  // Same rows as the PDF and Excel exports; quotation.note is internal and never printed.
  const summaryRows = buildSummaryRows(quotation, summary);

  return <div
    ref={(node) => { containerRef.current = node; setRef(ref, node); }}
    className={`${styles.printSheet} ${preview ? styles.previewSheet : ''}`}
    data-company={company.code}
  >
    <header className={styles.invoiceHeader}>
      <div className={styles.invoiceHeaderLeft}>
        <img className={styles.invoiceLogo} src={company.logo} alt={`Logo ${company.shortName}`}/>
        <div className={styles.invoiceCompanyBlock}>
          <h1>{company.name}</h1>
          <p>{company.address}</p>
          <p>MST: {company.taxCode} &nbsp;|&nbsp; Điện thoại: {company.phone}</p>
          <p>Email: {company.email}</p>
        </div>
      </div>
      <div className={styles.invoiceTagline}>
        {company.tagline.split('\n').map((line) => <div key={line}>{line}</div>)}
      </div>
    </header>

    <div className={styles.invoiceTitleRow}>
      <div className={styles.invoiceTitleBlock}>
        <h2 className={styles.invoiceTitle}>BÁO GIÁ</h2>
        <p>
          Cảm ơn Quý khách đã quan tâm đến sản phẩm của chúng tôi.<br/>
          Chúng tôi xin trân trọng gửi đến Quý khách bảng báo giá chi tiết như sau:
        </p>
      </div>
      <div className={styles.invoiceMetaPanel}>
        <div className={styles.invoiceMetaRow}><span>Số báo giá</span><b>{quotationNumber}</b></div>
        <div className={styles.invoiceMetaRow}><span>Ngày báo giá</span><b>{quotationDateText}</b></div>
        <div className={styles.invoiceMetaRow}>
          <span>Hiệu lực đến</span>
          <b>{validUntil ? `${validUntil.date} (${validUntil.days} ngày)` : (quotation.terms?.validity || '—')}</b>
        </div>
      </div>
    </div>

    <div className={styles.invoiceInfoGrid}>
      <div className={styles.infoCard}>
        <div className={styles.infoCardHeader}>THÔNG TIN KHÁCH HÀNG</div>
        <div className={styles.infoCardBody}>
          <div className={styles.infoRow}><span>Tên công ty</span><b>{quotation.customer_name}</b></div>
          <div className={styles.infoRow}><span>Mã số thuế</span><b>{quotation.tax_code || '—'}</b></div>
          <div className={styles.infoRow}><span>Địa chỉ</span><b>{quotation.address || '—'}</b></div>
          <div className={styles.infoRow}><span>Người liên hệ</span><b>{quotation.contact_name || 'Anh/Chị mua hàng'}</b></div>
          <div className={styles.infoRow}><span>Điện thoại</span><b>{quotation.phone || '—'}</b></div>
          <div className={styles.infoRow}><span>Email</span><b>{quotation.email || '—'}</b></div>
        </div>
      </div>
      <div className={styles.infoCard}>
        <div className={styles.infoCardHeader}>THÔNG TIN BÁO GIÁ</div>
        <div className={styles.infoCardBody}>
          <div className={styles.infoRow}><span>Người lập</span><b>{quotation.prepared_by_name || '—'}</b></div>
          <div className={styles.infoRow}><span>Điện thoại</span><b>{quotation.prepared_by_phone || '—'}</b></div>
          {quotation.prepared_by_email && <div className={styles.infoRow}><span>Email</span><b>{quotation.prepared_by_email}</b></div>}
          <div className={styles.infoRow}><span>Ngày báo giá</span><b>{quotationDateText}</b></div>
          <div className={styles.infoRow}><span>Số báo giá</span><b>{quotationNumber}</b></div>
        </div>
      </div>
    </div>

    <div className={styles.invoiceTableWrap}>
      <table className={styles.invoiceTable}>
        <thead>
          <tr>
            <th>STT</th><th>MÔ TẢ SẢN PHẨM</th><th>THƯƠNG HIỆU</th><th>SỐ LƯỢNG</th><th>ĐVT</th>
            <th>ĐƠN GIÁ (VND)</th>{perItemVat && <th>VAT</th>}<th>THÀNH TIỀN (VND)</th>
          </tr>
        </thead>
        <tbody>
          {quotation.items.map((item, index) => <tr key={item.key || item.id}>
            <td>{index + 1}</td>
            <td className={productStyles.printDescription}>
              <strong>{item.product_name || item.description}</strong>
              {item.description && <><br/><span>{item.description}</span></>}
            </td>
            <td>{item.brand}</td>
            <td>{item.quantity}</td>
            <td>{item.unit}</td>
            <td>{formatCurrency(item.unit_price)}</td>
            {perItemVat && <td>{itemVatRate(item)}%</td>}
            <td>{formatCurrency(Number(item.quantity) * Number(item.unit_price))}</td>
          </tr>)}
        </tbody>
        <tfoot>
          {summaryRows.preTotalRows.map((row) => <tr key={row.key} data-summary-row={row.key}>
            <td colSpan={labelSpan} className={styles.invoiceSubtotalLabel}>{row.label}</td>
            <td className={styles.invoiceSubtotalValue}>{formatSignedCurrency(row.value)}</td>
          </tr>)}
          <tr>
            <td colSpan={labelSpan} className={styles.invoiceTotalLabel}>{summaryRows.totalRow.label}</td>
            <td className={styles.invoiceTotalValue}>{formatCurrency(summaryRows.totalRow.value)}</td>
          </tr>
          <tr className={styles.invoiceWordsRow}>
            <td colSpan={labelSpan + 1}>{summaryRows.wordsText}</td>
          </tr>
        </tfoot>
      </table>
    </div>

    <div className={styles.invoiceTermsSection}>
      <h3>ĐIỀU KHOẢN &amp; THÔNG TIN BỔ SUNG</h3>
      <ol className={styles.invoiceTermsList}>
        {Object.entries(TERM_LABELS).map(([key, label], index) => (
          <li key={key}>
            <span className={styles.termBadge}>{index + 1}</span>
            <div><b>{label}:</b> {quotation.terms?.[key] || '—'}</div>
          </li>
        ))}
      </ol>
    </div>

    <p className={styles.invoiceClosing}>Trân trọng kính chào Quý khách hàng!</p>

    <div className={`${styles.invoiceSignatureRow} ${company.bank ? styles.invoiceSignatureRowWithBank : ''}`} ref={footerRef}>
      {company.bank && (
        <div className={styles.invoiceBankCard}>
          <div className={styles.invoiceBankHeader}>THÔNG TIN CHUYỂN KHOẢN</div>
          <div className={styles.invoiceBankBody}>
            <div className={styles.invoiceBankRow}><span>Chủ tài khoản</span><b>{company.bank.accountName}</b></div>
            <div className={styles.invoiceBankRow}><span>Số tài khoản</span><b className={styles.invoiceBankAccount}>{company.bank.accountNo}</b></div>
            <div className={styles.invoiceBankRow}><span>Ngân hàng</span><b>{company.bank.bankName}</b></div>
            <div className={styles.invoiceBankRow}><span>Địa chỉ NH</span><b>{company.bank.branchAddress}</b></div>
          </div>
        </div>
      )}
      <div className={styles.invoiceSignatureBlock}>
        <b>{company.name}</b>
        {stamp?.url && (
          <img
            src={stamp.url}
            alt="Dấu mộc công ty"
            draggable={false}
            className={`${styles.stampImage} ${stampEditable ? styles.stampImageEditable : ''}`}
            style={{
              left: `${stampPosition?.x ?? 78}%`,
              top: `${stampPosition?.y ?? 60}%`,
              width: `${110 * (stampPosition?.scale ?? 1)}px`,
            }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
          />
        )}
        <div className={styles.signatureLine}/>
        <span className={styles.signatureCaption}>(Ký, đóng dấu)</span>
      </div>
    </div>

    <div className={styles.invoiceFooter}>
      <div className={styles.invoiceFooterContacts}>
        <span><FaPhone/> {company.phone}</span>
        <span><FaEnvelope/> {company.email}</span>
        <span><FaGlobe/> {company.website}</span>
        <span><FaLocationDot/> {company.footerAddress || company.address}</span>
      </div>
      <div className={styles.invoiceFooterTagline}>—— {company.footerTagline} ——</div>
    </div>
  </div>;
});
export default PrintInvoice;
