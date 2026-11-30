import { useRef, useState } from 'react';
import { getOutputFolderName } from '../../../utils/watermarkAutoFolderNames.js';

const PRODUCT_STATUS_LABELS = {
  waiting: 'Chờ',
  processing: 'Đang xử lý',
  done: 'Hoàn tất',
  partial: 'Hoàn tất một phần',
  error: 'Lỗi',
  empty: 'Không có ảnh hợp lệ',
  blocked: 'Cần xử lý',
};

export function ProductStatusChip({ product }) {
  const label = product.status === 'blocked' && product.blocked?.code === 'permission' ? 'Chờ cấp quyền' : PRODUCT_STATUS_LABELS[product.status];
  return <span className={`wma-chip wma-chip--${product.status}`}>{label}</span>;
}

function ResultStateChip({ product }) {
  if (product.resultState === 'processed') {
    return (
      <span className="wma-chip wma-chip--result-done" title="Đã có đủ ảnh trong thư mục Result">
        Đã xử lý ({product.resultImageCount} ảnh trong Result)
      </span>
    );
  }
  if (product.resultState === 'partial') {
    return (
      <span className="wma-chip wma-chip--result-partial" title="Số ảnh trong Result ít hơn thư mục gốc (chạy dở hoặc mới thêm ảnh)">
        Thiếu ảnh ({product.resultImageCount}/{product.imageIds.length} trong Result)
      </span>
    );
  }
  if (product.resultState === 'new') {
    return (
      <span className="wma-chip wma-chip--result-new" title="Chưa có trong thư mục Result">
        Mới
      </span>
    );
  }
  return null;
}

const isEligible = (product) => product.imageIds.length > 0 && !product.nameError;

function PermissionBadge({ permission }) {
  if (permission === 'granted') return <span className="wma-perm is-granted">Quyền ghi: đã cấp</span>;
  if (permission === 'denied') return <span className="wma-perm is-denied">Quyền ghi: bị từ chối</span>;
  return <span className="wma-perm is-prompt">Quyền ghi: chưa cấp</span>;
}

function StoreMatrixRow({ product, stores, selectedStoreIds }) {
  if (!stores?.length || !product.storeStates || Object.keys(product.storeStates).length === 0) return null;
  const targeted = new Set(selectedStoreIds ?? []);
  return (
    <div className="wma-store-matrix" aria-label={`Tiến độ theo cửa hàng của ${product.name}`}>
      {stores.map((store) => {
        const entry = product.storeStates[store.id];
        if (!entry) return null;
        const isTargeted = targeted.has(store.id);
        let statusClass = 'is-new';
        let label = `Mới (0/${entry.totalCount})`;
        if (entry.state === 'processed') {
          statusClass = entry.verifiedAt ? 'is-verified' : 'is-done';
          label = entry.verifiedAt
            ? `✓ ${entry.savedCount}/${entry.totalCount} · Đã duyệt`
            : `✓ ${entry.savedCount}/${entry.totalCount} · Mới lưu`;
        } else if (entry.state === 'partial') {
          statusClass = 'is-partial';
          label = `Thiếu (${entry.savedCount}/${entry.totalCount})`;
        } else if (entry.state === 'empty') {
          statusClass = 'is-empty';
          label = 'Trống';
        }
        return (
          <span
            key={store.id}
            className={`wma-matrix-cell ${statusClass}${isTargeted ? ' is-targeted' : ''}`}
            style={{ '--wma-store-color': store.color }}
            title={`${store.name}: ${label}${entry.reviewCount ? ` (${entry.reviewCount} cần kiểm tra)` : ''}`}
          >
            <span className="wma-store-dot" aria-hidden="true" />
            <strong>{store.name}:</strong> {label}
          </span>
        );
      })}
    </div>
  );
}

function ProductRow({ product, stores, selectedStoreIds, locked, bulkPermission, onToggle, onRemove, onRequestPermission, onRescan }) {
  const eligible = isEligible(product);
  const skipped = product.unsupported + product.invalid;
  const checkboxId = `wma-select-${product.id}`;
  const needsRescan = product.blocked?.code === 'not_found' || product.images.some((image) => image.errorCode === 'source_changed');
  const isProcessed = product.resultState === 'processed';

  return (
    <li className={`wma-product${product.selected ? ' is-selected' : ''}${isProcessed && !product.selected ? ' is-processed' : ''}`}>
      <input
        id={checkboxId}
        className="wma-product-check"
        type="checkbox"
        checked={product.selected}
        disabled={locked || !eligible}
        onChange={(event) => onToggle(product.id, event.target.checked)}
      />
      <div className="wma-product-body">
        <div className="wma-product-title">
          <label htmlFor={checkboxId} title={product.name}>{product.name}</label>
          {(!stores || stores.length === 0) && <ResultStateChip product={product} />}
          <ProductStatusChip product={product} />
        </div>
        <span className="wma-product-path" title={product.relativePath}>{product.relativePath}</span>
        <span className="wma-product-id">ID: {product.excelId}</span>
        {product.outputFolderName && <span className="wma-product-output">Folder kết quả: {getOutputFolderName(product)}</span>}
        <StoreMatrixRow product={product} stores={stores} selectedStoreIds={selectedStoreIds} />
        <div className="wma-product-meta">
          <span>{product.imageIds.length} ảnh hợp lệ</span>
          {skipped > 0 && (
            <span title={`${product.unsupported} file không hỗ trợ, ${product.invalid} file hỏng hoặc không đọc được`}>
              {skipped} file bỏ qua
            </span>
          )}
          {product.nestedFolders > 0 && <span>{product.nestedFolders} thư mục con bỏ qua</span>}
          <PermissionBadge permission={product.permission} />
        </div>
        {product.nameError && <p className="wma-row-error">{product.nameError}</p>}
        {product.blocked && <p className="wma-row-error">{product.blocked.message}</p>}
      </div>
      <div className="wma-product-actions">
        {product.permission !== 'granted' && eligible && !bulkPermission && (
          <button type="button" className="wm-btn-outline wm-btn-small" onClick={() => onRequestPermission(product.id)} disabled={locked}>
            Cấp quyền
          </button>
        )}
        {needsRescan && (
          <button type="button" className="wm-btn-outline wm-btn-small" onClick={() => onRescan(product.id)} disabled={locked}>
            Quét lại
          </button>
        )}
        <button
          type="button"
          className="wma-icon-btn"
          onClick={() => onRemove(product.id)}
          disabled={locked}
          aria-label={`Bỏ ${product.name} khỏi danh sách`}
          title="Bỏ khỏi danh sách"
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>
    </li>
  );
}

/**
 * Step 1: add one folder, drop multiple folders, or import a parent folder.
 */
export default function ProductFolderPicker({
  products,
  stores = [],
  selectedStoreIds = [],
  onlyMissingImages = true,
  onOnlyMissingImagesChange,
  legacyResultCount = 0,
  notices,
  picking,
  granting,
  renaming,
  locked,
  supported,
  excelBusy,
  excelError,
  namingStatus,
  namingScope = 'selected',
  onNamingScopeChange,
  onExportFolderNames,
  onImportFolderNames,
  onSuggestFolderNames,
  onAddProduct,
  onDropFolders,
  onAddParent,
  onClear,
  onRemove,
  onToggle,
  onToggleAll,
  onSelectUnprocessed,
  onRequestPermission,
  onRequestAllPermissions,
  onRescan,
  onDismissNotice,
}) {
  const [dragging, setDragging] = useState(false);
  const [listFilter, setListFilter] = useState('all');
  const excelInput = useRef(null);
  const multiStore = stores.length > 0;
  const selected = products.filter((product) => product.selected);
  const selectedImages = selected.reduce((sum, product) => sum + product.imageIds.length, 0);
  const eligible = products.filter(isEligible);
  const missingPermission = eligible.filter((product) => product.permission !== 'granted');
  const bulkPermission = missingPermission.length > 1;
  const allSelected = eligible.length > 0 && eligible.every((product) => product.selected);
  const processedProducts = products.filter((product) => product.resultState === 'processed');
  const unprocessedProducts = products.filter((product) => product.resultState !== 'processed');
  const unverifiedProducts = multiStore
    ? products.filter((product) => Object.values(product.storeStates ?? {}).some((entry) => entry.unverified))
    : [];
  const hasResultDiff = processedProducts.length > 0
    || products.some((product) => product.resultState === 'partial')
    || unverifiedProducts.length > 0;
  const activeFilter = hasResultDiff ? listFilter : 'all';
  const visibleProducts = activeFilter === 'processed'
    ? processedProducts
    : activeFilter === 'unprocessed'
      ? unprocessedProducts
      : activeFilter === 'unverified'
        ? unverifiedProducts
        : products;
  const showScopeToggle = selected.length > 0 && selected.length < products.length && typeof onNamingScopeChange === 'function';
  const namingDisabled = locked || picking || granting || renaming;
  const listLocked = namingDisabled || Boolean(namingStatus?.busy);
  const pickDisabled = !supported || listLocked;

  return (
    <section className="wm-card wma-step" aria-labelledby="wma-step-folders">
      <header className="wma-step-head">
        <span className="wma-step-num" aria-hidden="true">1</span>
        <div>
          <h2 id="wma-step-folders">Chọn thư mục sản phẩm</h2>
          <p>Mỗi thư mục là một sản phẩm, tên thư mục là tên sản phẩm.</p>
        </div>
      </header>

      <div className="wma-picker-actions">
        <button type="button" className="wm-btn-primary" onClick={onAddProduct} disabled={pickDisabled}>
          {picking ? 'Đang đọc thư mục…' : 'Thêm thư mục sản phẩm'}
        </button>
        <button type="button" className="wm-btn-outline" onClick={onAddParent} disabled={pickDisabled}>
          Chọn thư mục cha
        </button>
        {bulkPermission && (
          <button type="button" className="wm-btn-outline" onClick={onRequestAllPermissions} disabled={pickDisabled}>
            {granting ? 'Đang cấp quyền…' : 'Cấp quyền toàn bộ'}
          </button>
        )}
        {products.length > 0 && (
          <button type="button" className="wm-btn-outline wma-btn-quiet" onClick={onClear} disabled={listLocked}>
            Xóa danh sách
          </button>
        )}
      </div>
      <div
        className={`wma-folder-drop${dragging && !pickDisabled ? ' is-dragging' : ''}`}
        role="region"
        aria-label="Thêm nhiều thư mục sản phẩm"
        aria-disabled={pickDisabled}
        aria-busy={picking}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = pickDisabled ? 'none' : 'copy';
          if (!pickDisabled) setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (!pickDisabled) onDropFolders(event.dataTransfer);
        }}
      >
        <strong>{picking ? 'Đang đọc thư mục…' : 'Kéo thả nhiều thư mục sản phẩm vào đây'}</strong>
        <p>Giữ Ctrl hoặc Shift để chọn nhiều thư mục trong File Explorer, rồi kéo thả vào vùng này.</p>
        <p>Hoặc dùng “Chọn thư mục cha” để thêm các thư mục con cùng lúc. Nếu nhiều thư mục chưa có quyền ghi, bấm “Cấp quyền toàn bộ”.</p>
      </div>
      <p className="wma-hint">
        Chỉ xử lý ảnh nằm trực tiếp trong thư mục sản phẩm (JPG, PNG, WebP). Thư mục “Named” và “Result” luôn được bỏ qua khi đọc ảnh.
      </p>

      {products.length > 0 && (
        <div className="wma-folder-excel" aria-busy={excelBusy || renaming}>
          <div className="wma-picker-actions">
            <button type="button" className="wm-btn-primary" disabled={namingDisabled} onClick={onSuggestFolderNames}>
              {namingStatus?.busy || namingStatus?.hasDraft ? 'Mở bản nháp đặt tên AI' : 'Đặt tên folder bằng AI'}
            </button>
            <button type="button" className="wm-btn-outline" disabled={listLocked} onClick={onExportFolderNames}>Xuất Excel tên folder</button>
            <button type="button" className="wm-btn-outline" disabled={listLocked} onClick={() => excelInput.current?.click()}>Nhập Excel tên folder</button>
            <input ref={excelInput} type="file" accept=".xlsx,.xls" hidden aria-label="File Excel tên folder" onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file && !listLocked) onImportFolderNames(file);
            }} />
          </div>
          {showScopeToggle && (
            <div className="wma-scope-bar" role="group" aria-label="Phạm vi đặt tên AI và xuất Excel">
              <span className="wma-hint">Phạm vi AI / Excel:</span>
              <button
                type="button"
                className="wma-filter-btn"
                aria-pressed={namingScope === 'selected'}
                disabled={listLocked}
                onClick={() => onNamingScopeChange('selected')}
              >
                Đang chọn <span>{selected.length}</span>
              </button>
              <button
                type="button"
                className="wma-filter-btn"
                aria-pressed={namingScope === 'all'}
                disabled={listLocked}
                onClick={() => onNamingScopeChange('all')}
              >
                Tất cả <span>{products.length}</span>
              </button>
            </div>
          )}
          {namingStatus?.hasDraft && <p className="wma-hint wma-folder-picker-draft" role="status">
            {namingStatus.busy === 'lookup' ? 'Đang tra cứu · ' : namingStatus.paused ? 'Đã tạm dừng · ' : 'Bản nháp AI · '}
            {namingStatus.completed}/{namingStatus.total} folder có kết quả
          </p>}
          <p className="wma-hint">Khi áp dụng tên mới (từ AI hoặc Excel), công cụ đổi tên cả thư mục gốc bên ngoài Result (khi thêm qua “Chọn thư mục cha”) và dùng cho Result để lần sau tự nhận diện thư mục đã xử lý. Tên trùng với thư mục khác sẽ bị từ chối.</p>
          {renaming && <p className="wma-hint" role="status">Đang đổi tên thư mục trên máy…</p>}
          {excelBusy && !renaming && <p className="wma-hint" role="status">Đang xử lý Excel…</p>}
        </div>
      )}
      {excelError && <p className="wma-row-error" role="alert">{excelError}</p>}

      {notices.length > 0 && (
        <div className="wma-notices">
          {notices.map((notice) => (
            <div key={notice.id} className={`wma-notice wma-notice--${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
              <span>{notice.text}</span>
              <button type="button" onClick={() => onDismissNotice(notice.id)} aria-label="Ẩn thông báo">×</button>
            </div>
          ))}
        </div>
      )}

      {products.length > 0 ? (
        <>
          <div className="wma-list-head">
            <div className="wma-list-controls">
              <label className="wma-check-all">
                <input
                  type="checkbox"
                  checked={allSelected}
                  disabled={listLocked || eligible.length === 0}
                  onChange={(event) => onToggleAll(event.target.checked)}
                />
                Chọn tất cả
              </label>
              {(processedProducts.length > 0 || multiStore) && onSelectUnprocessed && (
                <button
                  type="button"
                  className="wm-btn-outline wm-btn-small"
                  disabled={listLocked}
                  onClick={onSelectUnprocessed}
                >
                  {multiStore ? 'Chỉ chọn phần còn thiếu' : 'Chỉ chọn chưa xử lý'}
                </button>
              )}
              {multiStore && typeof onOnlyMissingImagesChange === 'function' && (
                <label className="wma-check-all wma-skip-existing-toggle">
                  <input
                    type="checkbox"
                    checked={onlyMissingImages}
                    disabled={listLocked}
                    onChange={(event) => onOnlyMissingImagesChange(event.target.checked)}
                  />
                  Bỏ qua ảnh đã có sẵn trong cửa hàng
                </label>
              )}
            </div>
            <span aria-live="polite">
              <strong>{selected.length}</strong> sản phẩm · <strong>{selectedImages}</strong> ảnh đã chọn
            </span>
          </div>
          {multiStore && legacyResultCount > 0 && (
            <p className="wma-hint">
              Phát hiện {legacyResultCount} thư mục kết quả kiểu cũ nằm trực tiếp trong <code>Result/</code> (được giữ nguyên, không bị ghi đè khi lưu vào <code>Result/&lt;Cửa hàng&gt;/</code>).
            </p>
          )}
          {hasResultDiff && (
            <div className="wma-list-filters" role="group" aria-label="Lọc danh sách thư mục">
              <button type="button" className="wma-filter-btn" aria-pressed={activeFilter === 'all'} onClick={() => setListFilter('all')}>
                Tất cả <span>{products.length}</span>
              </button>
              <button type="button" className="wma-filter-btn" aria-pressed={activeFilter === 'unprocessed'} onClick={() => setListFilter('unprocessed')}>
                {multiStore ? 'Còn thiếu ở CH đang chọn' : 'Chưa xử lý'} <span>{unprocessedProducts.length}</span>
              </button>
              {multiStore && unverifiedProducts.length > 0 && (
                <button type="button" className="wma-filter-btn" aria-pressed={activeFilter === 'unverified'} onClick={() => setListFilter('unverified')}>
                  Mới lưu (chưa duyệt) <span>{unverifiedProducts.length}</span>
                </button>
              )}
              <button type="button" className="wma-filter-btn" aria-pressed={activeFilter === 'processed'} onClick={() => setListFilter('processed')}>
                {multiStore ? 'Đã xong CH đang chọn' : 'Đã xử lý'} <span>{processedProducts.length}</span>
              </button>
            </div>
          )}
          <ul className="wma-product-list" aria-label="Thư mục sản phẩm">
            {visibleProducts.map((product) => (
              <ProductRow
                key={product.id}
                product={product}
                stores={stores}
                selectedStoreIds={selectedStoreIds}
                locked={listLocked}
                bulkPermission={bulkPermission}
                onToggle={onToggle}
                onRemove={onRemove}
                onRequestPermission={onRequestPermission}
                onRescan={onRescan}
              />
            ))}
          </ul>
          {visibleProducts.length === 0 && (
            <p className="wma-hint">Không có thư mục nào trong mục lọc này.</p>
          )}
        </>
      ) : (
        <p className="wma-empty">Chưa có thư mục nào. Ví dụ chọn “SanPham” bằng “Chọn thư mục cha” để thêm mọi thư mục sản phẩm bên trong.</p>
      )}
    </section>
  );
}
