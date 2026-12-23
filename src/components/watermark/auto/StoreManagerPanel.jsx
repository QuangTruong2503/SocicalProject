import { useEffect, useMemo, useRef, useState } from 'react';
import WatermarkControls from '../WatermarkControls.jsx';
import { DEFAULT_OPTIONS } from '../../../utils/watermarkOptions.js';
import { OUTPUT_SIZE_PRESETS, getOutputSizePreset } from '../../../utils/watermarkRender.js';
import {
  STORE_COLOR_PALETTE,
  STORE_LIMITS,
  STORE_NAMING_MODES,
  detectStoreNamingCollisions,
  extractStoreRenderOptions,
  normalizeStoreAffix,
  previewStoreFileName,
  suggestStoreAffix,
  suggestStoreFolderCode,
  validateStoreDraft,
} from '../../../utils/watermarkAutoStores.js';

const EMPTY_DRAFT = {
  name: '',
  folderCode: '',
  color: STORE_COLOR_PALETTE[0],
  outputSize: '800x600',
  namingMode: 'reuse',
  namePrefix: '',
  nameSuffix: '',
  customPrompt: '',
  watermarkOptions: extractStoreRenderOptions(DEFAULT_OPTIONS),
  isActive: true,
};

function buildInitialDraft(store, existingCount) {
  if (store) {
    return {
      name: store.name,
      folderCode: store.folderCode,
      color: store.color || STORE_COLOR_PALETTE[0],
      outputSize: store.outputSize || '800x600',
      namingMode: store.namingMode || 'reuse',
      namePrefix: store.namePrefix || '',
      nameSuffix: store.nameSuffix || '',
      customPrompt: store.customPrompt || '',
      watermarkOptions: extractStoreRenderOptions(store.watermarkOptions),
      isActive: store.isActive !== false,
    };
  }
  const nextColor = STORE_COLOR_PALETTE[existingCount % STORE_COLOR_PALETTE.length];
  return { ...EMPTY_DRAFT, color: nextColor, watermarkOptions: extractStoreRenderOptions(DEFAULT_OPTIONS) };
}

function StoreEditorModal({ open, store, existingStores, busy, error, onSave, onClose }) {
  const dialogRef = useRef(null);
  const fileRef = useRef(null);
  const ownedPreviewUrlRef = useRef(null);
  const [draft, setDraft] = useState(() => buildInitialDraft(store, existingStores.length));
  const [touchedCode, setTouchedCode] = useState(() => Boolean(store));
  const [touchedSuffix, setTouchedSuffix] = useState(() => Boolean(store));
  const [logoFile, setLogoFile] = useState(null);
  const [logoPreviewUrl, setLogoPreviewUrl] = useState(() => store?.logoUrl || null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal?.();
    else if (!open && dialog.open) dialog.close?.();
  }, [open]);

  useEffect(() => () => {
    if (ownedPreviewUrlRef.current) {
      URL.revokeObjectURL(ownedPreviewUrlRef.current);
      ownedPreviewUrlRef.current = null;
    }
  }, []);

  const sampleFileName = useMemo(() => previewStoreFileName(draft), [draft]);

  const handleNameChange = (value) => {
    setDraft((current) => ({
      ...current,
      name: value,
      folderCode: touchedCode ? current.folderCode : suggestStoreFolderCode(value),
      nameSuffix: touchedSuffix ? current.nameSuffix : suggestStoreAffix(value),
    }));
  };

  const handleFileChange = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (ownedPreviewUrlRef.current) URL.revokeObjectURL(ownedPreviewUrlRef.current);
    const nextUrl = URL.createObjectURL(file);
    ownedPreviewUrlRef.current = nextUrl;
    setLogoFile(file);
    setLogoPreviewUrl(nextUrl);
    setRemoveLogo(false);
    event.target.value = '';
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const validation = validateStoreDraft(draft, existingStores, store?.id ?? null);
    if (!validation.ok) {
      setFieldErrors(validation.errors);
      return;
    }
    setFieldErrors({});
    await onSave(validation.normalized, {
      editingId: store?.id ?? null,
      existingStore: store ?? null,
      logoFile,
      removeLogo,
    });
  };

  return (
    <dialog
      ref={dialogRef}
      className="wma-folder-naming wma-store-modal"
      aria-labelledby="wma-store-modal-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header className="wma-folder-naming-head">
        <div>
          <h2 id="wma-store-modal-title">{store ? `Chỉnh sửa cửa hàng: ${store.name}` : 'Thêm cửa hàng mới'}</h2>
          <p className="wma-hint">Cấu hình được lưu đồng bộ cho toàn bộ nhóm (Admin quản lý, thành viên Pro chọn chạy).</p>
        </div>
        <button type="button" className="wma-icon-btn" onClick={onClose} disabled={busy} aria-label="Đóng">
          <span aria-hidden="true">×</span>
        </button>
      </header>

      <form className="wma-folder-naming-body wma-store-form" onSubmit={handleSubmit}>
        {error && <p className="wma-row-error" role="alert">{error}</p>}

        <div className="wma-store-form-grid">
          <label className="wma-field">
            <span className="wm-section-label">Tên cửa hàng *</span>
            <input
              type="text"
              className="wm-input"
              value={draft.name}
              onChange={(event) => handleNameChange(event.target.value)}
              placeholder="Ví dụ: Cửa hàng A"
              maxLength={STORE_LIMITS.maxNameLength}
              aria-invalid={Boolean(fieldErrors.name)}
              disabled={busy}
            />
            {fieldErrors.name && <span className="wma-row-error">{fieldErrors.name}</span>}
          </label>

          <label className="wma-field">
            <span className="wm-section-label">Mã thư mục Result *</span>
            <input
              type="text"
              className="wm-input"
              value={draft.folderCode}
              onChange={(event) => {
                setTouchedCode(true);
                setDraft((current) => ({ ...current, folderCode: event.target.value }));
              }}
              placeholder="Ví dụ: CuaHangA"
              maxLength={STORE_LIMITS.maxFolderCodeLength}
              aria-invalid={Boolean(fieldErrors.folderCode)}
              disabled={busy}
            />
            <small className="wm-muted-text">Lưu tại: <code>Result/{draft.folderCode || '<MaCuaHang>'}/&lt;Tên SP&gt;/</code></small>
            {fieldErrors.folderCode && <span className="wma-row-error">{fieldErrors.folderCode}</span>}
          </label>
        </div>

        <div className="wma-store-form-grid">
          <div className="wma-field">
            <span className="wm-section-label">Màu nhãn cửa hàng</span>
            <div className="wma-store-colors" role="radiogroup" aria-label="Màu nhãn cửa hàng">
              {STORE_COLOR_PALETTE.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  className={`wma-color-dot${draft.color === hex ? ' is-active' : ''}`}
                  style={{ '--wma-store-color': hex }}
                  onClick={() => setDraft((current) => ({ ...current, color: hex }))}
                  aria-label={`Chọn màu ${hex}`}
                  aria-pressed={draft.color === hex}
                  disabled={busy}
                />
              ))}
            </div>
          </div>

          <label className="wma-field">
            <span className="wm-section-label">Kích thước ảnh xuất</span>
            <select
              className="wm-input"
              value={draft.outputSize}
              onChange={(event) => setDraft((current) => ({ ...current, outputSize: event.target.value }))}
              disabled={busy}
            >
              {OUTPUT_SIZE_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>{preset.label}</option>
              ))}
            </select>
            <small className="wm-muted-text">{getOutputSizePreset(draft.outputSize).hint}</small>
          </label>
        </div>

        <fieldset className="wma-store-fieldset">
          <legend>Logo & vị trí Watermark riêng</legend>
          <div className="wma-store-logo-row">
            <div className="wma-store-logo-box">
              {logoPreviewUrl && !removeLogo ? (
                <img src={logoPreviewUrl} alt={draft.name || 'Logo cửa hàng'} />
              ) : (
                <span className="wm-muted-text">Chưa có logo</span>
              )}
            </div>
            <div className="wma-store-logo-actions">
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/webp,image/jpeg,image/svg+xml"
                onChange={handleFileChange}
                hidden
              />
              <button type="button" className="wm-btn-outline wm-btn-small" onClick={() => fileRef.current?.click()} disabled={busy}>
                {logoPreviewUrl && !removeLogo ? 'Đổi logo cửa hàng' : 'Tải lên logo cửa hàng'}
              </button>
              {logoPreviewUrl && !removeLogo && (
                <button
                  type="button"
                  className="wm-btn-outline wm-btn-small"
                  onClick={() => {
                    setLogoFile(null);
                    setRemoveLogo(true);
                  }}
                  disabled={busy}
                >
                  Gỡ logo
                </button>
              )}
              <small className="wm-muted-text">Hỗ trợ PNG, WebP, JPG, SVG (tối đa 5 MB). {logoFile?.name || store?.logoName || ''}</small>
            </div>
          </div>

          <WatermarkControls
            options={{ ...DEFAULT_OPTIONS, ...draft.watermarkOptions }}
            onChange={(nextOrUpdater) => setDraft((current) => {
              const base = { ...DEFAULT_OPTIONS, ...current.watermarkOptions };
              const resolved = typeof nextOrUpdater === 'function' ? nextOrUpdater(base) : nextOrUpdater;
              return {
                ...current,
                watermarkOptions: extractStoreRenderOptions(resolved),
              };
            })}
            showFileName={false}
            inlinePosition
          />
        </fieldset>

        <fieldset className="wma-store-fieldset">
          <legend>Quy tắc đặt tên file (chống trùng giữa các cửa hàng)</legend>
          <label className="wma-field">
            <span className="wm-section-label">Chế độ đặt tên AI</span>
            <select
              className="wm-input"
              value={draft.namingMode}
              onChange={(event) => setDraft((current) => ({ ...current, namingMode: event.target.value }))}
              disabled={busy}
            >
              {STORE_NAMING_MODES.map((mode) => (
                <option key={mode.id} value={mode.id}>{mode.label}</option>
              ))}
            </select>
          </label>

          <div className="wma-store-form-grid">
            <label className="wma-field">
              <span className="wm-section-label">Tiền tố tên file (tùy chọn)</span>
              <input
                type="text"
                className="wm-input"
                value={draft.namePrefix}
                onChange={(event) => setDraft((current) => ({ ...current, namePrefix: event.target.value }))}
                onBlur={() => setDraft((current) => ({ ...current, namePrefix: normalizeStoreAffix(current.namePrefix) }))}
                placeholder="Ví dụ: shop-a"
                maxLength={STORE_LIMITS.maxAffixLength}
                disabled={busy}
              />
            </label>

            <label className="wma-field">
              <span className="wm-section-label">Hậu tố tên file (tùy chọn)</span>
              <input
                type="text"
                className="wm-input"
                value={draft.nameSuffix}
                onChange={(event) => {
                  setTouchedSuffix(true);
                  setDraft((current) => ({ ...current, nameSuffix: event.target.value }));
                }}
                onBlur={() => setDraft((current) => ({ ...current, nameSuffix: normalizeStoreAffix(current.nameSuffix) }))}
                placeholder="Ví dụ: cua-hang-a"
                maxLength={STORE_LIMITS.maxAffixLength}
                disabled={busy}
              />
            </label>
          </div>

          <p className="wma-hint">
            Tên file mẫu: <code>{sampleFileName}</code>
          </p>

          <details className="wma-advanced">
            <summary>Prompt AI riêng cho cửa hàng (tùy chọn)</summary>
            <label className="wma-field">
              <span className="wm-section-label">Nội dung prompt riêng (để trống sẽ dùng prompt chung)</span>
              <textarea
                className="wm-input wma-prompt"
                rows={5}
                value={draft.customPrompt}
                onChange={(event) => setDraft((current) => ({ ...current, customPrompt: event.target.value }))}
                maxLength={STORE_LIMITS.maxPromptLength}
                placeholder="Ví dụ: ưu tiên mô tả góc máy công nghiệp, dùng từ khóa ngắn gọn cho gian hàng C..."
                disabled={busy}
              />
            </label>
            {fieldErrors.customPrompt && <span className="wma-row-error">{fieldErrors.customPrompt}</span>}
          </details>
        </fieldset>

        <footer className="wma-folder-naming-footer wma-picker-actions">
          <button type="button" className="wm-btn-outline" onClick={onClose} disabled={busy}>Hủy</button>
          <button type="submit" className="wm-btn-primary" disabled={busy}>
            {busy ? 'Đang lưu…' : (store ? 'Lưu thay đổi' : 'Tạo cửa hàng')}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

/**
 * Team Store Profiles manager & multi-store target selector for /tools/watermark/auto.
 */
export default function StoreManagerPanel({
  stores,
  loading,
  error,
  schemaMissing,
  isAdmin,
  locked,
  supported,
  useStoreMode,
  selectedStoreIds,
  previewStoreId,
  customRootNames,
  resultRootName,
  onToggleStoreMode,
  onToggleStoreTarget,
  onSelectAllStores,
  onPreviewStore,
  onChooseCustomRoot,
  onClearCustomRoot,
  onSaveStore,
  onDeleteStore,
  onRefreshStores,
}) {
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorSession, setEditorSession] = useState(0);
  const [editingStore, setEditingStore] = useState(null);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const selectedStores = useMemo(
    () => stores.filter((store) => selectedStoreIds.includes(store.id)),
    [stores, selectedStoreIds],
  );
  const collisions = useMemo(() => detectStoreNamingCollisions(selectedStores), [selectedStores]);

  const handleOpenCreate = () => {
    setEditingStore(null);
    setModalError(null);
    setEditorSession((s) => s + 1);
    setEditorOpen(true);
  };

  const handleOpenEdit = (store) => {
    setEditingStore(store);
    setModalError(null);
    setEditorSession((s) => s + 1);
    setEditorOpen(true);
  };

  const handleSave = async (normalized, meta) => {
    setSaving(true);
    setModalError(null);
    try {
      const result = await onSaveStore(normalized, meta);
      if (result?.error) {
        setModalError(result.error);
        return;
      }
      setEditorOpen(false);
      setEditingStore(null);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (store) => {
    if (!window.confirm(`Xóa cửa hàng “${store.name}”? Ảnh đã lưu trên máy tính của bạn sẽ không bị xóa.`)) return;
    setDeletingId(store.id);
    try {
      await onDeleteStore(store);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className="wm-card wma-step wma-stores-panel" aria-labelledby="wma-step-stores">
      <header className="wma-step-head wma-stores-head">
        <span className="wma-step-num" aria-hidden="true">★</span>
        <div className="wma-stores-head-body">
          <h2 id="wma-step-stores">Quản lý theo cửa hàng</h2>
          <p>
            Chọn 1 hoặc nhiều cửa hàng để chèn đúng logo, tự tái sử dụng mô tả AI tiết kiệm chi phí và lưu tách vào
            {' '}<code>Result/&lt;Cửa hàng&gt;/&lt;Sản phẩm&gt;</code> không bị trùng lặp.
          </p>
        </div>
        <div className="wma-stores-head-actions">
          {stores.length > 0 && (
            <button
              type="button"
              className="wma-filter-btn"
              aria-pressed={!useStoreMode}
              onClick={() => onToggleStoreMode(!useStoreMode)}
              disabled={locked}
              title="Chuyển giữa chế độ quản lý theo cửa hàng và chế độ cấu hình thủ công 1 logo"
            >
              {useStoreMode ? 'Dùng chế độ thủ công' : 'Bật chế độ theo cửa hàng'}
            </button>
          )}
          {isAdmin && !schemaMissing && (
            <button type="button" className="wm-btn-primary wm-btn-small" onClick={handleOpenCreate} disabled={locked || loading}>
              + Thêm cửa hàng
            </button>
          )}
        </div>
      </header>

      {schemaMissing && (
        <div className="wma-notice wma-notice--warning" role="status">
          <span>
            Chưa cập nhật bảng cửa hàng trên Supabase (<code>20261130160000_watermark_stores.sql</code>).
            {isAdmin ? ' Hãy chạy migration mới trong Supabase SQL Editor rồi bấm tải lại.' : ' Hiện trang đang chạy ở chế độ thủ công.'}
          </span>
          <button type="button" className="wm-btn-outline wm-btn-small" onClick={onRefreshStores}>Tải lại</button>
        </div>
      )}

      {error && (
        <div className="wma-notice wma-notice--error" role="alert">
          <span>{error}</span>
          <button type="button" className="wm-btn-outline wm-btn-small" onClick={onRefreshStores}>Thử lại</button>
        </div>
      )}

      {!schemaMissing && loading && (
        <p className="wma-hint">Đang tải danh sách cửa hàng của nhóm…</p>
      )}

      {!schemaMissing && !loading && stores.length === 0 && (
        <div className="wma-stores-empty">
          <p className="wma-hint">
            Chưa có hồ sơ cửa hàng nào cho nhóm.
            {isAdmin
              ? ' Bấm “+ Thêm cửa hàng” để tạo sẵn Cửa hàng A, C, D với logo và quy tắc tên riêng — cả nhóm chỉ cần tick chọn để chạy.'
              : ' Quản trị viên có thể tạo danh sách cửa hàng chung tại đây; trong lúc chờ bạn vẫn dùng chế độ thủ công bên dưới bình thường.'}
          </p>
        </div>
      )}

      {!schemaMissing && !loading && stores.length > 0 && useStoreMode && (
        <>
          <div className="wma-stores-toolbar">
            <span className="wma-hint">
              Đang chọn chạy: <strong>{selectedStores.length}/{stores.length}</strong> cửa hàng
              {selectedStores.length > 1 && ' (sẽ chạy nối tiếp từng cửa hàng trong 1 lượt)'}
            </span>
            <div className="wma-list-controls">
              <button
                type="button"
                className="wm-btn-outline wm-btn-small"
                onClick={() => onSelectAllStores(selectedStores.length !== stores.length)}
                disabled={locked}
              >
                {selectedStores.length === stores.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả cửa hàng'}
              </button>
            </div>
          </div>

          <ul className="wma-store-grid">
            {stores.map((store) => {
              const checked = selectedStoreIds.includes(store.id);
              const isPreviewing = previewStoreId === store.id;
              const customRoot = customRootNames?.[store.id];
              const destLabel = customRoot
                ? `${customRoot}/Result/${store.folderCode}`
                : `${resultRootName || '<nơi lưu>'}/Result/${store.folderCode}`;

              return (
                <li
                  key={store.id}
                  className={`wma-store-card${checked ? ' is-selected' : ''}${isPreviewing ? ' is-preview' : ''}`}
                  style={{ '--wma-store-color': store.color }}
                >
                  <div className="wma-store-card-top">
                    <label className="wma-store-check">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={locked}
                        onChange={(event) => onToggleStoreTarget(store.id, event.target.checked)}
                      />
                      <span className="wma-store-dot" aria-hidden="true" />
                      <strong className="wma-store-name" title={store.name}>{store.name}</strong>
                    </label>
                    <div className="wma-store-thumb">
                      {store.logoUrl ? (
                        <img src={store.logoUrl} alt={`Logo ${store.name}`} />
                      ) : (
                        <span className="wma-chip wma-chip--error" title="Cần tải logo trước khi chạy">Thiếu logo</span>
                      )}
                    </div>
                  </div>

                  <div className="wma-store-meta">
                    <span className="wma-store-badge">
                      {store.namingMode === 'ai_fresh' ? 'AI riêng (SEO)' : 'Tái sử dụng AI'}
                    </span>
                    <span className="wma-store-badge">{getOutputSizePreset(store.outputSize).shortLabel}</span>
                    {(store.namePrefix || store.nameSuffix) && (
                      <span className="wma-store-badge" title={`Tên mẫu: ${previewStoreFileName(store)}`}>
                        {[store.namePrefix && `${store.namePrefix}-*`, store.nameSuffix && `*-${store.nameSuffix}`].filter(Boolean).join(' · ')}
                      </span>
                    )}
                  </div>

                  <p className="wma-store-path" title={destLabel}>
                    Lưu: <code>{destLabel}</code>
                    {customRoot && <span className="wma-store-custom-tag"> (riêng)</span>}
                  </p>

                  <div className="wma-store-actions">
                    <button
                      type="button"
                      className="wma-filter-btn"
                      aria-pressed={isPreviewing}
                      onClick={() => onPreviewStore(store.id)}
                      disabled={locked}
                    >
                      {isPreviewing ? 'Đang xem trước' : 'Xem trước'}
                    </button>
                    {supported && (
                      customRoot ? (
                        <button
                          type="button"
                          className="wm-btn-outline wm-btn-small"
                          onClick={() => onClearCustomRoot(store.id)}
                          disabled={locked}
                          title="Quay về lưu trong Result chung"
                        >
                          Dùng Result chung
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="wm-btn-outline wm-btn-small"
                          onClick={() => onChooseCustomRoot(store.id)}
                          disabled={locked}
                          title="Chọn thư mục đích riêng cho cửa hàng này"
                        >
                          Thư mục riêng
                        </button>
                      )
                    )}
                    {isAdmin && (
                      <>
                        <button type="button" className="wm-btn-outline wm-btn-small" onClick={() => handleOpenEdit(store)} disabled={locked}>
                          Sửa
                        </button>
                        <button
                          type="button"
                          className="wm-btn-outline wm-btn-small"
                          onClick={() => handleDelete(store)}
                          disabled={locked || deletingId === store.id}
                        >
                          {deletingId === store.id ? 'Đang xóa…' : 'Xóa'}
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>

          {collisions.length > 0 && (
            <div className="wma-notices" aria-live="polite">
              {collisions.map((collision) => (
                <div key={collision.signature} className="wma-notice wma-notice--warning" role="status">
                  <span><strong>Lưu ý chống trùng tên file:</strong> {collision.message}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {!schemaMissing && !loading && stores.length > 0 && !useStoreMode && (
        <p className="wma-hint">
          Đang tạm dùng chế độ thủ công 1 cấu hình. Bấm <strong>Bật chế độ theo cửa hàng</strong> bất kỳ lúc nào để chạy đa cửa hàng ({stores.map((s) => s.name).join(', ')}).
        </p>
      )}

      {isAdmin && (
        <StoreEditorModal
          key={`${editorSession}:${editingStore?.id ?? 'new'}`}
          open={editorOpen}
          store={editingStore}
          existingStores={stores}
          busy={saving}
          error={modalError}
          onSave={handleSave}
          onClose={() => setEditorOpen(false)}
        />
      )}
    </section>
  );
}
