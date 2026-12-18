import { useEffect, useState } from 'react';
import { FaRotateRight } from 'react-icons/fa6';
import Dialog from '../../components/dialog/Dialog.jsx';
import { getPriceItemHistory } from '../../services/priceListAdminService.js';
import { CHANGE_ACTION_LABELS, changeLines } from '../../utils/priceListAdmin.js';
import { formatDateTime } from '../../utils/formatters.js';
import styles from './PriceAdmin.module.css';

/** Change log of one price list row (admin only). */
export default function PriceHistoryDrawer({ item, onClose }) {
  const [reload, setReload] = useState(0);
  const requestKey = `${item.id}:${reload}`;
  const [state, setState] = useState({ key: null, rows: [], error: '' });
  const loading = state.key !== requestKey;

  useEffect(() => {
    let active = true;
    getPriceItemHistory(item.id).then((result) => {
      if (active) setState({ key: requestKey, rows: result.data ?? [], error: result.error || '' });
    });
    return () => { active = false; };
  }, [item.id, requestKey]);

  return (
    <Dialog title={`Lịch sử · ${item.brand} ${item.model}${item.sku ? ` [${item.sku}]` : ''}`} onClose={onClose} variant="drawer">
      {loading ? (
        <p className={styles.muted} aria-live="polite">Đang tải lịch sử…</p>
      ) : state.error ? (
        <div className={styles.banner} role="alert">
          <p>{state.error}</p>
          <button type="button" className={styles.button} onClick={() => setReload((value) => value + 1)}>
            <FaRotateRight aria-hidden="true" /> Thử lại
          </button>
        </div>
      ) : state.rows.length === 0 ? (
        <p className={styles.muted}>Chưa có thay đổi nào được ghi lại. Lịch sử bắt đầu từ khi có chức năng quản trị; mã thêm từ CSV không ghi lịch sử lúc tạo.</p>
      ) : (
        <ol className={styles.history}>
          {state.rows.map((row) => {
            const lines = changeLines(row.changes);
            return (
              <li key={row.id}>
                <div className={styles.historyHead}>
                  <span className={`${styles.badge} ${row.action.startsWith('sync') ? styles.badgeSync : styles.badgeManual}`}>
                    {CHANGE_ACTION_LABELS[row.action] ?? row.action}
                  </span>
                  <time dateTime={row.created_at}>{formatDateTime(row.created_at)}</time>
                </div>
                <p className={styles.actor}>{row.actor_name}</p>
                {lines.length > 0 && <ul>{lines.map((line) => <li key={line}>{line}</li>)}</ul>}
                {row.action === 'release' && <p className={styles.muted}>Lần đồng bộ CSV sau sẽ cập nhật lại dòng này.</p>}
              </li>
            );
          })}
        </ol>
      )}
    </Dialog>
  );
}
