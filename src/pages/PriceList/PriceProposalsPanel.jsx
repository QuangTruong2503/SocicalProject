import { Fragment, useCallback, useEffect, useId, useState } from 'react';
import { toast } from 'react-toastify';
import { FaCheck, FaChevronDown, FaChevronUp, FaRotateRight, FaXmark } from 'react-icons/fa6';
import Dialog from '../../components/dialog/Dialog.jsx';
import {
  approvePriceProposal, getLastProposalRun, getProposalObservations, listPriceProposals, PROPOSAL_PAGE_SIZE, rejectPriceProposal,
} from '../../services/priceProposalsService.js';
import { formatDateTime, formatNumber } from '../../utils/formatters.js';
import { formatPrice } from '../../utils/priceListCopy.js';
import {
  alternateGross, BASIS_SOURCE_LABELS, formatGap, PROPOSAL_REASON_LABELS, proposalGap,
} from '../../utils/priceProposals.js';
import { Pagination } from '../Admin/AdminTableParts.jsx';
import PriceItemDialog from './PriceItemDialog.jsx';
import listStyles from './PriceList.module.css';
import adminStyles from './PriceAdmin.module.css';
import styles from './PriceProposals.module.css';

/** A gap this large usually means the line matched the wrong item (body vs kit, piece vs box). */
export const SUSPICIOUS_GAP = 0.4;
const STATUS_TABS = { open: 'Chờ duyệt', decided: 'Đã xử lý' };
const KIND_LABELS = { '': 'Tất cả', update: 'Sửa giá', create: 'Thêm mã mới' };
const DECISION_LABELS = { approved: 'Đã duyệt', rejected: 'Bỏ qua', superseded: 'Tự đóng' };

function formatDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '—';
}

function today() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const proposalLabel = (p) => (p.brand ? `${p.brand} ${p.model}` : p.model) + (p.sku ? ` [${p.sku}]` : '');
const money = (value) => (value == null ? '—' : formatPrice(value));

function Evidence({ proposal }) {
  const [state, setState] = useState({ loading: true, rows: [], error: '' });
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    getProposalObservations(proposal.id).then((result) => {
      if (active) setState({ loading: false, rows: result.data ?? [], error: result.error || '' });
    });
    return () => { active = false; };
  }, [proposal.id, reload]);

  if (state.loading) return <p className={adminStyles.muted}>Đang tải các đơn đã bán…</p>;
  if (state.error) {
    return (
      <div className={adminStyles.banner} role="alert">
        <p>{state.error}</p>
        <button type="button" className={adminStyles.button} onClick={() => { setState({ loading: true, rows: [], error: '' }); setReload((v) => v + 1); }}>
          <FaRotateRight aria-hidden="true" /> Thử lại
        </button>
      </div>
    );
  }
  if (!state.rows.length) return <p className={adminStyles.muted}>Không còn đơn nào trong khoảng tổng hợp.</p>;
  return (
    <ul className={styles.evidence} aria-label={`Các đơn đã bán ${proposalLabel(proposal)}`}>
      {state.rows.map((row) => (
        <li key={row.source_key} className={row.evidence ? styles.evidenceHit : undefined}>
          <div className={styles.evidenceHead}>
            <span>{formatDay(row.sale_date)} · {row.customer || 'Khách chưa rõ'}</span>
            <span className={styles.orderId}>{row.order_id}</span>
          </div>
          <div className={styles.evidenceLine}>
            <span>{row.code_raw} · {row.name_raw}{row.qty ? ` · SL ${formatNumber(row.qty)}` : ''}</span>
            <strong>{money(row.gross_price)}</strong>
          </div>
          <div className={styles.evidenceMeta}>
            <span>
              Đơn ghi {money(row.unit_price)} {row.price_basis === 'net' ? `chưa VAT (+${formatNumber(row.vat_rate)}%)` : 'gồm VAT'}
              {' · '}{BASIS_SOURCE_LABELS[row.basis_source] ?? row.basis_source}
            </span>
            {row.basis_source !== 'explicit' && (
              <span>Nếu {row.price_basis === 'net' ? 'đã gồm VAT' : 'chưa VAT'}: {money(alternateGross(row))}</span>
            )}
            {row.evidence && <span className={`${adminStyles.badge} ${adminStyles.badgeManual}`}>Căn cứ đề xuất</span>}
          </div>
        </li>
      ))}
    </ul>
  );
}

function RejectDialog({ proposal, busy, onConfirm, onCancel }) {
  const id = useId();
  const [note, setNote] = useState('');
  return (
    <Dialog title="Bỏ qua đề xuất?" onClose={onCancel} busy={busy}>
      <form className={adminStyles.form} onSubmit={(event) => { event.preventDefault(); onConfirm(note); }}>
        <p className={adminStyles.muted}>
          {proposalLabel(proposal)} giữ nguyên giá hiện tại. Đề xuất chỉ hiện lại khi có đơn bán mới sau hôm nay.
        </p>
        <label className={adminStyles.field} htmlFor={`${id}-note`}>
          <span>Lý do (không bắt buộc)</span>
          <textarea id={`${id}-note`} rows={2} maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} disabled={busy} data-dialog-initial />
        </label>
        <div className={adminStyles.dialogActions}>
          <button type="button" className={adminStyles.button} onClick={onCancel} disabled={busy}>Hủy</button>
          <button type="submit" className={`${adminStyles.button} ${adminStyles.primary}`} disabled={busy}>{busy ? 'Đang lưu…' : 'Bỏ qua'}</button>
        </div>
      </form>
    </Dialog>
  );
}

function ApproveIntro({ proposal }) {
  const gap = proposalGap(proposal.current_price, proposal.proposed_price);
  return (
    <div className={styles.intro}>
      <p>
        <strong>{PROPOSAL_REASON_LABELS[proposal.reason_code]}</strong> — {proposal.reason_text}
      </p>
      <p>
        {proposal.kind === 'update'
          ? <>Giá bảng {money(proposal.current_price)} → đề xuất <strong>{money(proposal.proposed_price)}</strong>{gap !== null && ` (${formatGap(gap)})`}.</>
          : <>Giá đề xuất <strong>{money(proposal.proposed_price)}</strong> (gồm VAT). Kiểm tra hãng, model và tên trước khi thêm.</>}
        {' '}Đã bán {money(proposal.min_gross)}–{money(proposal.max_gross)}. Sửa lại nếu cần rồi bấm Duyệt.
      </p>
      {proposal.vat_uncertain && <p className={styles.caution}>Các đơn này không ghi rõ giá gồm VAT hay chưa: xem lại phần bằng chứng trước khi duyệt.</p>}
      {gap !== null && Math.abs(gap) >= SUSPICIOUS_GAP && <p className={styles.caution}>Lệch rất lớn: có thể đơn bán là bộ kit, thùng hoặc một mã khác.</p>}
    </div>
  );
}

/**
 * "Đề xuất giá" tab of /admin/bang-gia: proposals made by scripts/price-proposals.mjs from the
 * NoiBo sales reports. Approving opens the item dialog prefilled; saving applies and closes it.
 */
export default function PriceProposalsPanel({ onChanged }) {
  const [status, setStatus] = useState('open');
  const [kind, setKind] = useState('');
  const [page, setPage] = useState(0);
  const [reloadToken, setReloadToken] = useState(0);
  const [response, setResponse] = useState({ key: null, data: { items: [], total: 0 }, error: '' });
  const [lastRun, setLastRun] = useState(null);
  const [expanded, setExpanded] = useState(() => new Set());
  const [approving, setApproving] = useState(null);
  const [rejecting, setRejecting] = useState(null);
  const [busy, setBusy] = useState(false);

  const requestKey = JSON.stringify([status, kind, page, reloadToken]);
  const loading = response.key !== requestKey;
  const error = response.key === requestKey ? response.error : '';
  const result = response.data;

  useEffect(() => {
    let active = true;
    listPriceProposals({ status, kind, page: page + 1 }).then((next) => {
      if (!active) return;
      setResponse((current) => ({ key: requestKey, data: next.error ? current.data : next.data, error: next.error || '' }));
    });
    return () => { active = false; };
  }, [status, kind, page, requestKey]);

  useEffect(() => {
    let active = true;
    getLastProposalRun().then((next) => {
      if (active && !next.error) setLastRun(next.data);
    });
    return () => { active = false; };
  }, [reloadToken]);

  const reload = useCallback(() => {
    setReloadToken((value) => value + 1);
    onChanged?.();
  }, [onChanged]);
  const filter = (setter) => (value) => {
    setter(value);
    setPage(0);
    setExpanded(new Set());
  };
  const toggle = (id) => setExpanded((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  async function reject(note) {
    if (busy) return;
    setBusy(true);
    try {
      const outcome = await rejectPriceProposal(rejecting.id, note);
      if (outcome.error) {
        toast.error(outcome.error);
        if (['55000', 'P0002'].includes(outcome.code)) reload();
        return;
      }
      toast.success(`Đã bỏ qua đề xuất ${proposalLabel(rejecting)}.`);
      reload();
    } finally {
      setBusy(false);
      setRejecting(null);
    }
  }

  const approvePrefill = (p) => ({
    priceRetail: p.proposed_price,
    contactOnly: false,
    priceDate: today(),
    ...(p.kind === 'create' ? { brand: p.brand ?? '', model: p.model, name: p.name, unit: p.unit ?? '' } : {}),
  });

  const open = status === 'open';
  return (
    <section aria-label="Đề xuất giá">
      <p className={adminStyles.muted}>
        Cuối ngày, lượt quét cuối của Zalo_NoiBo tổng hợp giá đã bán trong 30 ngày (quy về giá gồm VAT) và so với bảng giá.
        Chỉ đề xuất khi bán <strong>cao hơn</strong> bảng giá, hoặc thấp hơn từ 5% trở lên ở 2 đơn trở lên; mã chưa có thì đề xuất thêm mới.
        Duyệt sẽ lưu qua quản trị bảng giá (ghi lịch sử, đánh dấu Nhập tay).
      </p>
      {lastRun && (
        <p className={styles.lastRun}>
          Tổng hợp lần cuối {formatDateTime(lastRun.created_at)} · {formatNumber(lastRun.report_files)} báo cáo
          ({formatDay(lastRun.window_start)} → {formatDay(lastRun.run_date)}) · {formatNumber(lastRun.observations)} dòng đã bán
          · {formatNumber(lastRun.opened + lastRun.reopened)} đề xuất mới
        </p>
      )}

      <div className={`${listStyles.toolbar} ${styles.toolbar}`}>
        <div className={listStyles.chips} role="group" aria-label="Trạng thái đề xuất">
          {Object.entries(STATUS_TABS).map(([value, label]) => (
            <button key={value} type="button" className={listStyles.chip} aria-pressed={status === value} onClick={() => filter(setStatus)(value)}>{label}</button>
          ))}
        </div>
        <div className={listStyles.chips} role="group" aria-label="Loại đề xuất">
          {Object.entries(KIND_LABELS).map(([value, label]) => (
            <button key={value || 'all'} type="button" className={listStyles.chip} aria-pressed={kind === value} onClick={() => filter(setKind)(value)}>{label}</button>
          ))}
        </div>
      </div>

      <p className={listStyles.count} aria-live="polite">
        {loading ? 'Đang tải…' : result.total > 0 ? `${formatNumber(result.total)} đề xuất` : ''}
      </p>

      {error ? (
        <div className={listStyles.state} role="alert">
          <p>{error}</p>
          <button type="button" className={adminStyles.button} onClick={reload}><FaRotateRight aria-hidden="true" /> Thử lại</button>
        </div>
      ) : !loading && result.items.length === 0 ? (
        <div className={listStyles.state}><p>{open ? 'Không có đề xuất nào đang chờ duyệt.' : 'Chưa có đề xuất nào được xử lý.'}</p></div>
      ) : (
        <div className={listStyles.tableWrap} aria-busy={loading}>
          <table className={`${listStyles.table} ${styles.table}`}>
            <thead>
              <tr>
                <th scope="col">Mã hàng</th>
                <th scope="col">Lý do</th>
                <th scope="col" className={listStyles.num}>Giá bảng</th>
                <th scope="col" className={listStyles.num}>Đề xuất</th>
                <th scope="col" className={listStyles.num}>Đã bán</th>
                <th scope="col">{open ? 'Đơn' : 'Xử lý'}</th>
                <th scope="col"><span className={listStyles.srOnly}>Thao tác</span></th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((p) => {
                const gap = proposalGap(p.current_price, p.proposed_price);
                const isOpen = expanded.has(p.id);
                const label = proposalLabel(p);
                return (
                  <Fragment key={p.id}>
                    <tr>
                      <td data-label="Mã hàng" className={listStyles.model}>
                        <div>
                          <strong>{label}</strong>
                          <span className={listStyles.sub}>{p.name}</span>
                        </div>
                      </td>
                      <td data-label="Lý do">
                        <div className={adminStyles.statusCell}>
                          <span className={`${adminStyles.badge} ${p.kind === 'create' ? adminStyles.badgeManual : ''}`}>{PROPOSAL_REASON_LABELS[p.reason_code] ?? p.reason_code}</span>
                          {p.vat_uncertain && <span className={`${adminStyles.badge} ${styles.badgeWarn}`} title="Đơn không ghi rõ giá gồm VAT hay chưa">VAT chưa chắc</span>}
                          {gap !== null && Math.abs(gap) >= SUSPICIOUS_GAP && <span className={`${adminStyles.badge} ${styles.badgeWarn}`} title="Lệch rất lớn: có thể khớp nhầm mã">Kiểm tra mã</span>}
                        </div>
                      </td>
                      <td data-label="Giá bảng" className={listStyles.num}>{p.kind === 'create' ? 'Chưa có' : money(p.current_price)}</td>
                      <td data-label="Đề xuất" className={listStyles.num}>
                        <div>
                          <span className={listStyles.price}>{money(p.proposed_price)}</span>
                          {gap !== null && <span className={gap > 0 ? styles.up : styles.down}>{formatGap(gap)}</span>}
                        </div>
                      </td>
                      <td data-label="Đã bán" className={listStyles.num}>
                        <div>
                          {p.min_gross === p.max_gross ? money(p.min_gross) : `${money(p.min_gross)} – ${money(p.max_gross)}`}
                          <span className={listStyles.sub}>gồm VAT</span>
                        </div>
                      </td>
                      {open ? (
                        <td data-label="Đơn">
                          <div>
                            {formatNumber(p.order_count)} đơn
                            <span className={listStyles.sub}>gần nhất {formatDay(p.last_sale_date)}</span>
                          </div>
                        </td>
                      ) : (
                        <td data-label="Xử lý">
                          <div>
                            <span className={`${adminStyles.badge} ${p.status === 'approved' ? adminStyles.badgeManual : ''}`}>{DECISION_LABELS[p.status] ?? p.status}</span>
                            <span className={listStyles.sub}>{[p.decided_by_name, formatDateTime(p.decided_at)].filter(Boolean).join(' · ')}</span>
                            {p.decision_note && <span className={listStyles.sub}>{p.decision_note}</span>}
                          </div>
                        </td>
                      )}
                      <td className={listStyles.actions}>
                        <div className={adminStyles.rowActions}>
                          <button type="button" className={adminStyles.small} onClick={() => toggle(p.id)} aria-expanded={isOpen} aria-label={`Các đơn đã bán ${label}`}>
                            {isOpen ? <FaChevronUp aria-hidden="true" /> : <FaChevronDown aria-hidden="true" />} Đơn đã bán
                          </button>
                          {open && (
                            <>
                              <button type="button" className={`${adminStyles.small} ${styles.approve}`} onClick={() => setApproving(p)} aria-label={`Duyệt ${label}`}>
                                <FaCheck aria-hidden="true" /> Duyệt
                              </button>
                              <button type="button" className={adminStyles.small} onClick={() => setRejecting(p)} aria-label={`Bỏ qua ${label}`}>
                                <FaXmark aria-hidden="true" /> Bỏ qua
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className={styles.evidenceRow}>
                        <td colSpan={7}><Evidence proposal={p} /></td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {!error && (
        <Pagination page={page} pageSize={PROPOSAL_PAGE_SIZE} totalCount={result.total} disabled={loading} onPageChange={setPage} />
      )}

      {approving && (
        <PriceItemDialog
          itemId={approving.kind === 'update' ? approving.item_id : null}
          prefill={approvePrefill(approving)}
          saveItem={(_itemId, token, item) => approvePriceProposal(approving.id, token, item)}
          intro={<ApproveIntro proposal={approving} />}
          submitLabel={approving.kind === 'update' ? 'Duyệt và lưu giá' : 'Duyệt và thêm mã'}
          onClose={() => setApproving(null)}
          onSaved={() => { setApproving(null); reload(); }}
        />
      )}
      {rejecting && <RejectDialog proposal={rejecting} busy={busy} onConfirm={reject} onCancel={() => setRejecting(null)} />}
    </section>
  );
}
