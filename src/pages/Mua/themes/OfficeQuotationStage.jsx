import { FiCheckSquare, FiDownload, FiRefreshCw, FiSquare } from 'react-icons/fi';
import { computeOfficeTotals } from '../../../utils/muaEngine.js';
import styles from '../Mua.module.css';

const money = new Intl.NumberFormat('vi-VN').format;

export default function OfficeQuotationStage({ state: s, agentsById }) {
  const { subtotal, vat, grandTotal, approvedCount } = computeOfficeTotals(s.rows);
  const line = s.activeCell.slice(1);
  function cell(row, i, qty) {
    const address = `${qty ? 'D' : 'E'}${i + 1}`;
    const agent = Object.values(agentsById).find(a => s.activeCellByAgent[a.id] === address);
    return (
      <td data-mua-target={`office-cell-${i}-${qty ? 'qty' : 'price'}`} aria-label={address} style={{ '--mark': agent?.color }}>
        {qty ? row.qty : money(row.unitPrice)}
        {agent && <small>{agent.role}</small>}
      </td>
    );
  }
  return (
    <div className={styles.office}>
      <div className={styles.toolbar}>
        <strong>Báo giá · VND</strong>
        <button data-mua-target="office-btn-recalc"><FiRefreshCw /> Tính lại</button>
        <button data-mua-target="office-btn-approve-all"><FiCheckSquare /> Duyệt dòng</button>
        <button data-mua-target="office-btn-export"><FiDownload /> Xuất PDF</button>
      </div>
      {s.exportCount > 0 && <span key={s.exportCount} className={styles.notice}>Đã mô phỏng xuất PDF · #{s.exportCount}</span>}
      <div className={styles.formula}>
        <b>{s.activeCell}</b><em>fx</em><code>=D{line}*E{line}</code>
        <span>Đã duyệt {approvedCount}/8</span>
      </div>
      <table>
        <thead><tr>{['Mã hàng', 'Tên hàng', 'ĐVT', 'SL', 'Đơn giá', 'Thành tiền', 'Duyệt'].map(h => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{s.rows.map((r, i) => (
          <tr key={r.id}>
            <td>{r.code}</td><td>{r.name}</td><td>{r.unit}</td>
            {cell(r, i, true)}{cell(r, i, false)}
            <td key={r.qty * r.unitPrice}>{money(r.qty * r.unitPrice)}</td>
            <td data-mua-target={`office-check-${i}`} aria-label={`duyệt ${r.code}`}>
              {r.approved ? <FiCheckSquare color="var(--good)" /> : <FiSquare />}
            </td>
          </tr>
        ))}</tbody>
      </table>
      <div className={styles.totals} key={s.recalcCount}>
        <div>Tạm tính<strong>{money(subtotal)}</strong></div>
        <div>VAT (10%)<strong>{money(vat)}</strong></div>
        <div>Tổng cộng<strong>{money(grandTotal)}</strong></div>
      </div>
    </div>
  );
}
