import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getUniqueFileNames, normalizeImageName } from '../../hooks/useWatermarkProcessor';
import ConfirmDialog from '../dialog/ConfirmDialog.jsx';
import AiNamingAccessDialog from './AiNamingAccessDialog.jsx';
import AiRenameModal from './AiRenameModal.jsx';
import ImageLightbox from './ImageLightbox';
import WatermarkModal from './WatermarkModal.jsx';
import { HARAVAN_PRESETS, loadHaravanPreferences, normalizeHaravanPrefix, saveHaravanPreferences } from '../../utils/haravanPreferences.js';
import '../../styles/WatermarkGallery.css';

const BULK_RENAME_TUTORIAL_URL =
  'https://psqfbcgkgafqtsmrgjqu.supabase.co/storage/v1/object/public/ZepLao/huong-dan-doi-ten-file.mp4';
const HARAVAN_PREFIX_GUIDE_IMAGE_URL =
  'https://psqfbcgkgafqtsmrgjqu.supabase.co/storage/v1/object/public/ZepLao/huong-dan-lay-link-haravan.png';

function normalizeDownloadName(fileName) {
  return normalizeImageName(fileName);
}

function normalizeBulkName(fileName) {
  const trimmed = fileName.trim();
  if (!trimmed) return '';
  return normalizeImageName(trimmed);
}

/** @param {string} downloadName final (unique, normalized) file name, as saved in the ZIP */
function joinImageUrl(prefix, downloadName) {
  const normalizedPrefix = prefix.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(normalizedPrefix)) return '';
  return `${normalizedPrefix}/${encodeURIComponent(downloadName)}`;
}

const ROW_GAP = 20;
const DEFAULT_ROW_HEIGHT = 392;

export default function WatermarkGallery({
  results,
  onClear,
  onDownloadAll,
  onRenameFile,
  onRenameFiles,
  onRenameById,
  productName = '',
  aiAccess = null,
  onRequestAiLogin,
  onRemoveResult,
  onResultDownload,
  isProcessing,
  processingProgress,
  downloadProgress,
  isBusy = false,
  onCancel,
}) {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isBulkRenameOpen, setIsBulkRenameOpen] = useState(false);
  const [bulkNames, setBulkNames] = useState('');
  // null | 'modal' (AI dialog) | 'access' (why the account cannot use it)
  const [aiDialogMode, setAiDialogMode] = useState(null);
  const aiStatus = aiAccess?.status ?? 'loading';
  // Suggestions kept when the AI dialog is closed without applying, so reopening costs no new API call.
  const [aiRenameDraft, setAiRenameDraft] = useState(null);
  const [isHaravanLinksOpen, setIsHaravanLinksOpen] = useState(false);
  const [haravanPreferences, setHaravanPreferences] = useState(loadHaravanPreferences);
  const [isAddingHaravan, setIsAddingHaravan] = useState(false);
  const [customHaravanName, setCustomHaravanName] = useState('');
  const [customHaravanPrefix, setCustomHaravanPrefix] = useState('');
  const [haravanOptionError, setHaravanOptionError] = useState('');
  const [haravanStorageError, setHaravanStorageError] = useState('');
  const haravanPrefix = haravanPreferences.selectedPrefix;
  const haravanOptions = [...HARAVAN_PRESETS, ...haravanPreferences.customOptions];
  const [haravanCopyStatus, setHaravanCopyStatus] = useState('idle');
  const [isHaravanPrefixGuideOpen, setIsHaravanPrefixGuideOpen] = useState(false);
  const [previewIndex, setPreviewIndex] = useState(null);
  const [isPreviewClosing, setIsPreviewClosing] = useState(false);
  const [isConfirmClearOpen, setIsConfirmClearOpen] = useState(false);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0, scrollTop: 0 });
  const [rowHeight, setRowHeight] = useState(DEFAULT_ROW_HEIGHT);
  const menuRef = useRef(null);
  const viewportRef = useRef(null);
  const previewCloseTimerRef = useRef(null);
  const isVirtualized = results.length > 24;

  const updateHaravanPreferences = (next) => {
    setHaravanPreferences(next);
    setHaravanCopyStatus('idle');
    setHaravanStorageError(saveHaravanPreferences(next)
      ? '' : 'Trình duyệt chưa lưu được lựa chọn. Bạn vẫn có thể sử dụng trong phiên này.');
  };

  const handleAddHaravanOption = (event) => {
    event.preventDefault();
    const name = customHaravanName.trim();
    const prefix = normalizeHaravanPrefix(customHaravanPrefix);
    if (!name || !prefix) {
      setHaravanOptionError('Nhập tên và URL thư mục hợp lệ (http/https), không kèm tham số hoặc ký tự #.');
      return;
    }
    if (haravanOptions.some((option) => option.prefix === prefix)) {
      setHaravanOptionError('Đường dẫn này đã có trong danh sách. Hãy chọn lựa chọn tương ứng.');
      return;
    }
    if (haravanOptions.some((option) => option.name.toLocaleLowerCase('vi') === name.toLocaleLowerCase('vi'))) {
      setHaravanOptionError('Tên này đã có trong danh sách. Vui lòng dùng tên khác.');
      return;
    }
    updateHaravanPreferences({ customOptions: [...haravanPreferences.customOptions, { name, prefix }], selectedPrefix: prefix });
    setCustomHaravanName('');
    setCustomHaravanPrefix('');
    setHaravanOptionError('');
    setIsAddingHaravan(false);
    document.getElementById('wm-haravan-store')?.focus();
  };

  const closePreview = useCallback(() => {
    if (previewIndex === null || isPreviewClosing) return;

    setIsPreviewClosing(true);
    previewCloseTimerRef.current = window.setTimeout(() => {
      setPreviewIndex(null);
      setIsPreviewClosing(false);
    }, 180);
  }, [isPreviewClosing, previewIndex]);

  const openPreview = useCallback((index) => {
    if (previewCloseTimerRef.current) {
      window.clearTimeout(previewCloseTimerRef.current);
    }
    setIsPreviewClosing(false);
    setPreviewIndex(index);
  }, []);

  // One name per result, de-duplicated the same way as the ZIP, so downloads and
  // Haravan links always point at the same file names.
  const uniqueNames = useMemo(() => getUniqueFileNames(results), [results]);
  const duplicateCount = uniqueNames.filter((name, index) => name !== normalizeDownloadName(results[index].fileName)).length;

  const previewItems = useMemo(() => results.map((result, index) => ({
    url: result.url,
    title: result.fileName,
    kicker: `Ảnh #${index + 1}`,
    downloadName: uniqueNames[index],
  })), [results, uniqueNames]);

  useEffect(() => {
    if (!isMenuOpen) return;

    const handleClickOutside = (event) => {
      if (!menuRef.current?.contains(event.target)) {
        setIsMenuOpen(false);
      }
    };

    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        setIsMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isMenuOpen]);

  // ImageLightbox handles its own keyboard shortcuts; this only locks page scrolling.
  useEffect(() => {
    if (previewIndex === null) return;

    document.body.classList.add('wm-modal-open');
    return () => document.body.classList.remove('wm-modal-open');
  }, [previewIndex]);

  useEffect(() => {
    return () => {
      if (previewCloseTimerRef.current) {
        window.clearTimeout(previewCloseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !isVirtualized) {
      return undefined;
    }

    const updateViewport = () => {
      setViewportSize({
        width: viewport.clientWidth,
        height: viewport.clientHeight,
        scrollTop: viewport.scrollTop,
      });
      // Measure a real card so the window math follows the CSS instead of a constant.
      const cardHeight = viewport.querySelector('.wm-result-card')?.getBoundingClientRect().height;
      if (cardHeight) setRowHeight(Math.round(cardHeight) + ROW_GAP);
    };

    updateViewport();

    const resizeObserver = new ResizeObserver(updateViewport);
    resizeObserver.observe(viewport);
    viewport.addEventListener('scroll', updateViewport, { passive: true });

    return () => {
      resizeObserver.disconnect();
      viewport.removeEventListener('scroll', updateViewport);
    };
  }, [isVirtualized, results.length]);

  const virtualizedWindow = useMemo(() => {
    if (!isVirtualized || viewportSize.width === 0 || viewportSize.height === 0) {
      return {
        startIndex: 0,
        endIndex: results.length,
        topPadding: 0,
        bottomPadding: 0,
        columnCount: 0,
      };
    }

    const gap = ROW_GAP;
    const minCardWidth = 220;
    const overscanRows = 2;
    const columnCount = Math.max(1, Math.floor((viewportSize.width + gap) / (minCardWidth + gap)));
    const totalRows = Math.ceil(results.length / columnCount);
    const visibleStartRow = Math.min(totalRows - 1, Math.max(0, Math.floor(viewportSize.scrollTop / rowHeight) - overscanRows));
    const visibleEndRow = Math.min(
      totalRows,
      Math.ceil((viewportSize.scrollTop + viewportSize.height) / rowHeight) + overscanRows
    );
    const startIndex = visibleStartRow * columnCount;
    const endIndex = Math.min(results.length, visibleEndRow * columnCount);

    return {
      startIndex,
      endIndex,
      topPadding: Math.max(0, visibleStartRow * rowHeight - gap),
      bottomPadding: Math.max(0, (totalRows - visibleEndRow) * rowHeight - gap),
      columnCount,
    };
  }, [isVirtualized, results.length, rowHeight, viewportSize.height, viewportSize.scrollTop, viewportSize.width]);

  const visibleResults = isVirtualized
    ? results.slice(virtualizedWindow.startIndex, virtualizedWindow.endIndex)
    : results;
  const progressTotal = Number(processingProgress?.total) || 0;
  const progressCurrent = Math.min(
    Number(processingProgress?.current) || 0,
    progressTotal || Number(processingProgress?.current) || 0
  );
  const progressPercent = progressTotal > 0 ? Math.round((progressCurrent / progressTotal) * 100) : 0;
  const downloadTotal = Number(downloadProgress?.total) || 0;
  const downloadCurrent = Math.min(
    Number(downloadProgress?.current) || 0,
    downloadTotal || Number(downloadProgress?.current) || 0
  );
  const downloadPercent = Number(downloadProgress?.percent) || (downloadTotal > 0
    ? Math.round((downloadCurrent / downloadTotal) * 100)
    : 0);

  const handleDownload = (mode) => {
    onDownloadAll(mode);
    setIsMenuOpen(false);
  };

  const parsedBulkNames = useMemo(
    () => bulkNames.split(/\r?\n/).map(normalizeBulkName).filter(Boolean),
    [bulkNames]
  );

  const haravanLinks = useMemo(
    () => uniqueNames.map((name) => joinImageUrl(haravanPrefix, name)).filter(Boolean).join('\n'),
    [haravanPrefix, uniqueNames]
  );

  const handleCopyHaravanLinks = async () => {
    if (!haravanLinks) return;

    try {
      await navigator.clipboard.writeText(haravanLinks);
      setHaravanCopyStatus('copied');
    } catch {
      setHaravanCopyStatus('error');
    }
  };

  const handleBulkRename = () => {
    if (onRenameFiles) onRenameFiles(parsedBulkNames.slice(0, results.length));
    else parsedBulkNames.slice(0, results.length).forEach((fileName, index) => onRenameFile?.(index, fileName));
    setIsBulkRenameOpen(false);
    setBulkNames('');
  };

  if (results.length === 0 && !isProcessing) return null;

  const showSkeletons = isProcessing && results.length === 0;
  // Keep model/prompt settings, but only restore names for current result IDs.
  const hasSavedAiNames = aiRenameDraft && results.some((result) => aiRenameDraft.entries[result.id]);
  const activeAiRenameDraft = aiRenameDraft && {
    ...aiRenameDraft,
    entries: Object.fromEntries(results.filter((result) => aiRenameDraft.entries[result.id])
      .map((result) => [result.id, aiRenameDraft.entries[result.id]])),
  };
  // Accounts without access get an explanation instead of the AI dialog, unless
  // they already have suggestions to review (kept; generation is disabled).
  // Once open, the AI dialog stays open if access is later refused, so edits survive.
  const handleOpenAiRename = () => {
    if (aiStatus === 'loading') return;
    setAiDialogMode(aiStatus === 'allowed' || hasSavedAiNames ? 'modal' : 'access');
  };
  const closeAiRename = () => setAiDialogMode(null);
  if (aiDialogMode === 'access' && aiStatus === 'allowed') setAiDialogMode('modal'); // re-check succeeded
  const showAiRenameModal = Boolean(onRenameById) && aiDialogMode === 'modal';
  const showAiAccessDialog = Boolean(onRenameById) && aiDialogMode === 'access';

  return (
    <div className="wm-gallery-section">
      <div className="wm-gallery-header" inert={isBusy || undefined}>
        <div className="wm-gallery-heading">
          <h5 className="wm-gallery-title">
            <span className="wm-inline-icon" aria-hidden="true">▦</span>
            Kết quả
            <span className="wm-badge">{results.length}</span>
          </h5>
          <button
            className="wm-bulk-rename-button"
            type="button"
            onClick={() => setIsBulkRenameOpen(true)}
            disabled={results.length === 0 || !onRenameFile}
          >
            <span className="wm-bulk-rename-button-icon" aria-hidden="true">✦</span>
            <span>Thêm tên ảnh hàng loạt</span>
          </button>
          {onRenameById && (
            <button
              className="wm-bulk-rename-button wm-ai-rename-button"
              type="button"
              onClick={handleOpenAiRename}
              disabled={results.length === 0 || aiStatus === 'loading'}
              aria-haspopup="dialog"
              aria-busy={aiStatus === 'loading' || undefined}
              title={aiStatus === 'loading' ? 'Đang kiểm tra quyền…' : undefined}
            >
              <span className="wm-bulk-rename-button-icon" aria-hidden="true">
                {aiStatus === 'loading' ? <span className="wm-ai-button-spinner" /> : 'AI'}
              </span>
              <span>Đặt tên bằng AI</span>
            </button>
          )}
          <button
            className="wm-bulk-rename-button wm-haravan-link-button"
            type="button"
            onClick={() => {
              setHaravanCopyStatus('idle');
              setIsHaravanLinksOpen(true);
            }}
            disabled={results.length === 0}
          >
            <span className="wm-bulk-rename-button-icon" aria-hidden="true">↗</span>
            <span>Lấy link Haravan nhanh</span>
          </button>
        </div>

        <div className="wm-gallery-actions">
          <div className="wm-download-menu" ref={menuRef}>
            {/* Disclosure (not an ARIA menu): plain buttons, Tab to move, Escape to close. */}
            <button
              className="wm-download-menu-button"
              type="button"
              aria-expanded={isMenuOpen}
              aria-controls="wm-download-options"
              onClick={() => setIsMenuOpen((open) => !open)}
              disabled={results.length === 0}
            >
              <span className="wm-inline-icon" aria-hidden="true">↓</span>
              <strong>Tải tất cả</strong>
            </button>
            {isMenuOpen && (
            <ul className="wm-dropdown" id="wm-download-options">
              <li>
                <button className="wm-dropdown-item" onClick={() => handleDownload('full')} type="button">
                  <span className="wm-inline-icon" aria-hidden="true">□</span>
                  <div>
                    <div className="wm-dropdown-title">Kích thước đã tạo</div>
                    <small className="wm-muted-text">Cạnh dài tối đa 4096px</small>
                  </div>
                </button>
              </li>
              <li>
                <button className="wm-dropdown-item" onClick={() => handleDownload('1200-jpg')} type="button">
                  <span className="wm-inline-icon" aria-hidden="true">★</span>
                  <div>
                    <div className="wm-dropdown-title">Đề xuất: 1200 px · JPG</div>
                    <small className="wm-muted-text">Giảm dung lượng 100–250 KB · giữ nguyên độ nét</small>
                  </div>
                </button>
              </li>
              <li>
                <button className="wm-dropdown-item" onClick={() => handleDownload('1200-webp')} type="button">
                  <span className="wm-inline-icon" aria-hidden="true">★</span>
                  <div>
                    <div className="wm-dropdown-title">Đề xuất: 1200 px · WebP</div>
                    <small className="wm-muted-text">Giảm dung lượng 100–250 KB · giữ nguyên độ nét</small>
                  </div>
                </button>
              </li>
              <li>
                <button className="wm-dropdown-item" onClick={() => handleDownload('800x600')} type="button">
                  <span className="wm-inline-icon" aria-hidden="true">▭</span>
                  <div>
                    <div className="wm-dropdown-title">800 × 600 px</div>
                    <small className="wm-muted-text">Thêm viền trắng cho vừa khung · web &amp; mạng xã hội</small>
                  </div>
                </button>
              </li>
            </ul>
            )}
          </div>

          <button
            className="wm-btn-outline-danger"
            type="button"
            onClick={() => setIsConfirmClearOpen(true)}
            disabled={results.length === 0}
          >
            <span className="wm-inline-icon" aria-hidden="true">×</span>
            Xóa kết quả
          </button>
        </div>
      </div>

      {duplicateCount > 0 && !isBusy && (
        <div className="wm-inline-banner wm-duplicate-banner" role="status">
          <span className="wm-inline-icon" aria-hidden="true">!</span>
          <span>
            {duplicateCount} ảnh trùng tên với ảnh khác nên sẽ được lưu kèm hậu tố “-2”, “-3”… (ZIP, tải từng ảnh và link Haravan đều dùng cùng tên này).
          </span>
        </div>
      )}

      {isProcessing && (
        <div className="wm-processing-bar" role="status" aria-live="polite">
          <div className="wm-processing-track" aria-hidden="true">
            <div className="wm-processing-inner" style={{ width: `${progressPercent}%` }} />
          </div>
          <div className="wm-processing-copy">
            <strong>{progressCurrent}/{progressTotal || '?'} ảnh đã xong</strong>
            <span>
              {progressTotal > 0 ? `Đang tạo ảnh watermark, khoảng ${progressPercent}%` : 'Đang tạo ảnh watermark…'}
              {results.length > 0 && ' · ảnh đã xong hiện ngay bên dưới'}
            </span>
          </div>
          {onCancel && (
            <button type="button" className="wm-btn-outline wm-btn-small wm-progress-cancel" onClick={onCancel}>
              Dừng lại
            </button>
          )}
        </div>
      )}

      {downloadProgress && (
        <div className="wm-processing-bar wm-download-progress" role="status" aria-live="polite">
          <div className="wm-processing-track" aria-hidden="true">
            <div className="wm-processing-inner" style={{ width: `${downloadPercent}%` }} />
          </div>
          <div className="wm-processing-copy">
            <strong>{downloadCurrent}/{downloadTotal || '?'} đã sẵn sàng</strong>
            <span>{downloadProgress.message || 'Đang chuẩn bị file tải xuống…'}</span>
          </div>
          {onCancel && (
            <button type="button" className="wm-btn-outline wm-btn-small wm-progress-cancel" onClick={onCancel}>
              Hủy tải xuống
            </button>
          )}
        </div>
      )}

      {showSkeletons ? (
        <div className="wm-result-grid wm-result-grid--skeleton" aria-hidden="true">
          {Array.from({ length: 8 }).map((_, index) => (
            <SkeletonResultCard key={index} />
          ))}
        </div>
      ) : (
        <div
          ref={viewportRef}
          inert={isBusy || undefined}
          className={`wm-result-viewport${isVirtualized ? ' is-virtualized' : ''}`}
          style={isVirtualized ? { maxHeight: 'min(82vh, 920px)' } : undefined}
        >
          <div
            className="wm-result-grid"
            style={isVirtualized ? { gridTemplateColumns: `repeat(${virtualizedWindow.columnCount || 1}, minmax(0, 1fr))` } : undefined}
          >
            {isVirtualized && virtualizedWindow.topPadding > 0 && (
              <div
                className="wm-result-grid-spacer"
                style={{ height: `${virtualizedWindow.topPadding}px`, gridColumn: '1 / -1' }}
                aria-hidden="true"
              />
            )}

            {visibleResults.map((r, i) => {
              const index = isVirtualized ? virtualizedWindow.startIndex + i : i;
              return (
                <ResultCard
                  key={r.url}
                  result={r}
                  index={index}
                  downloadName={uniqueNames[index]}
                  onRenameFile={onRenameFile}
                  onRemoveResult={onRemoveResult}
                  onDownloaded={onResultDownload}
                  onPreview={() => openPreview(index)}
                  style={{ animationDelay: `${Math.min(i, 7) * 35}ms` }}
                />
              );
            })}

            {isVirtualized && virtualizedWindow.bottomPadding > 0 && (
              <div
                className="wm-result-grid-spacer"
                style={{ height: `${virtualizedWindow.bottomPadding}px`, gridColumn: '1 / -1' }}
                aria-hidden="true"
              />
            )}
          </div>
        </div>
      )}

      {previewIndex !== null && previewItems.length > 0 && (
        <ImageLightbox
          items={previewItems}
          initialIndex={previewIndex}
          isClosing={isPreviewClosing}
          onClose={closePreview}
        />
      )}

      {isConfirmClearOpen && (
        <ConfirmDialog
          title={`Xóa ${results.length} ảnh đã tạo?`}
          message="Các ảnh chưa tải xuống sẽ mất và phải tạo lại. Ảnh nguồn và cài đặt vẫn được giữ."
          confirmLabel="Xóa kết quả"
          danger
          onConfirm={() => {
            setIsConfirmClearOpen(false);
            onClear();
          }}
          onCancel={() => setIsConfirmClearOpen(false)}
        />
      )}

      {isBulkRenameOpen && (
        <WatermarkModal
          onClose={() => setIsBulkRenameOpen(false)}
          labelledBy="wm-bulk-rename-title"
          backdropClassName="wm-bulk-rename-backdrop"
          className="wm-bulk-rename-modal"
        >
            <div className="wm-bulk-rename-header">
              <div className="wm-bulk-rename-heading">
                <span className="wm-bulk-rename-hero-icon" aria-hidden="true">✦</span>
                <div>
                  <span className="wm-bulk-rename-eyebrow">Đổi tên nhanh</span>
                  <strong id="wm-bulk-rename-title">Thêm tên ảnh hàng loạt</strong>
                  <p>Dán danh sách tên và hệ thống sẽ ghép lần lượt với từng ảnh.</p>
                </div>
              </div>
              <button
                className="wm-bulk-rename-close"
                type="button"
                onClick={() => setIsBulkRenameOpen(false)}
                aria-label="Đóng"
              >
                ×
              </button>
            </div>
            <div className="wm-bulk-rename-guide">
              <span><b>1</b> Mỗi tên một dòng</span>
              <span><b>2</b> Theo thứ tự ảnh #1, #2…</span>
              <span><b>3</b> Tự thêm đuôi .jpg</span>
            </div>
            <label className="wm-bulk-rename-field">
              <span className="wm-bulk-rename-field-label">
                <strong>Danh sách tên ảnh</strong>
                <small>{parsedBulkNames.length} tên đã nhập</small>
              </span>
              <textarea
                className="wm-bulk-rename-textarea"
                value={bulkNames}
                onChange={(event) => setBulkNames(event.target.value)}
                placeholder={'Áo sơ mi trắng\nÁo sơ mi xanh\nÁo sơ mi hồng'}
                rows={10}
                data-dialog-initial
              />
            </label>
            <div className="wm-bulk-rename-summary" aria-live="polite">
              <span>
                {Math.min(parsedBulkNames.length, results.length)}/{results.length} ảnh sẽ được đổi tên
              </span>
              {parsedBulkNames.length > results.length && (
                <span>{parsedBulkNames.length - results.length} tên dư sẽ được bỏ qua</span>
              )}
            </div>
            <div className="wm-bulk-rename-actions">
              <a
                className="wm-bulk-rename-video"
                href={BULK_RENAME_TUTORIAL_URL}
                target="_blank"
                rel="noopener noreferrer"
                title="Mở video hướng dẫn trong tab mới"
              >
                <span aria-hidden="true">▶</span>
                Xem video hướng dẫn
              </a>
              <div className="wm-bulk-rename-action-buttons">
              <button
                className="wm-bulk-rename-cancel"
                type="button"
                onClick={() => setIsBulkRenameOpen(false)}
              >
                Hủy
              </button>
              <button
                className="wm-bulk-rename-confirm"
                type="button"
                onClick={handleBulkRename}
                disabled={parsedBulkNames.length === 0}
              >
                Xác nhận đổi tên
              </button>
              </div>
            </div>
        </WatermarkModal>
      )}

      {showAiRenameModal && (
        <AiRenameModal
          results={results}
          defaultProductName={productName}
          draft={activeAiRenameDraft}
          accessStatus={aiStatus}
          allowedModels={aiAccess?.models ?? []}
          accessError={aiAccess?.error}
          onAccessRejected={aiAccess?.reportRejection}
          onRetryAccess={aiAccess?.refresh}
          onRequestLogin={onRequestAiLogin}
          onApply={(namesById, stats, settings) => {
            onRenameById(namesById, stats);
            setAiRenameDraft(settings);
            closeAiRename();
          }}
          onClose={(draft) => {
            setAiRenameDraft(draft);
            closeAiRename();
          }}
        />
      )}

      {showAiAccessDialog && (
        <AiNamingAccessDialog
          status={aiStatus}
          error={aiAccess?.error}
          onRequestLogin={onRequestAiLogin}
          onRetry={aiAccess?.refresh}
          onClose={closeAiRename}
        />
      )}

      {isHaravanLinksOpen && (
        <WatermarkModal
          onClose={() => setIsHaravanLinksOpen(false)}
          labelledBy="wm-haravan-link-title"
          backdropClassName="wm-bulk-rename-backdrop"
          className="wm-bulk-rename-modal wm-haravan-link-modal"
        >
            <div className="wm-bulk-rename-header">
              <div className="wm-bulk-rename-heading">
                <span className="wm-bulk-rename-hero-icon" aria-hidden="true">↗</span>
                <div>
                  <span className="wm-bulk-rename-eyebrow">Haravan</span>
                  <strong id="wm-haravan-link-title">Lấy link hình ảnh nhanh</strong>
                  <p>Ghép đường dẫn thư mục Haravan với tên file của từng sản phẩm.</p>
                </div>
              </div>
              <button
                className="wm-bulk-rename-close"
                type="button"
                onClick={() => setIsHaravanLinksOpen(false)}
                aria-label="Đóng"
              >
                ×
              </button>
            </div>

            <div className="wm-bulk-rename-field">
              <label htmlFor="wm-haravan-store"><strong>Chọn cửa hàng</strong></label>
              <select
                id="wm-haravan-store"
                className="wm-haravan-prefix-input"
                value={haravanPrefix}
                onChange={(event) => updateHaravanPreferences({ ...haravanPreferences, selectedPrefix: event.target.value })}
                data-dialog-initial
              >
                <optgroup label="Có sẵn">
                  {HARAVAN_PRESETS.map((option) => <option key={option.prefix} value={option.prefix}>{option.name}</option>)}
                </optgroup>
                {haravanPreferences.customOptions.length > 0 && <optgroup label="Đã thêm trên trình duyệt này">
                  {haravanPreferences.customOptions.map((option) => <option key={option.prefix} value={option.prefix}>{option.name}</option>)}
                </optgroup>}
              </select>
              <small>Lựa chọn gần nhất và các cửa hàng bạn thêm được lưu trên trình duyệt này.</small>
              <button type="button" className="wm-haravan-prefix-guide-button" aria-expanded={isAddingHaravan} aria-controls="wm-haravan-add-option" onClick={() => {
                setIsAddingHaravan((open) => !open);
                setHaravanOptionError('');
              }}>＋ Thêm lựa chọn khác</button>
            </div>
            {isAddingHaravan && (
              <form id="wm-haravan-add-option" className="wm-haravan-custom-option" onSubmit={handleAddHaravanOption}>
                <label className="wm-bulk-rename-field">
                  <strong>Tên cửa hàng</strong>
                  <input className="wm-haravan-prefix-input" value={customHaravanName} onChange={(event) => setCustomHaravanName(event.target.value)} maxLength={80} placeholder="Ví dụ: Cửa hàng của tôi" required />
                </label>
                <label className="wm-bulk-rename-field">
                  <strong>Đường dẫn thư mục ảnh</strong>
                  <input className="wm-haravan-prefix-input" type="url" value={customHaravanPrefix} onChange={(event) => setCustomHaravanPrefix(event.target.value)} placeholder="https://cdn.hstatic.net/files/…/file/" required />
                </label>
                {haravanOptionError && <p role="alert">{haravanOptionError}</p>}
                <div className="wm-bulk-rename-action-buttons">
                  <button className="wm-bulk-rename-cancel" type="button" onClick={() => setIsAddingHaravan(false)}>Hủy</button>
                  <button className="wm-bulk-rename-confirm" type="submit">Lưu và chọn</button>
                </div>
              </form>
            )}
            {haravanStorageError && <p role="alert">{haravanStorageError}</p>}
            <div className="wm-bulk-rename-field">
              <div className="wm-bulk-rename-field-label">
                <label htmlFor="wm-haravan-prefix"><strong>Tiền tố hình ảnh trên Haravan</strong></label>
                <button
                  className="wm-haravan-prefix-guide-button"
                  type="button"
                  aria-expanded={isHaravanPrefixGuideOpen}
                  aria-controls="wm-haravan-prefix-guide"
                  onClick={() => setIsHaravanPrefixGuideOpen((open) => !open)}
                >
                  <span aria-hidden="true">?</span>
                  Cách lấy tiền tố
                </button>
              </div>
              <input
                id="wm-haravan-prefix"
                className="wm-haravan-prefix-input"
                type="url"
                value={haravanPrefix}
                readOnly
              />
            </div>
            {isHaravanPrefixGuideOpen && (
              <div className="wm-haravan-prefix-guide" id="wm-haravan-prefix-guide">
                <strong>Cách lấy:</strong>
                <span>Mở một hình đã tải lên Haravan và sao chép link hình ảnh.</span>
                <span>Xóa tên file ở cuối link, chỉ giữ lại phần đường dẫn thư mục.</span>
                <code>https://cdn.hstatic.net/files/200001198818/file/</code>
                <a
                  className="wm-haravan-prefix-guide-image"
                  href={HARAVAN_PREFIX_GUIDE_IMAGE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span aria-hidden="true">▧</span>
                  Xem hình hướng dẫn
                </a>
              </div>
            )}

            <label className="wm-bulk-rename-field wm-haravan-result-field">
              <span className="wm-bulk-rename-field-label">
                <strong>Danh sách link hình ảnh</strong>
                <small>{haravanLinks ? results.length : 0} link</small>
              </span>
              <textarea
                className="wm-bulk-rename-textarea wm-haravan-links-textarea"
                value={haravanLinks}
                placeholder="Nhập tiền tố phía trên để tạo danh sách link..."
                rows={3}
                readOnly
              />
            </label>

            <div className="wm-bulk-rename-actions wm-haravan-actions">
              <span className={`wm-haravan-copy-status is-${haravanCopyStatus}`} aria-live="polite">
                {haravanCopyStatus === 'copied' && 'Đã sao chép toàn bộ link.'}
                {haravanCopyStatus === 'error' && 'Không thể sao chép tự động. Hãy chọn và sao chép danh sách.'}
              </span>
              <div className="wm-bulk-rename-action-buttons">
                <button
                  className="wm-bulk-rename-cancel"
                  type="button"
                  onClick={() => setIsHaravanLinksOpen(false)}
                >
                  Đóng
                </button>
                <button
                  className="wm-bulk-rename-confirm"
                  type="button"
                  onClick={handleCopyHaravanLinks}
                  disabled={!haravanLinks}
                >
                  {haravanCopyStatus === 'copied' ? 'Đã sao chép' : 'Sao chép tất cả'}
                </button>
              </div>
            </div>
        </WatermarkModal>
      )}

    </div>
  );
}

function ResultCard({ result, index, downloadName, onPreview, onRenameFile, onRemoveResult, onDownloaded, style }) {
  const isRenamedForDuplicate = downloadName !== normalizeDownloadName(result.fileName);
  const handleDownload = () => {
    const a = document.createElement('a');
    a.href = result.url;
    a.download = downloadName;
    a.click();
    // Usage telemetry only; the download itself never depends on it.
    try {
      onDownloaded?.(result);
    } catch {
      // ignored
    }
  };

  return (
    <div className="wm-result-card wm-result-card--enter" style={style}>
      <div className="wm-result-img-wrap">
        <button
          className="wm-result-image-trigger"
          type="button"
          onClick={onPreview}
          aria-label={`Phóng to ${result.fileName}`}
        >
          <img src={result.thumb || result.url} alt={result.fileName} loading="lazy" decoding="async" />
        </button>
        <div className="wm-result-overlay">
          <div className="wm-result-action-row">
            <button className="wm-result-dl-btn" onClick={handleDownload} type="button">
              <span className="wm-inline-icon" aria-hidden="true">↓</span>
              Tải xuống
            </button>
            {onRemoveResult && (
              <button
                className="wm-result-remove-btn"
                onClick={() => onRemoveResult(index)}
                type="button"
              >
                <span className="wm-inline-icon" aria-hidden="true">×</span>
                Xóa
              </button>
            )}
          </div>
        </div>
      </div>
      <div className="wm-result-meta">
        <div className="wm-result-meta-row">
          <span className="wm-result-name" title={result.fileName}>
            {result.fileName}
          </span>
          <span className="wm-result-num">#{index + 1}</span>
        </div>
        <label className="wm-result-rename">
          <span className="wm-result-rename-label">Đổi tên file</span>
          <input
            className="wm-result-name-input"
            type="text"
            value={result.fileName}
            onChange={(event) => onRenameFile?.(index, event.target.value)}
            placeholder="Nhập tên file mới"
            aria-describedby={isRenamedForDuplicate ? `wm-result-dup-${index}` : undefined}
          />
        </label>
        {isRenamedForDuplicate && (
          <small id={`wm-result-dup-${index}`} className="wm-result-duplicate">
            Trùng tên · sẽ lưu là <b>{downloadName}</b>
          </small>
        )}
      </div>
    </div>
  );
}

function SkeletonResultCard() {
  return (
    <div className="wm-result-card wm-result-card--skeleton">
      <div className="wm-result-img-wrap">
        <div className="wm-skeleton wm-skeleton--image" />
        <div className="wm-result-overlay wm-result-overlay--skeleton">
          <div className="wm-skeleton wm-skeleton--button" />
          <div className="wm-skeleton wm-skeleton--button" />
        </div>
      </div>
      <div className="wm-result-meta">
        <div className="wm-result-meta-row">
          <div className="wm-skeleton wm-skeleton--line wm-skeleton--name" />
          <div className="wm-skeleton wm-skeleton--chip" />
        </div>
        <div className="wm-skeleton wm-skeleton--input" />
      </div>
    </div>
  );
}
