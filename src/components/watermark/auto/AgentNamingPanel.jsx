import { useMemo, useRef, useState } from 'react';
import {
  buildAgentExportEntries,
  buildAgentPromptText,
  parseAgentPastedText,
} from '../../../utils/watermarkAutoAgentNaming.js';

/**
 * Smart "Agent Naming Pack + Batch Excel Import" workflow panel.
 * Lets users export a compact ZIP (preview images + Excel + prompt) or standalone Excel
 * for any external AI Agent (ChatGPT, Gemini, Claude, Antigravity...), then import the
 * filled Excel/CSV or paste directly from Agent chat and process watermarks with 0 API calls.
 */
export default function AgentNamingPanel({
  namingSource,
  onNamingSourceChange,
  products,
  stores,
  indexData,
  onlyMissingImages,
  userPrompt,
  locked,
  importedResult,
  allowFallbackForMissing,
  onAllowFallbackChange,
  onImportRows,
  onClearImported,
  onExportExcel,
  onExportZip,
  onCopyPrompt,
  busy,
  zipProgress,
  error,
}) {
  const fileInputRef = useRef(null);
  const [multiStoreColumns, setMultiStoreColumns] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteError, setPasteError] = useState(null);

  const selectedProducts = useMemo(() => products.filter((product) => product.selected), [products]);
  const exportEntries = useMemo(
    () => buildAgentExportEntries({ products: selectedProducts, stores, indexData, onlyMissingImages }),
    [selectedProducts, stores, indexData, onlyMissingImages],
  );

  const handleFileSelected = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setPasteError(null);
    try {
      const { parseAgentImageExcelFile } = await import('../../../utils/watermarkAutoAgentExcel.js');
      const rows = await parseAgentImageExcelFile(file);
      onImportRows(rows, file.name);
    } catch (err) {
      setPasteError(err?.message || 'Không đọc được file Excel tên ảnh.');
    }
  };

  const handleApplyPaste = () => {
    setPasteError(null);
    try {
      const rows = parseAgentPastedText(pasteText, exportEntries);
      onImportRows(rows, 'Dán từ chat Agent');
      setPasteOpen(false);
      setPasteText('');
    } catch (err) {
      setPasteError(err?.message || 'Không phân tích được nội dung đã dán.');
    }
  };

  const handleCopyPromptClick = () => {
    const text = buildAgentPromptText({
      entries: exportEntries,
      stores,
      userPrompt,
      multiStoreColumns,
      hasPreviewZip: true,
    });
    onCopyPrompt(text);
  };

  const missingCount = importedResult?.missingEntries?.length ?? 0;

  return (
    <div className="wma-agent-panel">
      <div className="wma-agent-mode-bar" role="group" aria-label="Nguồn đặt tên ảnh">
        <span className="wm-section-label">Nguồn đặt tên ảnh</span>
        <div className="wma-list-filters">
          <button
            type="button"
            className="wma-filter-btn"
            aria-pressed={namingSource === 'api'}
            onClick={() => onNamingSourceChange('api')}
            disabled={locked}
          >
            API AI tự động
          </button>
          <button
            type="button"
            className="wma-filter-btn"
            aria-pressed={namingSource === 'excel'}
            onClick={() => onNamingSourceChange('excel')}
            disabled={locked}
          >
            Gửi Agent + Nhập Excel (Không dùng API)
          </button>
        </div>
      </div>

      {namingSource === 'excel' && (
        <div className="wma-agent-box">
          <p className="wma-hint">
            <strong>Quy trình 0 phí API:</strong> Xuất gói ảnh thu nhỏ + Excel gửi cho bất kỳ AI Agent nào (ChatGPT, Gemini, Claude, Antigravity…), nhận lại file Excel hoặc dán bảng kết quả rồi bấm <strong>Bắt đầu xử lý</strong> để tự đóng logo theo từng cửa hàng.
          </p>

          {stores.length > 1 && (
            <div className="wma-scope-bar" role="group" aria-label="Cấu trúc cột Excel đa cửa hàng">
              <span className="wma-hint">Cột tên ảnh trong Excel:</span>
              <button
                type="button"
                className="wma-filter-btn"
                aria-pressed={!multiStoreColumns}
                onClick={() => setMultiStoreColumns(false)}
                disabled={locked || busy}
              >
                1 cột chung (tự gắn tiền tố/hậu tố từng cửa hàng)
              </button>
              <button
                type="button"
                className="wma-filter-btn"
                aria-pressed={multiStoreColumns}
                onClick={() => setMultiStoreColumns(true)}
                disabled={locked || busy}
              >
                Tách cột riêng theo từng cửa hàng ({stores.length})
              </button>
            </div>
          )}

          <div className="wma-agent-step">
            <span className="wma-agent-step-label">Bước A · Xuất cho Agent ({exportEntries.length} ảnh đang chọn)</span>
            <div className="wma-picker-actions">
              <button
                type="button"
                className="wm-btn-primary wm-btn-small"
                onClick={() => onExportZip({ entries: exportEntries, multiStoreColumns })}
                disabled={locked || busy || exportEntries.length === 0}
              >
                {zipProgress
                  ? `Đang tạo gói Agent (${zipProgress.current}/${zipProgress.total})…`
                  : 'Xuất gói gửi Agent (.zip)'}
              </button>
              <button
                type="button"
                className="wm-btn-outline wm-btn-small"
                onClick={() => onExportExcel({ entries: exportEntries, multiStoreColumns })}
                disabled={locked || busy || exportEntries.length === 0}
              >
                Chỉ xuất Excel (.xlsx)
              </button>
              <button
                type="button"
                className="wm-btn-outline wm-btn-small"
                onClick={handleCopyPromptClick}
                disabled={locked || busy || exportEntries.length === 0}
              >
                Sao chép Prompt gửi Agent
              </button>
            </div>
            <small className="wm-muted-text">
              Gói ZIP gồm: <code>PROMPT_CHO_AGENT.md</code>, <code>danh-sach-dat-ten.xlsx</code>, <code>manifest.json</code> và thư mục <code>anh-xem-truoc/</code> (≤512px, nhẹ, chưa gắn logo).
            </small>
          </div>

          <div className="wma-agent-step">
            <span className="wma-agent-step-label">Bước B · Nhập kết quả từ Agent / Excel</span>
            <div className="wma-picker-actions">
              <button
                type="button"
                className="wm-btn-primary wm-btn-small"
                onClick={() => fileInputRef.current?.click()}
                disabled={locked || busy || products.length === 0}
              >
                Nhập Excel / CSV tên ảnh
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                hidden
                aria-label="File Excel tên ảnh từ Agent"
                onChange={handleFileSelected}
              />
              <button
                type="button"
                className="wm-btn-outline wm-btn-small"
                onClick={() => setPasteOpen((open) => !open)}
                disabled={locked || busy || products.length === 0}
              >
                {pasteOpen ? 'Ẩn khung dán' : 'Dán bảng từ chat Agent'}
              </button>
              {importedResult && (
                <button
                  type="button"
                  className="wm-btn-outline wm-btn-small"
                  onClick={onClearImported}
                  disabled={locked || busy}
                >
                  Xóa tên đã nhập
                </button>
              )}
            </div>

            {pasteOpen && (
              <div className="wma-agent-paste">
                <textarea
                  className="wm-input wma-prompt"
                  rows={6}
                  value={pasteText}
                  onChange={(event) => setPasteText(event.target.value)}
                  placeholder={'Dán bảng Markdown từ ChatGPT/Gemini/Claude, TSV từ Excel, hoặc danh sách dạng:\np1-1: may-khoan-bosch-mat-truoc\np1-2: may-khoan-bosch-tem-thong-so'}
                  aria-label="Nội dung tên ảnh dán từ Agent"
                />
                <div className="wma-picker-actions">
                  <button type="button" className="wm-btn-primary wm-btn-small" onClick={handleApplyPaste} disabled={!pasteText.trim()}>
                    Áp dụng nội dung dán
                  </button>
                  <button type="button" className="wm-btn-outline wm-btn-small" onClick={() => setPasteOpen(false)}>
                    Đóng
                  </button>
                </div>
              </div>
            )}
          </div>

          {(error || pasteError) && (
            <p className="wma-row-error" role="alert">{error || pasteError}</p>
          )}

          {importedResult && (
            <div className="wma-agent-summary" role="status">
              <div className="wma-agent-summary-head">
                <strong>
                  Đã nạp tên cho {importedResult.selectedCovered}/{importedResult.selectedTotal} ảnh đang chọn
                </strong>
                {importedResult.sourceLabel && <span className="wma-store-badge">{importedResult.sourceLabel}</span>}
                {missingCount === 0 && importedResult.selectedTotal > 0 && (
                  <span className="wma-chip wma-chip--result-done">Đủ 100% · Sẵn sàng chạy không cần API</span>
                )}
              </div>

              {missingCount > 0 && (
                <div className="wma-agent-warning">
                  <p className="wma-hint">
                    Còn <strong>{missingCount}</strong> ảnh đang chọn chưa có tên trong file nhập.
                  </p>
                  <label className="wma-check-all">
                    <input
                      type="checkbox"
                      checked={allowFallbackForMissing}
                      disabled={locked}
                      onChange={(event) => onAllowFallbackChange(event.target.checked)}
                    />
                    Cho phép dùng tên dự phòng (hoặc tên AI đã lưu) cho {missingCount} ảnh còn thiếu
                  </label>
                </div>
              )}

              {importedResult.unmatchedRows.length > 0 && (
                <p className="wma-hint">
                  Bỏ qua {importedResult.unmatchedRows.length} dòng không khớp ảnh nào trong danh sách hiện tại.
                </p>
              )}

              {importedResult.invalidRows.length > 0 && (
                <p className="wma-row-error">
                  {importedResult.invalidRows.length} dòng có tên không hợp lệ (ví dụ dòng {importedResult.invalidRows[0].rowNumber}: {importedResult.invalidRows[0].reason}).
                </p>
              )}

              {importedResult.duplicateWarnings.length > 0 && (
                <details className="wma-advanced">
                  <summary>Cảnh báo trùng tên ({importedResult.duplicateWarnings.length}) — sẽ tự thêm hậu tố -2</summary>
                  <ul className="wma-blockers">
                    {importedResult.duplicateWarnings.slice(0, 15).map((warning) => <li key={warning}>{warning}</li>)}
                  </ul>
                </details>
              )}

              {importedResult.previewRows.length > 0 && (
                <details className="wma-advanced">
                  <summary>Xem trước tên ảnh sẽ xuất ({importedResult.previewRows.length} ảnh)</summary>
                  <div className="wma-folder-naming-table wma-agent-preview-table">
                    <table>
                      <thead>
                        <tr>
                          <th>Sản phẩm / Ảnh gốc</th>
                          {stores.length > 0
                            ? stores.map((store) => <th key={store.id}>{store.name}</th>)
                            : <th>Tên file xuất</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {importedResult.previewRows.slice(0, 60).map((row) => (
                          <tr key={row.cacheKey}>
                            <td>
                              <strong>{row.productName}</strong>
                              <div className="wma-hint">{row.sourceName}</div>
                            </td>
                            {stores.length > 0
                              ? stores.map((store) => <td key={store.id}><code>{row.storePreviews[store.id] || '—'}</code></td>)
                              : <td><code>{row.sharedName}</code></td>}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
