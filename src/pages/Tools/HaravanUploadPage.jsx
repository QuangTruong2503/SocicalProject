import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import {
  FiAlertTriangle,
  FiArrowLeft,
  FiCheck,
  FiCopy,
  FiDownload,
  FiEdit2,
  FiExternalLink,
  FiFolder,
  FiInfo,
  FiLogIn,
  FiPlay,
  FiPlus,
  FiRefreshCw,
  FiSearch,
  FiSettings,
  FiShield,
  FiSquare,
  FiStar,
  FiTrash2,
  FiUploadCloud,
} from 'react-icons/fi';
import Dialog from '../../components/dialog/Dialog.jsx';
import { useAuth } from '../../hooks/useAuth.js';
import {
  FALLBACK_HARAVAN_SITE,
  createHaravanSite,
  deleteHaravanSite,
  listHaravanSites,
  updateHaravanSite,
} from '../../services/haravanSiteService.js';
import baseStyles from './Tools.module.css';
import localStyles from './HaravanUploadPage.module.css';

const STORAGE_KEY = 'zeplao.haravanUpload.settings.v1';

const STATUS_LABELS = {
  idle: 'Sẵn sàng',
  running: 'Đang tải lên',
  waiting_login: 'Chờ đăng nhập',
  stopping: 'Đang dừng…',
  stopped: 'Đã dừng',
  completed: 'Hoàn tất',
  error: 'Có lỗi',
};

const LOG_LEVEL_LABELS = {
  info: 'Thông tin',
  success: 'Thành công',
  error: 'Thất bại',
  warning: 'Cảnh báo',
  skip: 'Bỏ qua',
};

function loadSavedSettings() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function saveSettings(settings) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

function formatTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString('vi-VN', { hour12: false });
  } catch {
    return '';
  }
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / (1024 ** idx);
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

function HaravanSitesModal({ sites, selectedSiteId, storageSource, onSelectSite, onSitesUpdated, onClose }) {
  const [editingId, setEditingId] = useState(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function resetForm() {
    setEditingId(null);
    setName('');
    setUrl('');
    setIsDefault(false);
    setError('');
  }

  function startEdit(site) {
    setEditingId(site.id);
    setName(site.name);
    setUrl(site.url);
    setIsDefault(Boolean(site.is_default));
    setError('');
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (editingId) {
        const result = await updateHaravanSite(editingId, { name, url, isDefault }, storageSource);
        onSitesUpdated(result.sites, result.site?.id);
      } else {
        const result = await createHaravanSite({ name, url, isDefault }, storageSource);
        onSitesUpdated(result.sites, result.site?.id);
      }
      resetForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSetDefault(site) {
    setBusy(true);
    setError('');
    try {
      const result = await updateHaravanSite(site.id, { isDefault: true }, storageSource);
      onSitesUpdated(result.sites);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(site) {
    setBusy(true);
    setError('');
    try {
      const result = await deleteHaravanSite(site.id, storageSource);
      if (editingId === site.id) resetForm();
      onSitesUpdated(result.sites);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="Quản lý danh sách trang Haravan" variant="wide" busy={busy} onClose={onClose}>
      <div className={localStyles.modalBody}>
        <form className={localStyles.modalForm} onSubmit={handleSubmit}>
          <div className={localStyles.modalFormGrid}>
            <div className={localStyles.fieldGroup} style={{ marginBottom: 0 }}>
              <label htmlFor="haravan-site-name">Tên trang Haravan</label>
              <input
                id="haravan-site-name"
                type="text"
                className={baseStyles.textInput}
                value={name}
                disabled={busy}
                placeholder="Ví dụ: Minh Triết, Himarket..."
                onChange={(event) => setName(event.target.value)}
                required
              />
            </div>

            <div className={localStyles.fieldGroup} style={{ marginBottom: 0 }}>
              <label htmlFor="haravan-site-url">Haravan Files URL (hoặc tên miền shop)</label>
              <input
                id="haravan-site-url"
                type="text"
                className={baseStyles.textInput}
                value={url}
                disabled={busy}
                placeholder="https://minhtriet-com-vn.myharavan.com/admin/settings/files"
                onChange={(event) => setUrl(event.target.value)}
                required
              />
            </div>
          </div>

          <div className={localStyles.modalFormFooter}>
            <label className={baseStyles.checkline}>
              <input
                type="checkbox"
                checked={isDefault}
                disabled={busy}
                onChange={(event) => setIsDefault(event.target.checked)}
              />
              <span>Đặt làm trang mặc định</span>
            </label>

            <div className={localStyles.modalFormActions}>
              {editingId && (
                <button type="button" className={baseStyles.button} disabled={busy} onClick={resetForm}>
                  Hủy sửa
                </button>
              )}
              <button type="submit" className={`${baseStyles.button} ${baseStyles.primaryButton}`} disabled={busy}>
                {editingId ? <FiCheck aria-hidden="true" /> : <FiPlus aria-hidden="true" />}
                {busy ? 'Đang lưu…' : editingId ? 'Lưu thay đổi' : 'Thêm trang'}
              </button>
            </div>
          </div>

          {error && <p className={baseStyles.errorText} role="alert" style={{ margin: 0 }}>{error}</p>}
        </form>

        <div className={localStyles.modalMeta}>
          <span>Hiện có <strong>{sites.length}</strong> trang Haravan được cấu hình</span>
          <span>Nguồn lưu: <strong>{storageSource === 'supabase' ? 'Supabase (Đồng bộ toàn hệ thống)' : 'Cục bộ (haravan-sites.json)'}</strong></span>
        </div>

        <div className={localStyles.siteList}>
          {sites.map((site) => {
            const isActive = site.id === selectedSiteId;
            return (
              <div key={site.id} className={`${localStyles.siteRow} ${isActive ? localStyles.siteRowActive : ''}`}>
                <div className={localStyles.siteRowInfo}>
                  <div className={localStyles.siteRowTitle}>
                    <span>{site.name}</span>
                    {site.is_default && <span className={`${localStyles.statusPill} ${localStyles.levelSuccess}`}>Mặc định</span>}
                    {isActive && <span className={localStyles.statusPill}>Đang chọn</span>}
                  </div>
                  <span className={localStyles.siteRowUrl}>{site.url}</span>
                </div>

                <div className={localStyles.siteRowActions}>
                  {!isActive && (
                    <button
                      type="button"
                      className={localStyles.iconActionBtn}
                      disabled={busy}
                      onClick={() => {
                        onSelectSite(site.id);
                        onClose();
                      }}
                    >
                      Chọn
                    </button>
                  )}
                  {!site.is_default && (
                    <button
                      type="button"
                      className={localStyles.iconActionBtn}
                      disabled={busy}
                      title="Đặt làm mặc định"
                      onClick={() => handleSetDefault(site)}
                    >
                      <FiStar aria-hidden="true" /> Mặc định
                    </button>
                  )}
                  <button
                    type="button"
                    className={localStyles.iconActionBtn}
                    disabled={busy}
                    title="Chỉnh sửa"
                    onClick={() => startEdit(site)}
                  >
                    <FiEdit2 aria-hidden="true" /> Sửa
                  </button>
                  <button
                    type="button"
                    className={`${localStyles.iconActionBtn} ${localStyles.iconActionDanger}`}
                    disabled={busy || sites.length <= 1}
                    title={sites.length <= 1 ? 'Cần giữ ít nhất 1 trang' : 'Xóa trang'}
                    onClick={() => handleDelete(site)}
                  >
                    <FiTrash2 aria-hidden="true" /> Xóa
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Dialog>
  );
}

export default function HaravanUploadPage() {
  const { profile } = useAuth();
  const isAdmin = profile?.role === 'admin';

  const saved = loadSavedSettings();
  const [sites, setSites] = useState([FALLBACK_HARAVAN_SITE]);
  const [sitesSource, setSitesSource] = useState('local');
  const [selectedSiteId, setSelectedSiteId] = useState(saved?.selectedSiteId || FALLBACK_HARAVAN_SITE.id);
  const [manageModalOpen, setManageModalOpen] = useState(false);

  const [folderPath, setFolderPath] = useState(saved?.folderPath || '');
  const [batchSize, setBatchSize] = useState(saved?.batchSize ?? 25);
  const [skipUploaded, setSkipUploaded] = useState(saved?.skipUploaded ?? true);
  const [headless, setHeadless] = useState(saved?.headless ?? false);

  const [scanResult, setScanResult] = useState(null);
  const [activeTab, setActiveTab] = useState('logs');
  const [busyAction, setBusyAction] = useState('');
  const [notice, setNotice] = useState({ tone: 'info', text: 'Chọn trang Haravan, nhập đường dẫn thư mục ảnh và bấm Quét thư mục để kiểm tra trước khi tải lên.' });
  const [serverOffline, setServerOffline] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState('');

  const [jobState, setJobState] = useState({
    status: 'idle',
    batchIndex: 0,
    totalBatches: 0,
    total: 0,
    pendingTotal: 0,
    processedCount: 0,
    uploadedCount: 0,
    failedCount: 0,
    skippedCount: 0,
    percent: 0,
    errorCode: null,
    errorMessage: null,
    failedFiles: [],
    latestLogs: [],
    historyCount: 0,
    loginWindowOpen: false,
  });

  const activeSite = sites.find((site) => site.id === selectedSiteId)
    || sites.find((site) => site.is_default)
    || sites[0]
    || FALLBACK_HARAVAN_SITE;
  const shopUrl = activeSite.url;

  useEffect(() => {
    let active = true;
    listHaravanSites().then(({ sites: loadedSites, source }) => {
      if (!active) return;
      setSites(loadedSites);
      setSitesSource(source);
      setSelectedSiteId((prev) => {
        if (loadedSites.some((site) => site.id === prev)) return prev;
        const preferred = loadedSites.find((site) => site.is_default) || loadedSites[0];
        return preferred?.id || FALLBACK_HARAVAN_SITE.id;
      });
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    saveSettings({ selectedSiteId, folderPath, batchSize, skipUploaded, headless });
  }, [selectedSiteId, folderPath, batchSize, skipUploaded, headless]);

  useEffect(() => {
    let closed = false;
    let eventSource = null;

    if (typeof window !== 'undefined' && typeof window.EventSource === 'function') {
      eventSource = new window.EventSource('/api/haravan/upload/stream');
      eventSource.onmessage = (event) => {
        if (closed) return;
        try {
          const data = JSON.parse(event.data);
          setServerOffline(false);
          setJobState(data);
        } catch {
          // Ignore malformed heartbeat
        }
      };
      eventSource.onerror = () => {
        if (closed) return;
        setServerOffline(true);
      };
    }

    return () => {
      closed = true;
      eventSource?.close();
    };
  }, []);

  const isRunning = ['running', 'waiting_login', 'stopping'].includes(jobState.status);
  const failedCount = jobState.failedFiles?.length || 0;

  function handleSitesUpdated(nextSites, focusSiteId) {
    setSites(nextSites);
    if (focusSiteId && nextSites.some((site) => site.id === focusSiteId)) {
      setSelectedSiteId(focusSiteId);
      return;
    }
    if (!nextSites.some((site) => site.id === selectedSiteId)) {
      const preferred = nextSites.find((site) => site.is_default) || nextSites[0];
      if (preferred) setSelectedSiteId(preferred.id);
    }
  }

  async function callApi(url, payload) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
    });
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      setServerOffline(true);
      throw new Error('Không kết nối được Local API (/api/haravan/*). Hãy chạy dự án bằng npm run dev trên máy cục bộ.');
    }
    const data = await response.json();
    if (!response.ok || !data.ok) {
      const error = new Error(data.error || `Lỗi máy chủ (HTTP ${response.status})`);
      error.code = data.errorCode || null;
      throw error;
    }
    setServerOffline(false);
    return data;
  }

  async function handleOpenLogin() {
    setBusyAction('login');
    try {
      const data = await callApi('/api/haravan/open-login', { shopUrl });
      setNotice({
        tone: 'success',
        text: data.reused
          ? `Đã đưa cửa sổ đăng nhập ${activeSite.name} lên phía trước. Đăng nhập xong hãy đóng cửa sổ để lưu phiên.`
          : `Đã mở trình duyệt tới trang ${activeSite.name}. Đăng nhập xong hãy đóng toàn bộ cửa sổ trình duyệt đó để lưu session.`,
      });
    } catch (err) {
      setNotice({ tone: 'error', text: err.message });
    } finally {
      setBusyAction('');
    }
  }

  async function handleScan(overrideFolderPath) {
    const targetPath = typeof overrideFolderPath === 'string' ? overrideFolderPath : folderPath;
    setBusyAction('scan');
    try {
      const data = await callApi('/api/haravan/scan', { folderPath: targetPath, skipUploaded });
      setScanResult(data);
      setNotice({
        tone: 'success',
        text: `Đã quét thấy ${data.totalFiles.toLocaleString('vi-VN')} ảnh (${data.uploadedCount.toLocaleString('vi-VN')} đã tải, ${data.pendingCount.toLocaleString('vi-VN')} ảnh còn lại).`,
      });
    } catch (err) {
      setNotice({ tone: 'error', text: err.message });
    } finally {
      setBusyAction('');
    }
  }

  async function handlePickFolder() {
    setBusyAction('pick');
    try {
      const data = await callApi('/api/haravan/pick-folder', { initialPath: folderPath });
      if (data.cancelled || !data.folderPath) {
        setNotice({ tone: 'info', text: 'Đã hủy chọn thư mục. Đường dẫn hiện tại được giữ nguyên.' });
        return;
      }
      setFolderPath(data.folderPath);
      await handleScan(data.folderPath);
    } catch (err) {
      setNotice({ tone: 'error', text: err.message });
    } finally {
      setBusyAction((prev) => (prev === 'pick' ? '' : prev));
    }
  }

  async function handleStartUpload({ retryFailedOnly = false } = {}) {
    setBusyAction('start');
    try {
      const data = await callApi('/api/haravan/upload/start', {
        shopUrl,
        folderPath,
        batchSize: Number(batchSize) || 25,
        skipUploaded,
        headless,
        retryFailedOnly,
      });
      if (data.state) setJobState(data.state);
      setActiveTab('logs');
      setNotice({
        tone: 'info',
        text: retryFailedOnly
          ? `Đang tải lại các file thất bại lên ${activeSite.name}...`
          : `Đã khởi chạy tiến trình upload ảnh lên ${activeSite.name}.`,
      });
    } catch (err) {
      setNotice({ tone: 'error', text: err.message });
    } finally {
      setBusyAction('');
    }
  }

  async function handleStopUpload() {
    setBusyAction('stop');
    try {
      const data = await callApi('/api/haravan/upload/stop');
      if (data.state) setJobState(data.state);
      setNotice({
        tone: 'info',
        text: 'Đã gửi lệnh dừng. Tiến trình sẽ dừng an toàn sau khi hoàn tất batch hiện tại.',
      });
    } catch (err) {
      setNotice({ tone: 'error', text: err.message });
    } finally {
      setBusyAction('');
    }
  }

  function handleExport(format) {
    window.open(`/api/haravan/upload/export?format=${encodeURIComponent(format)}`, '_blank', 'noopener');
  }

  async function handleCopyUrl(url) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      setTimeout(() => setCopiedUrl((prev) => (prev === url ? '' : prev)), 1500);
    } catch {
      // Ignore clipboard permission errors
    }
  }

  const totalDisplay = jobState.total || scanResult?.totalFiles || 0;
  const skippedDisplay = jobState.skippedCount || (jobState.status === 'idle' ? (scanResult?.uploadedCount || 0) : 0);

  return (
    <div className={baseStyles.page}>
      <Helmet>
        <title>Upload Ảnh Haravan - ZepLao Tools Suite</title>
        <meta
          name="description"
          content="Tự động quét thư mục ảnh và upload hàng loạt lên Haravan Admin bằng Playwright, theo dõi tiến trình realtime và xuất danh sách URL CDN."
        />
      </Helmet>

      <Link to="/tools" className={baseStyles.backLink}>
        <FiArrowLeft aria-hidden="true" /> Tất cả Tools
      </Link>

      <header className={baseStyles.toolHead}>
        <div>
          <span className={baseStyles.eyebrow}>HARAVAN / TỰ ĐỘNG HÓA CỤC BỘ</span>
          <h1>Upload Ảnh Haravan<span>.</span></h1>
          <p>
            Quét đệ quy toàn bộ ảnh trong thư mục cục bộ, chia batch ổn định và tự động tải lên Haravan Files.<br />
            Theo dõi từng file realtime và xuất danh sách link <code>cdn.hstatic.net</code> ngay khi xong.
          </p>
        </div>
        <span className={baseStyles.localBadge}>
          <FiShield aria-hidden="true" /> Playwright · Lưu phiên cục bộ
        </span>
      </header>

      {serverOffline && (
        <div className={baseStyles.environment} role="alert">
          <FiInfo aria-hidden="true" />
          <p>
            <strong>Chưa kết nối được Local Backend API.</strong> Công cụ này cần chạy trên máy cục bộ có Node.js + Playwright (dùng <code>npm run dev</code> hoặc <code>npm run preview</code>).
          </p>
        </div>
      )}

      {jobState.errorCode === 'NEED_LOGIN' && (
        <div className={baseStyles.warning} role="alert">
          <FiAlertTriangle aria-hidden="true" />
          <p>
            <strong>Cần đăng nhập Haravan (NEED_LOGIN).</strong> {jobState.errorMessage || 'Hãy bấm nút "Đăng nhập Haravan" để lưu phiên đăng nhập trước khi upload.'}
          </p>
        </div>
      )}

      <div className={localStyles.workspace}>
        <aside className={baseStyles.settings} aria-label="Cấu hình upload Haravan">
          <section>
            <span className={baseStyles.step}>01 / TÀI KHOẢN HARAVAN</span>
            <h2>Kết nối trang Files</h2>
            <p>Chọn trang Haravan cần upload. Cookie đăng nhập được lưu trong thư mục cục bộ <code>.haravan-profile/</code>.</p>

            <div className={localStyles.fieldGroup}>
              <div className={localStyles.fieldLabelRow}>
                <label htmlFor="haravan-site-select">Trang Haravan</label>
                {isAdmin && (
                  <button
                    type="button"
                    className={localStyles.manageLinkBtn}
                    disabled={isRunning}
                    onClick={() => setManageModalOpen(true)}
                  >
                    <FiSettings aria-hidden="true" /> Quản lý trang
                  </button>
                )}
              </div>

              <select
                id="haravan-site-select"
                className={localStyles.siteSelect}
                value={activeSite.id}
                disabled={isRunning}
                onChange={(event) => setSelectedSiteId(event.target.value)}
              >
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.name}{site.is_default ? ' (Mặc định)' : ''}
                  </option>
                ))}
              </select>

              <div className={localStyles.siteUrlPreview} title={shopUrl}>
                {shopUrl}
              </div>
            </div>

            <button
              type="button"
              className={`${baseStyles.button} ${baseStyles.full}`}
              disabled={isRunning || busyAction === 'login'}
              onClick={handleOpenLogin}
            >
              <FiLogIn aria-hidden="true" />
              {busyAction === 'login' ? 'Đang mở trình duyệt…' : jobState.loginWindowOpen ? 'Cửa sổ đăng nhập đang mở' : 'Đăng nhập Haravan'}
            </button>
          </section>

          <section className={baseStyles.scopeSection}>
            <span className={baseStyles.step}>02 / THƯ MỤC ẢNH CỤC BỘ</span>
            <h2>Quét ảnh đệ quy</h2>
            <p>Hỗ trợ đường dẫn Windows có dấu cách và tiếng Việt có dấu. Tự động lọc <code>.jpg, .jpeg, .png, .webp, .gif</code>.</p>

            <div className={localStyles.fieldGroup}>
              <label htmlFor="haravan-folder-path">Đường dẫn thư mục ảnh</label>
              <div className={localStyles.folderInputRow}>
                <input
                  id="haravan-folder-path"
                  type="text"
                  className={baseStyles.textInput}
                  value={folderPath}
                  disabled={isRunning || busyAction === 'pick'}
                  placeholder="Chọn từ máy hoặc dán đường dẫn..."
                  onChange={(event) => setFolderPath(event.target.value)}
                />
                <button
                  type="button"
                  className={`${baseStyles.button} ${localStyles.pickFolderBtn}`}
                  disabled={isRunning || busyAction === 'pick' || busyAction === 'scan'}
                  onClick={handlePickFolder}
                >
                  <FiFolder aria-hidden="true" />
                  {busyAction === 'pick' ? 'Đang mở…' : 'Chọn từ máy'}
                </button>
              </div>
            </div>

            <button
              type="button"
              className={`${baseStyles.button} ${baseStyles.full}`}
              disabled={isRunning || busyAction === 'scan' || busyAction === 'pick' || !folderPath.trim()}
              onClick={() => handleScan()}
            >
              <FiSearch aria-hidden="true" />
              {busyAction === 'scan' ? 'Đang quét thư mục…' : 'Quét thư mục'}
            </button>

            {scanResult && (
              <div className={localStyles.scanSummary} aria-live="polite">
                <div className={localStyles.scanSummaryGrid}>
                  <div>
                    <strong>{scanResult.totalFiles.toLocaleString('vi-VN')}</strong>
                    <span>Tổng ảnh</span>
                  </div>
                  <div>
                    <strong>{scanResult.uploadedCount.toLocaleString('vi-VN')}</strong>
                    <span>Đã tải</span>
                  </div>
                  <div>
                    <strong>{scanResult.pendingCount.toLocaleString('vi-VN')}</strong>
                    <span>Còn lại</span>
                  </div>
                </div>
                {scanResult.duplicateNames?.length > 0 && (
                  <p className={localStyles.duplicateNotice}>
                    <FiAlertTriangle aria-hidden="true" /> Phát hiện {scanResult.duplicateNames.length} tên file bị trùng ở các thư mục con (ví dụ: <code>{scanResult.duplicateNames[0].fileName}</code>).
                  </p>
                )}
              </div>
            )}
          </section>

          <section className={baseStyles.scopeSection}>
            <span className={baseStyles.step}>03 / TÙY CHỌN & CHẠY</span>
            <h2>Điều khiển batch</h2>

            <div className={localStyles.fieldGroup}>
              <label htmlFor="haravan-batch-size">Số ảnh mỗi batch (khuyến nghị 20–30)</label>
              <div className={localStyles.numberRow}>
                <input
                  id="haravan-batch-size"
                  type="number"
                  min={1}
                  max={50}
                  className={localStyles.numberInput}
                  value={batchSize}
                  disabled={isRunning}
                  onChange={(event) => setBatchSize(event.target.value)}
                />
                <span className={baseStyles.hint}>ảnh / batch</span>
              </div>
            </div>

            <div className={localStyles.checkStack}>
              <label className={baseStyles.checkline}>
                <input
                  type="checkbox"
                  checked={skipUploaded}
                  disabled={isRunning}
                  onChange={(event) => setSkipUploaded(event.target.checked)}
                />
                <span>Bỏ qua ảnh đã tải trước đó (Resume)</span>
              </label>
              <label className={baseStyles.checkline}>
                <input
                  type="checkbox"
                  checked={headless}
                  disabled={isRunning}
                  onChange={(event) => setHeadless(event.target.checked)}
                />
                <span>Chạy ẩn trình duyệt (Headless)</span>
              </label>
            </div>

            <div className={localStyles.actionStack}>
              {!isRunning ? (
                <button
                  type="button"
                  className={`${baseStyles.button} ${baseStyles.primaryButton} ${baseStyles.full}`}
                  disabled={busyAction === 'start' || !folderPath.trim()}
                  onClick={() => handleStartUpload({ retryFailedOnly: false })}
                >
                  <FiPlay aria-hidden="true" />
                  {busyAction === 'start' ? 'Đang khởi chạy…' : 'Bắt đầu tải lên'}
                </button>
              ) : (
                <button
                  type="button"
                  className={`${baseStyles.button} ${baseStyles.dangerButton} ${baseStyles.full}`}
                  disabled={busyAction === 'stop' || jobState.status === 'stopping'}
                  onClick={handleStopUpload}
                >
                  <FiSquare aria-hidden="true" />
                  {jobState.status === 'stopping' ? 'Đang dừng sau batch này…' : 'Dừng an toàn'}
                </button>
              )}

              {!isRunning && failedCount > 0 && (
                <button
                  type="button"
                  className={`${baseStyles.button} ${baseStyles.full}`}
                  disabled={busyAction === 'start'}
                  onClick={() => handleStartUpload({ retryFailedOnly: true })}
                >
                  <FiRefreshCw aria-hidden="true" />
                  Tải lại các file lỗi ({failedCount})
                </button>
              )}
            </div>
          </section>
        </aside>

        <section className={baseStyles.filePanel} aria-labelledby="haravan-progress-title">
          <div className={baseStyles.panelHead}>
            <div>
              <span className={baseStyles.step}>TIẾN TRÌNH REALTIME (SSE)</span>
              <h2 id="haravan-progress-title">Theo dõi & Link CDN</h2>
            </div>
            <div className={localStyles.headerActions}>
              <span className={`${baseStyles.scanBadge} ${jobState.status === 'completed' ? baseStyles.scanned : ''}`}>
                {STATUS_LABELS[jobState.status] || jobState.status}
              </span>
              <button
                type="button"
                className={baseStyles.button}
                disabled={!jobState.historyCount}
                onClick={() => handleExport('csv')}
              >
                <FiDownload aria-hidden="true" /> Export CSV
              </button>
              <button
                type="button"
                className={baseStyles.button}
                disabled={!jobState.historyCount}
                onClick={() => handleExport('json')}
              >
                <FiDownload aria-hidden="true" /> Export JSON
              </button>
            </div>
          </div>

          <div className={localStyles.metricsFour}>
            <div>
              <strong>{totalDisplay.toLocaleString('vi-VN')}</strong>
              <span>TỔNG SỐ ẢNH</span>
            </div>
            <div>
              <strong className={localStyles.metricSuccess}>{jobState.uploadedCount.toLocaleString('vi-VN')}</strong>
              <span>THÀNH CÔNG</span>
            </div>
            <div>
              <strong className={jobState.failedCount ? localStyles.metricError : ''}>{jobState.failedCount.toLocaleString('vi-VN')}</strong>
              <span>THẤT BẠI</span>
            </div>
            <div>
              <strong>{skippedDisplay.toLocaleString('vi-VN')}</strong>
              <span>BỎ QUA / ĐÃ TẢI</span>
            </div>
          </div>

          <div className={localStyles.progressSection}>
            <div className={localStyles.progressMeta}>
              <span>
                {jobState.totalBatches > 0
                  ? `Batch ${jobState.batchIndex} / ${jobState.totalBatches}`
                  : 'Chưa có batch đang chạy'}
                {' · '}
                Lịch sử đã lưu: <strong>{jobState.historyCount.toLocaleString('vi-VN')}</strong> URL
              </span>
              <strong>
                {jobState.processedCount.toLocaleString('vi-VN')} / {jobState.pendingTotal.toLocaleString('vi-VN')} ({jobState.percent}%)
              </strong>
            </div>
            <div
              className={localStyles.progressTrack}
              role="progressbar"
              aria-label="Tiến trình upload ảnh lên Haravan"
              aria-valuenow={jobState.percent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className={localStyles.progressFill} style={{ width: `${jobState.percent}%` }} />
            </div>
          </div>

          <div className={localStyles.tabBar}>
            <div className={localStyles.tabs} role="tablist" aria-label="Chế độ xem dữ liệu">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'logs'}
                className={`${localStyles.tabButton} ${activeTab === 'logs' ? localStyles.tabActive : ''}`}
                onClick={() => setActiveTab('logs')}
              >
                Log realtime ({jobState.latestLogs.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'scanned'}
                className={`${localStyles.tabButton} ${activeTab === 'scanned' ? localStyles.tabActive : ''}`}
                onClick={() => setActiveTab('scanned')}
              >
                Ảnh đã quét ({scanResult?.totalFiles || 0})
              </button>
            </div>
            <span className={localStyles.timeTag}>Endpoint: /admin/call/com_api/files/media/storage/upload</span>
          </div>

          {activeTab === 'logs' ? (
            jobState.latestLogs.length > 0 ? (
              <div className={baseStyles.tableScroll}>
                <table className={localStyles.logTable}>
                  <thead>
                    <tr>
                      <th scope="col">Tên file / Thời gian</th>
                      <th scope="col">Trạng thái</th>
                      <th scope="col">Link CDN / Chi tiết</th>
                    </tr>
                  </thead>
                  <tbody>
                    {jobState.latestLogs.map((log) => {
                      const pillClass = log.level === 'success'
                        ? localStyles.levelSuccess
                        : log.level === 'error'
                          ? localStyles.levelError
                          : log.level === 'warning'
                            ? localStyles.levelWarning
                            : '';
                      return (
                        <tr key={log.id}>
                          <td>
                            <strong>{log.fileName || 'Hệ thống'}</strong>
                            <small>
                              {formatTime(log.timestamp)}
                              {log.relativePath && log.relativePath !== log.fileName ? ` · ${log.relativePath}` : ''}
                            </small>
                          </td>
                          <td>
                            <span className={`${localStyles.statusPill} ${pillClass}`}>
                              {LOG_LEVEL_LABELS[log.level] || log.level}
                            </span>
                          </td>
                          <td>
                            {log.url ? (
                              <div className={localStyles.cdnCell}>
                                <a
                                  href={log.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={localStyles.cdnLink}
                                >
                                  {log.url} <FiExternalLink aria-hidden="true" />
                                </a>
                                <button
                                  type="button"
                                  className={localStyles.copyBtn}
                                  title="Sao chép URL CDN"
                                  aria-label={`Sao chép link ${log.fileName || ''}`}
                                  onClick={() => handleCopyUrl(log.url)}
                                >
                                  {copiedUrl === log.url ? <FiCheck aria-hidden="true" /> : <FiCopy aria-hidden="true" />}
                                </button>
                              </div>
                            ) : (
                              <span>{log.message}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className={baseStyles.emptyState}>
                <FiUploadCloud aria-hidden="true" />
                <h3>Log upload realtime sẽ xuất hiện tại đây</h3>
                <p>Chọn trang Haravan, đăng nhập lần đầu, nhập thư mục ảnh cục bộ rồi nhấn “Bắt đầu tải lên”.</p>
                <div aria-hidden="true">
                  <span>01 Chọn trang & Đăng nhập</span>
                  <span>→</span>
                  <span>02 Quét thư mục</span>
                  <span>→</span>
                  <span>03 Upload & nhận link CDN</span>
                </div>
              </div>
            )
          ) : scanResult?.previewFiles?.length ? (
            <div className={baseStyles.tableScroll}>
              <table className={localStyles.logTable}>
                <thead>
                  <tr>
                    <th scope="col">Tên ảnh / Thư mục con</th>
                    <th scope="col">Dung lượng</th>
                    <th scope="col">Trạng thái lịch sử</th>
                  </tr>
                </thead>
                <tbody>
                  {scanResult.previewFiles.map((file) => (
                    <tr key={file.relativePath}>
                      <td>
                        <strong>{file.fileName}</strong>
                        <small>{file.relativePath}</small>
                      </td>
                      <td>{formatBytes(file.size)}</td>
                      <td>
                        {file.uploaded ? (
                          <div className={localStyles.cdnCell}>
                            <span className={`${localStyles.statusPill} ${localStyles.levelSuccess}`}>Đã tải</span>
                            {file.cdnUrl && (
                              <a href={file.cdnUrl} target="_blank" rel="noopener noreferrer" className={localStyles.cdnLink}>
                                {file.cdnUrl}
                              </a>
                            )}
                          </div>
                        ) : (
                          <span className={localStyles.statusPill}>Chờ tải lên</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className={baseStyles.emptyState}>
              <FiFolder aria-hidden="true" />
              <h3>Chưa có danh sách ảnh đã quét</h3>
              <p>Nhập đường dẫn thư mục ở cột bên trái và nhấn “Quét thư mục”.</p>
            </div>
          )}
        </section>
      </div>

      <section className={baseStyles.progressBox} data-tone={notice.tone} aria-label="Trạng thái thao tác">
        <div>
          <FiInfo aria-hidden="true" />
          <p role="status" aria-live="polite">{notice.text}</p>
        </div>
      </section>

      <details className={baseStyles.detail}>
        <summary>Cơ chế hoạt động & lưu ý khi upload hàng loạt lên Haravan</summary>
        <div className={baseStyles.detailBody}>
          <p>
            Công cụ sử dụng Playwright với persistent profile (<code>.haravan-profile/</code>) để giữ phiên đăng nhập Haravan giữa các lần chạy.
            Thay vì dùng thời gian chờ cố định, hệ thống lắng nghe trực tiếp phản hồi từ API <code>/admin/call/com_api/files/media/storage/upload</code> để xác nhận chính xác từng file và thu thập URL <code>cdn.hstatic.net</code>.
          </p>
          <p>
            Lịch sử các ảnh đã upload thành công được lưu vào <code>upload-history.json</code> ngay sau mỗi batch. Khi chạy lại với tùy chọn <strong>Bỏ qua ảnh đã tải trước đó</strong>, hệ thống tự động bỏ qua ảnh cũ và chỉ tải ảnh mới thêm vào thư mục.
          </p>
        </div>
      </details>

      {manageModalOpen && (
        <HaravanSitesModal
          sites={sites}
          selectedSiteId={activeSite.id}
          storageSource={sitesSource}
          onSelectSite={setSelectedSiteId}
          onSitesUpdated={handleSitesUpdated}
          onClose={() => setManageModalOpen(false)}
        />
      )}
    </div>
  );
}
