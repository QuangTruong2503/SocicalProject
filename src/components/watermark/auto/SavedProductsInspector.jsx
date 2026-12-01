import { useEffect, useMemo, useRef, useState } from 'react';
import { slugifyFileName } from '../../../utils/aiImageNaming.js';

function isTodayIso(iso) {
  if (!iso) return false;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return false;
  const now = new Date();
  return date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate();
}

function formatSavedTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  });
}

function SavedImageTile({
  item,
  locked,
  readSavedImageFile,
  onZoom,
  onRenameFile,
  onRerunImage,
  canRerun,
}) {
  const [thumbUrl, setThumbUrl] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftBase, setDraftBase] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [renameError, setRenameError] = useState(null);

  useEffect(() => {
    let active = true;
    let objectUrl = null;
    setLoadFailed(false);
    readSavedImageFile(item)
      .then((file) => {
        if (!active) return;
        if (!file) {
          setLoadFailed(true);
          return;
        }
        objectUrl = URL.createObjectURL(file);
        setThumbUrl(objectUrl);
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [item, readSavedImageFile]);

  const startRename = () => {
    setDraftBase(item.outputName.replace(/\.jpg$/i, ''));
    setRenameError(null);
    setEditing(true);
  };

  const commitRename = async (event) => {
    event.preventDefault();
    const clean = slugifyFileName(draftBase);
    if (!clean) {
      setRenameError('Tên file không hợp lệ.');
      return;
    }
    setRenaming(true);
    setRenameError(null);
    try {
      await onRenameFile(item, clean);
      setEditing(false);
    } catch (error) {
      setRenameError(error.message || 'Không đổi được tên file.');
    } finally {
      setRenaming(false);
    }
  };

  return (
    <article className={`wma-saved-tile${item.needsReview ? ' is-review' : ''}${item.isCurrentRun ? ' is-fresh' : ''}`}>
      <button
        type="button"
        className="wma-saved-thumb"
        onClick={() => thumbUrl && onZoom({
          url: thumbUrl,
          title: item.outputName,
          kicker: `${item.storeName} · ${item.productName}`,
        })}
        disabled={!thumbUrl}
        aria-label={`Phóng to ${item.outputName}`}
      >
        {thumbUrl ? (
          <img src={thumbUrl} alt={item.outputName} loading="lazy" />
        ) : (
          <span className="wm-muted-text">{loadFailed ? 'Không đọc được ảnh' : 'Đang tải…'}</span>
        )}
      </button>

      <div className="wma-saved-body">
        <div className="wma-saved-badges">
          {item.isCurrentRun && <span className="wma-chip wma-chip--result-new">Vừa lưu</span>}
          {!item.verifiedAt && !item.isCurrentRun && <span className="wma-chip wma-chip--waiting">Chưa duyệt</span>}
          {item.reusedAi && <span className="wma-chip wma-chip--reused">Tái sử dụng AI</span>}
          {item.needsReview && <span className="wma-chip wma-chip--review">Cần kiểm tra</span>}
        </div>

        {editing ? (
          <form className="wma-saved-rename" onSubmit={commitRename}>
            <input
              type="text"
              className="wm-input"
              value={draftBase}
              onChange={(event) => setDraftBase(event.target.value)}
              disabled={renaming}
              aria-label="Tên file mới (không cần .jpg)"
              autoFocus
            />
            <div className="wma-saved-rename-actions">
              <button type="submit" className="wm-btn-primary wm-btn-small" disabled={renaming}>
                {renaming ? 'Đang lưu…' : 'Lưu tên'}
              </button>
              <button type="button" className="wm-btn-outline wm-btn-small" onClick={() => setEditing(false)} disabled={renaming}>
                Hủy
              </button>
            </div>
            {renameError && <p className="wma-row-error">{renameError}</p>}
          </form>
        ) : (
          <>
            <p className="wma-saved-name" title={item.outputName}>{item.outputName}</p>
            <p className="wma-saved-source">
              {item.sourceName && <span title={`Ảnh nguồn: ${item.sourceName}`}>Gốc: {item.sourceName}</span>}
              {item.savedAt && <span>{formatSavedTime(item.savedAt)}</span>}
            </p>
            <div className="wma-saved-tile-actions">
              <button type="button" className="wm-btn-outline wm-btn-small" onClick={startRename} disabled={locked}>
                Đổi tên
              </button>
              {canRerun && (
                <button type="button" className="wm-btn-outline wm-btn-small" onClick={() => onRerunImage(item)} disabled={locked}>
                  Chạy lại
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </article>
  );
}

function ProductInspectionGroup({
  group,
  stores,
  locked,
  readSavedImageFile,
  onZoom,
  onToggleVerify,
  onRenameFile,
  onRerunImage,
  canRerunItem,
}) {
  const storeTabs = useMemo(() => {
    const map = new Map();
    for (const item of group.items) {
      const list = map.get(item.storeId) ?? [];
      list.push(item);
      map.set(item.storeId, list);
    }
    return stores
      .filter((store) => map.has(store.id))
      .map((store) => {
        const items = map.get(store.id);
        return {
          store,
          items,
          verified: items.length > 0 && items.every((entry) => Boolean(entry.verifiedAt)),
          hasFresh: items.some((entry) => entry.isCurrentRun),
          reviewCount: items.filter((entry) => entry.needsReview).length,
        };
      });
  }, [group.items, stores]);

  const [activeStoreId, setActiveStoreId] = useState(null);
  const currentTab = storeTabs.find((tab) => tab.store.id === activeStoreId) ?? storeTabs[0] ?? null;
  const [verifying, setVerifying] = useState(false);

  if (!currentTab) return null;

  const handleVerifyClick = async () => {
    setVerifying(true);
    try {
      await onToggleVerify({
        store: currentTab.store,
        productFolderName: group.productFolderName,
        productName: group.productName,
        verified: !currentTab.verified,
      });
    } finally {
      setVerifying(false);
    }
  };

  return (
    <section className="wma-inspect-group">
      <header className="wma-inspect-group-head">
        <div>
          <h3>{group.productName}</h3>
          <p className="wma-hint">
            Đã có ở {storeTabs.length} cửa hàng · Đang xem: <strong>{currentTab.store.name}</strong> ({currentTab.items.length} ảnh)
          </p>
        </div>

        <div className="wma-inspect-group-controls">
          <div className="wma-inspect-store-tabs" role="tablist" aria-label={`Cửa hàng của ${group.productName}`}>
            {storeTabs.map((tab) => (
              <button
                key={tab.store.id}
                type="button"
                role="tab"
                aria-selected={tab.store.id === currentTab.store.id}
                className="wma-filter-btn wma-store-tab-btn"
                style={{ '--wma-store-color': tab.store.color }}
                onClick={() => setActiveStoreId(tab.store.id)}
              >
                <span className="wma-store-dot" aria-hidden="true" />
                {tab.store.name}
                <span>{tab.items.length}</span>
                {tab.verified && <span className="wma-verified-tick" title="Đã duyệt">✓</span>}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={currentTab.verified ? 'wm-btn-outline wm-btn-small' : 'wm-btn-primary wm-btn-small'}
            onClick={handleVerifyClick}
            disabled={locked || verifying}
          >
            {verifying ? 'Đang cập nhật…' : (currentTab.verified ? 'Đã duyệt ✓ (Bỏ duyệt)' : 'Đánh dấu đã duyệt')}
          </button>
        </div>
      </header>

      <div className="wma-saved-grid">
        {currentTab.items.map((item) => (
          <SavedImageTile
            key={item.id}
            item={item}
            locked={locked}
            readSavedImageFile={readSavedImageFile}
            onZoom={onZoom}
            onRenameFile={onRenameFile}
            onRerunImage={onRerunImage}
            canRerun={canRerunItem(item)}
          />
        ))}
      </div>
    </section>
  );
}

/**
 * Step 4: Inspect newly saved / unverified product outputs directly from disk,
 * compare across stores A / C / D, rename inline, re-run, and mark verified.
 */
export default function SavedProductsInspector({
  items,
  stores,
  locked,
  hasCurrentRunItems,
  readSavedImageFile,
  onZoom,
  onToggleVerify,
  onRenameFile,
  onRerunImage,
  canRerunItem,
  onCopyMultiReport,
  onDownloadMultiCsv,
  onDownloadMultiJson,
  onExportSavedRenameExcel,
  onImportSavedRenameExcel,
  batchRenameBusy = false,
  batchRenameError = null,
}) {
  const renameFileInputRef = useRef(null);
  const [filterMode, setFilterMode] = useState(null);
  const [storeFilter, setStoreFilter] = useState('all');
  const [search, setSearch] = useState('');

  const counts = useMemo(() => ({
    all: items.length,
    currentRun: items.filter((item) => item.isCurrentRun).length,
    unverified: items.filter((item) => !item.verifiedAt).length,
    today: items.filter((item) => isTodayIso(item.savedAt)).length,
    review: items.filter((item) => item.needsReview).length,
    verified: items.filter((item) => Boolean(item.verifiedAt)).length,
  }), [items]);

  const requestedFilter = filterMode ?? (hasCurrentRunItems ? 'current_run' : 'unverified');
  const effectiveFilter = requestedFilter === 'current_run' && counts.currentRun === 0 ? 'unverified' : requestedFilter;

  const filteredItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    return items.filter((item) => {
      if (storeFilter !== 'all' && item.storeId !== storeFilter) return false;
      if (effectiveFilter === 'current_run' && !item.isCurrentRun) return false;
      if (effectiveFilter === 'unverified' && item.verifiedAt) return false;
      if (effectiveFilter === 'today' && !isTodayIso(item.savedAt)) return false;
      if (effectiveFilter === 'review' && !item.needsReview) return false;
      if (query) {
        const hay = `${item.productName} ${item.outputName} ${item.sourceName} ${item.storeName}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }, [items, storeFilter, effectiveFilter, search]);

  const productGroups = useMemo(() => {
    const map = new Map();
    for (const item of filteredItems) {
      const existing = map.get(item.productKey);
      if (existing) existing.items.push(item);
      else map.set(item.productKey, { productKey: item.productKey, productName: item.productName, productFolderName: item.productFolderName, items: [item] });
    }
    return [...map.values()];
  }, [filteredItems]);

  if (!stores.length) return null;

  return (
    <section className="wm-card wma-step wma-inspector" aria-labelledby="wma-step-inspect">
      <header className="wma-step-head">
        <span className="wma-step-num" aria-hidden="true">4</span>
        <div>
          <h2 id="wma-step-inspect">Kiểm tra sản phẩm mới lưu</h2>
          <p>
            Xem trực tiếp ảnh đã đóng logo trong <code>Result/&lt;Cửa hàng&gt;</code>, đối chiếu giữa các cửa hàng, đổi tên file tại chỗ và đánh dấu đã duyệt.
          </p>
        </div>
      </header>

      {items.length === 0 ? (
        <p className="wma-empty">
          Chưa có ảnh đã lưu nào trong thư mục cửa hàng. Sau khi bấm <strong>Bắt đầu xử lý</strong> (hoặc chọn thư mục cha đã có Result), ảnh mới lưu sẽ hiện tại đây để bạn kiểm tra.
        </p>
      ) : (
        <>
          <div className="wma-inspect-toolbar">
            <div className="wma-list-filters" role="group" aria-label="Lọc ảnh mới lưu">
              {counts.currentRun > 0 && (
                <button
                  type="button"
                  className="wma-filter-btn"
                  aria-pressed={effectiveFilter === 'current_run'}
                  onClick={() => setFilterMode('current_run')}
                >
                  Vừa lưu lượt này<span>{counts.currentRun}</span>
                </button>
              )}
              <button
                type="button"
                className="wma-filter-btn"
                aria-pressed={effectiveFilter === 'unverified'}
                onClick={() => setFilterMode('unverified')}
              >
                Chưa duyệt<span>{counts.unverified}</span>
              </button>
              <button
                type="button"
                className="wma-filter-btn"
                aria-pressed={effectiveFilter === 'today'}
                onClick={() => setFilterMode('today')}
              >
                Lưu hôm nay<span>{counts.today}</span>
              </button>
              <button
                type="button"
                className="wma-filter-btn"
                aria-pressed={effectiveFilter === 'review'}
                onClick={() => setFilterMode('review')}
              >
                Cần kiểm tra<span>{counts.review}</span>
              </button>
              <button
                type="button"
                className="wma-filter-btn"
                aria-pressed={effectiveFilter === 'all'}
                onClick={() => setFilterMode('all')}
              >
                Tất cả<span>{counts.all}</span>
              </button>
            </div>

            <div className="wma-inspect-subbar">
              <div className="wma-list-filters" role="group" aria-label="Lọc theo cửa hàng">
                <button
                  type="button"
                  className="wma-filter-btn"
                  aria-pressed={storeFilter === 'all'}
                  onClick={() => setStoreFilter('all')}
                >
                  Mọi cửa hàng
                </button>
                {stores.map((store) => (
                  <button
                    key={store.id}
                    type="button"
                    className="wma-filter-btn wma-store-tab-btn"
                    style={{ '--wma-store-color': store.color }}
                    aria-pressed={storeFilter === store.id}
                    onClick={() => setStoreFilter(store.id)}
                  >
                    <span className="wma-store-dot" aria-hidden="true" />
                    {store.name}
                  </button>
                ))}
              </div>

              <input
                type="search"
                className="wm-input wma-inspect-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Tìm theo tên sản phẩm hoặc tên file…"
                aria-label="Tìm ảnh mới lưu"
              />
            </div>

            <div className="wma-report-actions">
              {typeof onExportSavedRenameExcel === 'function' && (
                <button
                  type="button"
                  className="wm-btn-outline wm-btn-small"
                  onClick={() => onExportSavedRenameExcel(filteredItems.length ? filteredItems : items)}
                  disabled={locked || batchRenameBusy || !items.length}
                >
                  Xuất Excel đổi tên hàng loạt ({filteredItems.length || items.length})
                </button>
              )}
              {typeof onImportSavedRenameExcel === 'function' && (
                <>
                  <button
                    type="button"
                    className="wm-btn-primary wm-btn-small"
                    onClick={() => renameFileInputRef.current?.click()}
                    disabled={locked || batchRenameBusy || !items.length}
                  >
                    {batchRenameBusy ? 'Đang đổi tên hàng loạt…' : 'Nhập Excel đổi tên hàng loạt'}
                  </button>
                  <input
                    ref={renameFileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    hidden
                    aria-label="File Excel đổi tên ảnh đã lưu"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (file) onImportSavedRenameExcel(file);
                    }}
                  />
                </>
              )}
              <button type="button" className="wm-btn-outline wm-btn-small" onClick={() => onCopyMultiReport(filteredItems)} disabled={!filteredItems.length}>
                Sao chép danh sách ({filteredItems.length})
              </button>
              <button type="button" className="wm-btn-outline wm-btn-small" onClick={() => onDownloadMultiCsv(filteredItems)} disabled={!filteredItems.length}>
                Tải CSV đa cửa hàng
              </button>
              <button type="button" className="wm-btn-outline wm-btn-small" onClick={() => onDownloadMultiJson(filteredItems)} disabled={!filteredItems.length}>
                Tải JSON
              </button>
            </div>
            {batchRenameError && <p className="wma-row-error" role="alert">{batchRenameError}</p>}
          </div>

          {productGroups.length === 0 ? (
            <p className="wma-empty">Không có ảnh nào khớp bộ lọc đang chọn.</p>
          ) : (
            <div className="wma-inspect-groups">
              {productGroups.map((group) => (
                <ProductInspectionGroup
                  key={group.productKey}
                  group={group}
                  stores={stores}
                  locked={locked}
                  readSavedImageFile={readSavedImageFile}
                  onZoom={onZoom}
                  onToggleVerify={onToggleVerify}
                  onRenameFile={onRenameFile}
                  onRerunImage={onRerunImage}
                  canRerunItem={canRerunItem}
                />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
