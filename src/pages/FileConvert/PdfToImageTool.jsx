import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { FiAlertCircle, FiArchive, FiDownload, FiFile, FiImage, FiLoader, FiTrash2 } from 'react-icons/fi';
import {
  baseName,
  FILE_RULES,
  fitFileBudget,
  formatBytes,
  makeUniqueNames,
  nextFileId,
} from '../../utils/fileConvertChecks.js';
import { parsePageRange } from '../../utils/pdfPageRange.js';
import { createSerialQueue, fitRenderScale, openPdf, renderPageToBlob } from '../../utils/pdfRender.js';
import FileDropzone from './FileDropzone.jsx';
import PageSelector from './PageSelector.jsx';
import TaskStatus from './TaskStatus.jsx';
import { BlockedReason, ChoiceGroup, PdfSourceCard, ResultBox } from './ToolParts.jsx';
import { downloadBlob, useConvertTask, useResultFiles } from './useConvertTask.js';
import styles from './FileConvert.module.css';

const RULES = FILE_RULES.pdfToImage;
const FORMATS = [
  { value: 'image/png', label: 'PNG' },
  { value: 'image/jpeg', label: 'JPEG' },
];
const RESOLUTIONS = [
  { value: 72, label: '72 DPI' },
  { value: 150, label: '150 DPI' },
  { value: 200, label: '200 DPI' },
  { value: 300, label: '300 DPI' },
];
// Caps one run at roughly 46 A4 pages at 300 DPI so results stay in memory comfortably.
const MAX_TOTAL_PIXELS = 400_000_000;

/** Reads page count, first-page dimensions and thumbnail; closes PDF.js right after. */
async function inspectPdfForImages(file) {
  const pdf = await openPdf(file);
  try {
    const page = await pdf.doc.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    page.cleanup();

    let thumb = null;
    try {
      thumb = (await renderPageToBlob(pdf.doc, 1, { width: 240, type: 'image/jpeg', quality: 0.75 })).blob;
    } catch {
      // The PDF can still be converted even if the preview thumbnail fails.
    }
    return {
      numPages: pdf.numPages,
      firstPage: { width: viewport.width, height: viewport.height },
      thumb,
    };
  } finally {
    await pdf.destroy();
  }
}

export default function PdfToImageTool() {
  const task = useConvertTask();
  const zipFolderId = useId();
  const [items, setItems] = useState([]);
  const [singleSource, setSingleSource] = useState(null);
  const [rejections, setRejections] = useState([]);
  const [format, setFormat] = useState('image/png');
  const [dpi, setDpi] = useState(150);
  const [quality, setQuality] = useState(85);
  const [groupZipByFolder, setGroupZipByFolder] = useState(false);
  const [results, setResults] = useResultFiles();
  const [zipping, setZipping] = useState(false);
  const [queue] = useState(createSerialQueue);
  const thumbUrlsRef = useRef(new Map());

  useEffect(() => {
    const thumbUrls = thumbUrlsRef.current;
    return () => {
      queue.clear();
      thumbUrls.forEach((url) => url && URL.revokeObjectURL(url));
      thumbUrls.clear();
    };
  }, [queue]);

  const { reset: resetTask } = task;
  const clearOutput = useCallback(() => {
    setResults([]);
    resetTask();
  }, [setResults, resetTask]);

  const updateItem = useCallback((id, patch) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  // When exactly 1 ready PDF is loaded, keep a live PDF.js handle for the visual PageSelector grid.
  const singleReadyItem = items.length === 1 && items[0].status === 'ready' ? items[0] : null;
  const singleItemId = singleReadyItem?.id || '';
  const singleItemFile = singleReadyItem?.file || null;

  useEffect(() => {
    if (!singleItemId || !singleItemFile) {
      setSingleSource(null);
      return undefined;
    }
    let cancelled = false;
    let opened = null;

    openPdf(singleItemFile).then((pdf) => {
      if (cancelled) {
        void pdf.destroy();
        return;
      }
      opened = {
        ...pdf,
        id: singleItemId,
        file: singleItemFile,
        queue: createSerialQueue(),
      };
      setSingleSource(opened);
    }).catch(() => {
      if (!cancelled) setSingleSource(null);
    });

    return () => {
      cancelled = true;
      if (opened) {
        opened.queue.clear();
        void opened.destroy();
      }
      setSingleSource(null);
    };
  }, [singleItemId, singleItemFile]);

  const addFiles = useCallback((files) => {
    clearOutput();
    const { accepted, messages } = fitFileBudget(files, items.map((item) => item.file), RULES);
    if (messages.length) setRejections((previous) => [...previous, ...messages]);
    const added = accepted.map((file) => ({
      id: nextFileId(),
      file,
      name: file.name,
      size: file.size,
      status: 'loading',
      rangeText: '',
    }));
    setItems((current) => [...current, ...added]);

    added.forEach((item) => {
      thumbUrlsRef.current.set(item.id, '');
      queue.push(() => (thumbUrlsRef.current.has(item.id) ? inspectPdfForImages(item.file) : null)).then((info) => {
        if (!info || !thumbUrlsRef.current.has(item.id)) return;
        const url = info.thumb ? URL.createObjectURL(info.thumb) : '';
        thumbUrlsRef.current.set(item.id, url);
        updateItem(item.id, {
          status: 'ready',
          numPages: info.numPages,
          firstPage: info.firstPage,
          thumbUrl: url || undefined,
          rangeText: info.numPages === 1 ? '1' : `1-${info.numPages}`,
        });
      }).catch((error) => {
        if (thumbUrlsRef.current.has(item.id)) {
          updateItem(item.id, { status: 'error', error: error.message });
        }
      });
    });
  }, [clearOutput, items, queue, updateItem]);

  function removeItem(id) {
    const url = thumbUrlsRef.current.get(id);
    if (url) URL.revokeObjectURL(url);
    thumbUrlsRef.current.delete(id);
    setItems((current) => current.filter((item) => item.id !== id));
    clearOutput();
  }

  function restart() {
    queue.clear();
    thumbUrlsRef.current.forEach((url) => url && URL.revokeObjectURL(url));
    thumbUrlsRef.current.clear();
    setItems([]);
    setRejections([]);
    clearOutput();
  }

  function changeRange(id, text) {
    updateItem(id, { rangeText: text });
    clearOutput();
  }

  const parsedItems = useMemo(() => items.map((item) => ({
    item,
    parsed: item.status === 'ready' ? parsePageRange(item.rangeText, item.numPages) : { pages: [], error: '', duplicates: [] },
  })), [items]);

  const estimate = useMemo(() => {
    const readyEntries = parsedItems.filter(({ item }) => item.status === 'ready' && item.firstPage);
    if (!readyEntries.length) return null;

    let totalPixels = 0;
    let firstPageEstimate = null;
    for (const { item, parsed } of readyEntries) {
      const { width, height } = item.firstPage;
      const fitted = fitRenderScale(width, height, dpi / 72);
      const pixelWidth = Math.floor(width * fitted.scale);
      const pixelHeight = Math.floor(height * fitted.scale);
      if (!firstPageEstimate) {
        firstPageEstimate = {
          pixelWidth,
          pixelHeight,
          limited: fitted.limited,
          maxPages: Math.max(1, Math.floor(MAX_TOTAL_PIXELS / (pixelWidth * pixelHeight))),
        };
      }
      if (!parsed.error) totalPixels += parsed.pages.length * pixelWidth * pixelHeight;
    }
    return { ...firstPageEstimate, totalPixels, overBudget: totalPixels > MAX_TOTAL_PIXELS };
  }, [parsedItems, dpi]);

  const loading = items.some((item) => item.status === 'loading');
  const failed = items.filter((item) => item.status === 'error').length;
  const totalPages = items.reduce((sum, item) => sum + (item.numPages || 0), 0);
  const selectedCount = parsedItems.reduce((sum, entry) => sum + (entry.item.status === 'ready' && !entry.parsed.error ? entry.parsed.pages.length : 0), 0);
  const hasEmptyRange = parsedItems.some(({ item }) => item.status === 'ready' && !item.rangeText.trim());
  const hasRangeError = parsedItems.some(({ item, parsed }) => item.status === 'ready' && Boolean(item.rangeText.trim()) && Boolean(parsed.error));

  const blocked = !items.length ? ''
    : loading ? 'Đang kiểm tra file PDF…'
      : failed ? `Xóa ${failed} file bị lỗi trước khi chuyển.`
        : hasEmptyRange ? (items.length === 1 ? 'Chọn ít nhất một trang.' : 'Mỗi file PDF cần chọn ít nhất một trang (hoặc xóa file không cần).')
          : hasRangeError ? 'Sửa phạm vi trang trước khi chuyển.'
            : estimate?.overBudget ? (items.length === 1
              ? `Ở ${dpi} DPI chỉ chuyển tối đa ${estimate.maxPages} trang mỗi lần. Hãy chọn ít trang hơn hoặc giảm độ phân giải.`
              : `Ở ${dpi} DPI tổng số trang vượt quá giới hạn bộ nhớ trình duyệt. Hãy chọn ít trang hơn, giảm số file hoặc giảm độ phân giải.`)
              : '';

  async function convert() {
    const jobs = parsedItems
      .filter(({ item }) => item.status === 'ready')
      .map(({ item, parsed }) => ({
        item,
        pages: [...parsed.pages].sort((a, b) => a - b),
      }));

    const uniqueBases = makeUniqueNames(jobs.map(({ item }) => baseName(item.name)));
    const totalSelected = jobs.reduce((sum, job) => sum + job.pages.length, 0);
    const extension = format === 'image/png' ? 'png' : 'jpg';
    const settings = { scale: dpi / 72, type: format, quality: quality / 100 };
    const label = jobs.length > 1
      ? `Đang chuyển ${totalSelected} trang (${jobs.length} file PDF)…`
      : `Đang chuyển ${totalSelected} trang…`;

    const files = await task.run(label, async ({ signal, progress }) => {
      const output = [];
      let completed = 0;

      for (let jobIndex = 0; jobIndex < jobs.length; jobIndex += 1) {
        signal?.throwIfAborted();
        const { item, pages } = jobs[jobIndex];
        const base = uniqueBases[jobIndex];
        const digits = String(item.numPages).length;

        const reuseLiveDoc = singleSource && singleSource.id === item.id;
        const opened = reuseLiveDoc ? null : await openPdf(item.file);
        const doc = reuseLiveDoc ? singleSource.doc : opened.doc;

        try {
          for (const page of pages) {
            const image = await renderPageToBlob(doc, page, { ...settings, signal });
            output.push({
              ...image,
              page,
              sourceName: item.name,
              folder: base,
              name: `${base}-trang-${String(page).padStart(digits, '0')}.${extension}`,
            });
            completed += 1;
            progress(completed, totalSelected);
          }
        } finally {
          if (opened) await opened.destroy();
        }
      }
      return output;
    });

    if (files) setResults(files);
  }

  async function downloadZip() {
    if (zipping || results.length < 2) return;
    setZipping(true);
    try {
      const { default: JSZip } = await import('jszip');
      const zip = new JSZip();
      const folderCount = new Set(results.map((item) => item.folder)).size;
      const useFolders = groupZipByFolder && folderCount > 1;
      results.forEach((item) => {
        const entryName = useFolders ? `${item.folder}/${item.name}` : item.name;
        zip.file(entryName, item.blob);
      });
      // Images are already compressed; storing them keeps zipping fast.
      const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      const zipName = folderCount > 1
        ? `pdf-sang-anh-${folderCount}-file.zip`
        : `${baseName(items[0]?.name || 'pdf')}-anh.zip`;
      downloadBlob(blob, zipName);
    } catch (error) {
      console.warn(error);
      setRejections([`Không tạo được file ZIP: ${error.message}. Hãy tải từng ảnh.`]);
    } finally {
      setZipping(false);
    }
  }

  const totalSize = results.reduce((sum, item) => sum + item.blob.size, 0);
  const limitedResult = results.some((item) => item.limited);
  const showSingleSelector = items.length === 1 && items[0].status === 'ready' && singleSource && singleSource.id === items[0].id;
  const resultFolderCount = useMemo(() => new Set(results.map((item) => item.folder)).size, [results]);

  return (
    <div className={styles.toolLayout}>
      <div className={styles.toolMain}>
        <FileDropzone
          rules={RULES}
          multiple
          disabled={task.busy}
          compact={items.length > 0}
          title={items.length ? 'Thêm file PDF' : 'Kéo thả một hoặc nhiều file PDF vào đây hoặc bấm để chọn'}
          onFiles={addFiles}
          onReject={setRejections}
        />

        {showSingleSelector && (
          <>
            <PdfSourceCard source={singleSource} disabled={task.busy} onClose={restart} />
            <PageSelector
              source={singleSource}
              rangeText={items[0].rangeText}
              parsed={parsedItems[0].parsed}
              disabled={task.busy}
              onChange={(text) => changeRange(items[0].id, text)}
            />
          </>
        )}

        {items.length > 0 && !showSingleSelector && (
          <>
            <div className={styles.listToolbar}>
              <span>
                {items.length} file PDF · {totalPages} trang · {formatBytes(items.reduce((sum, item) => sum + item.size, 0))}
              </span>
              <span className={styles.listToolbarActions}>
                <button
                  type="button"
                  className={styles.linkButton}
                  disabled={task.busy || items.length < 2}
                  onClick={() => {
                    setItems((current) => [...current].sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true })));
                    clearOutput();
                  }}
                >
                  Sắp xếp theo tên
                </button>
                <button type="button" className={styles.linkButton} disabled={task.busy} onClick={restart}>
                  <FiTrash2 aria-hidden="true" /> Xóa tất cả
                </button>
              </span>
            </div>
            <p className={styles.fieldHint}>
              Mặc định chuyển tất cả các trang của từng file PDF. Bạn có thể nhập phạm vi trang riêng cho từng file (ví dụ: 1-3,5).
            </p>
            <ol className={styles.fileList} aria-label="Danh sách file PDF sẽ chuyển sang ảnh">
              {parsedItems.map(({ item, parsed }, index) => {
                const isEmpty = !item.rangeText.trim();
                const rangeError = item.status === 'ready' && !isEmpty ? parsed.error : '';
                const allText = item.numPages === 1 ? '1' : `1-${item.numPages}`;
                return (
                  <li
                    key={item.id}
                    className={[
                      styles.fileRow,
                      styles.pdfBatchRow,
                      item.status === 'error' || rangeError ? styles.fileRowError : '',
                    ].filter(Boolean).join(' ')}
                  >
                    <span className={styles.fileIndex} aria-hidden="true">{index + 1}</span>
                    <span className={styles.fileThumb} aria-hidden="true">
                      {item.thumbUrl ? <img src={item.thumbUrl} alt="" /> : item.status === 'loading' ? <FiLoader className={styles.spin} /> : item.status === 'error' ? <FiAlertCircle /> : <FiFile />}
                    </span>
                    <span className={styles.fileInfo}>
                      <strong title={item.name}>{item.name}</strong>
                      <span className={styles.fileMeta}>
                        {formatBytes(item.size)}
                        {item.status === 'loading' && ' · Đang kiểm tra…'}
                        {item.status === 'ready' && ` · ${item.numPages} trang`}
                        {item.status === 'ready' && !rangeError && !isEmpty && ` · Chọn ${parsed.pages.length} trang`}
                      </span>
                      {item.status === 'error' && <span className={styles.fileError}>{item.error}</span>}
                      {item.status === 'ready' && (
                        <div className={styles.inlineRangeWrap}>
                          <input
                            type="text"
                            className={styles.inlineRangeInput}
                            value={item.rangeText}
                            disabled={task.busy}
                            placeholder={`1-${item.numPages}`}
                            aria-label={`Phạm vi trang cho ${item.name}`}
                            aria-invalid={Boolean(rangeError) || undefined}
                            onChange={(event) => changeRange(item.id, event.target.value)}
                          />
                          {item.rangeText !== allText && (
                            <button
                              type="button"
                              className={styles.linkButton}
                              disabled={task.busy}
                              onClick={() => changeRange(item.id, allText)}
                            >
                              Tất cả
                            </button>
                          )}
                        </div>
                      )}
                      {rangeError && <span className={styles.fileError}>{rangeError}</span>}
                    </span>
                    <span className={styles.fileActions}>
                      <button
                        type="button"
                        className={`${styles.iconButton} ${styles.iconDanger}`}
                        disabled={task.busy}
                        onClick={() => removeItem(item.id)}
                        aria-label={`Xóa file “${item.name}”`}
                        title="Xóa"
                      >
                        <FiTrash2 aria-hidden="true" />
                      </button>
                    </span>
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </div>

      <aside className={styles.toolSide} aria-label="Tùy chọn PDF sang ảnh">
        <ChoiceGroup
          legend="Định dạng ảnh"
          value={format}
          options={FORMATS}
          disabled={task.busy}
          onChange={(value) => { setFormat(value); clearOutput(); }}
          hint={format === 'image/png' ? 'PNG giữ nét chữ sắc, dung lượng lớn hơn.' : 'JPEG nhẹ hơn, phù hợp trang có ảnh chụp.'}
        />
        <ChoiceGroup
          legend="Độ phân giải"
          value={dpi}
          options={RESOLUTIONS}
          disabled={task.busy}
          onChange={(value) => { setDpi(value); clearOutput(); }}
          hint={estimate
            ? `Trang mẫu khoảng ${estimate.pixelWidth}×${estimate.pixelHeight} px${estimate.limited ? ' (đã giảm để vừa giới hạn bộ nhớ trình duyệt)' : ''}.`
            : '150 DPI phù hợp xem trên màn hình, 300 DPI để in.'}
        />
        <div className={styles.field}>
          <label htmlFor="pdf-image-quality" className={styles.fieldLabel}>Chất lượng JPEG: {quality}%</label>
          <input
            id="pdf-image-quality"
            className={styles.range}
            type="range"
            min={50}
            max={100}
            step={5}
            value={quality}
            disabled={task.busy || format !== 'image/jpeg'}
            aria-valuetext={`${quality}%`}
            onChange={(event) => { setQuality(Number(event.target.value)); clearOutput(); }}
          />
          {format !== 'image/jpeg' && <p className={styles.fieldHint}>Chỉ áp dụng cho JPEG.</p>}
        </div>

        {(items.length > 1 || resultFolderCount > 1) && (
          <label className={styles.checkboxRow} htmlFor={zipFolderId}>
            <input
              id={zipFolderId}
              type="checkbox"
              checked={groupZipByFolder}
              disabled={task.busy || zipping}
              onChange={(event) => setGroupZipByFolder(event.target.checked)}
            />
            <span>
              <strong>Tách thư mục theo từng PDF trong file ZIP</strong>
              <small>Bỏ chọn để gom tất cả ảnh vào cùng một thư mục cho dễ kéo thả.</small>
            </span>
          </label>
        )}

        {items.length > 0 && !results.length && (
          <>
            <button type="button" className={styles.primary} disabled={Boolean(blocked) || task.busy} onClick={convert}>
              <FiImage aria-hidden="true" /> Chuyển {selectedCount ? `${selectedCount} trang` : 'trang đã chọn'} sang {format === 'image/png' ? 'PNG' : 'JPEG'}
            </button>
            <BlockedReason>{task.busy ? '' : blocked}</BlockedReason>
          </>
        )}
        <TaskStatus task={task} messages={rejections} />

        {results.length > 0 && (
          <ResultBox
            title={`Đã tạo ${results.length} ảnh`}
            detail={`${resultFolderCount > 1 ? `Từ ${resultFolderCount} file PDF · ` : ''}Tổng ${formatBytes(totalSize)}${limitedResult ? ' · Một số trang quá lớn nên đã giảm độ phân giải.' : ''}`}
            onRestart={restart}
            restartDisabled={zipping}
          >
            {results.length > 1 ? (
              <button type="button" className={styles.primary} disabled={zipping} onClick={downloadZip}>
                <FiArchive aria-hidden="true" /> {zipping ? 'Đang nén…' : 'Tải tất cả (.zip)'}
              </button>
            ) : (
              <a className={styles.primary} href={results[0].url} download={results[0].name}>
                <FiDownload aria-hidden="true" /> Tải ảnh
              </a>
            )}
          </ResultBox>
        )}
        {results.length > 1 && (
          <ul className={styles.outputList} aria-label="Ảnh đã tạo">
            {results.map((item) => (
              <li key={item.name}>
                <span className={styles.fileInfo}>
                  <strong title={item.name}>{item.name}</strong>
                  <span className={styles.fileMeta}>{item.width}×{item.height} px · {formatBytes(item.blob.size)}</span>
                </span>
                <a className={styles.iconButton} href={item.url} download={item.name} aria-label={`Tải ${item.name}`} title="Tải ảnh">
                  <FiDownload aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}
