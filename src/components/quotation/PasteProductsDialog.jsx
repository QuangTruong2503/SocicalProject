import { useMemo, useState } from 'react';
import { FaPlus } from 'react-icons/fa6';
import Dialog from '../dialog/Dialog.jsx';
import { formatCurrency } from '../../utils/numberFormat.js';
import { parsePastedProducts } from '../../utils/quotationImport.js';
import styles from '../../pages/Quotation/Quotation.module.css';

const PREVIEW_LIMIT = 50;

/**
 * "Dán từ bảng tính": paste rows copied from Excel / Google Sheets, preview how they are read,
 * then add them to the quotation. `initialText` is filled when the user pasted into a product cell.
 */
export default function PasteProductsDialog({ initialText = '', priceLabel = 'Đơn giá', onClose, onConfirm }) {
  const [text, setText] = useState(initialText);
  const items = useMemo(() => parsePastedProducts(text), [text]);
  const hidden = Math.max(0, items.length - PREVIEW_LIMIT);

  return (
    <Dialog title="Dán sản phẩm từ bảng tính" onClose={onClose} variant="wide">
      <div className={styles.pasteDialog}>
        <label className={styles.pasteLabel}>
          Dán các dòng copy từ Excel / Google Sheets (mỗi dòng một sản phẩm)
          <textarea
            data-dialog-initial
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={'Máy khoan GBH 2-26\tBosch\t2\tCái\t2.500.000\nĐá cắt 100mm\t50\tViên\t15.000'}
            spellCheck={false}
          />
        </label>
        <p className={styles.hint}>
          Thứ tự cột theo số cột: 6 cột <b>Tên | Mô tả | Thương hiệu | SL | ĐVT | Đơn giá</b> ·
          5 cột <b>Tên | Thương hiệu | SL | ĐVT | Đơn giá</b> · 4 cột <b>Tên | SL | ĐVT | Đơn giá</b> ·
          3 cột <b>Tên | SL | Đơn giá</b> · 2 cột <b>Tên | Đơn giá</b>. Dòng tiêu đề được tự bỏ qua;
          số dạng 2.500.000 hoặc 2,500,000 đều đọc đúng.
        </p>

        <p className={styles.pasteCount} role="status">
          {text.trim()
            ? (items.length ? `Đọc được ${items.length} sản phẩm hợp lệ.` : 'Chưa đọc được sản phẩm nào — cột đầu tiên cần có tên sản phẩm.')
            : 'Chưa có dữ liệu.'}
        </p>
        {items.length > 0 && (
          <div className={styles.pastePreview}>
            <table>
              <thead>
                <tr><th>#</th><th>Tên sản phẩm</th><th>Thương hiệu</th><th>SL</th><th>ĐVT</th><th>{priceLabel}</th></tr>
              </thead>
              <tbody>
                {items.slice(0, PREVIEW_LIMIT).map((item, index) => (
                  <tr key={index}>
                    <td>{index + 1}</td>
                    <td>
                      <strong>{item.product_name}</strong>
                      {item.description && <small>{item.description}</small>}
                    </td>
                    <td>{item.brand || '—'}</td>
                    <td>{item.quantity}</td>
                    <td>{item.unit}</td>
                    <td className={styles.money}>{formatCurrency(item.unit_price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {hidden > 0 && <p className={styles.hint}>… và {hidden} sản phẩm khác.</p>}
          </div>
        )}

        <div className={styles.dialogActions}>
          <button type="button" onClick={onClose}>Hủy</button>
          <button type="button" className={styles.primary} disabled={!items.length} onClick={() => onConfirm(items)}>
            <FaPlus aria-hidden="true"/> Thêm {items.length || ''} sản phẩm
          </button>
        </div>
      </div>
    </Dialog>
  );
}
