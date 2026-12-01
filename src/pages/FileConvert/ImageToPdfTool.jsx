import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { FiArchive, FiDownload, FiFileText, FiTrash2 } from 'react-icons/fi';
import {
  assertFileKind,
  baseName,
  FILE_RULES,
  fitFileBudget,
  formatBytes,
  groupItemsByName,
  makeUniqueNames,
  moveItem,
  nextFileId,
  resolveSinglePdfName,
  stripPageSuffix,
} from '../../utils/fileConvertChecks.js';
import { buildImagesPdf, computeImagePageLayout, createImagePreview, prepareImageForPdf } from '../../utils/imagesToPdf.js';
import { createSerialQueue } from '../../utils/pdfRender.js';
import FileDropzone from './FileDropzone.jsx';
import SortableFileList from './SortableFileList.jsx';
import TaskStatus from './TaskStatus.jsx';
import { BlockedReason, ChoiceGroup, ResultBox } from './ToolParts.jsx';
import { downloadBlob, useConvertTask, useResultFiles } from './useConvertTask.js';
import styles from './FileConvert.module.css';

const RULES = FILE_RULES.image;
const OUTPUT_MODES = [
  { value: 'single', label: 'Gộp 1 PDF' },
  { value: 'separate', label: 'Riêng từng ảnh' },
  { value: 'group', label: 'Gộp theo nhóm' },
];
const PAGE_SIZES = [
  { value: 'a4', label: 'A4' },
  { value: 'image', label: 'Theo kích thước ảnh' },
];
const ORIENTATIONS = [
  { value: 'auto', label: 'Tự động' },
  { value: 'portrait', label: 'Dọc' },
  { value: 'landscape', label: 'Ngang' },
];
const MARGINS = [
  { value: 0, label: 'Không lề' },
  { value: 5, label: '5 mm' },
  { value: 10, label: '10 mm' },
  { value: 20, label: '20 mm' },
];

function describePage(image, options) {
  const layout = computeImagePageLayout(image, options);
  if (options.pageSize === 'a4') return `A4 ${layout.orientation === 'l' ? 'ngang' : 'dọc'}`;
  return `${Math.round(layout.pageWidth)}×${Math.round(layout.pageHeight)} mm`;
}

export default function ImageToPdfTool() {
  const task = useConvertTask();
  const stripTrangId = useId();
  const [items, setItems] = useState([]);
  const [rejections, setRejections] = useState([]);
  const [options, setOptions] = useState({
    outputMode: 'single',
    stripTrang: true,
    pageSize: 'a4',
    orientation: 'auto',
    marginMm: 10,
  });
  const [results, setResults] = useResultFiles();
  const [zipping, setZipping] = useState(false);
  const [queue] = useState(createSerialQueue);
  const thumbUrlsRef = useRef(new Map());

  useEffect(() => {
    const thumbUrls = thumbUrlsRef.current;
    return () => {
      queue.clear();
      thumbUrls.forEach((url) => URL.revokeObjectURL(url));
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

  const addFiles = useCallback((files) => {
    clearOutput();
    const { accepted, messages } = fitFileBudget(files, items.map((item) => item.file), RULES);
    if (messages.length) setRejections((previous) => [...previous, ...messages]);
    const added = accepted.map((file) => ({ id: nextFileId(), file, name: file.name, size: file.size, status: 'loading' }));
    setItems((current) => [...current, ...added]);

    // thumbUrlsRef holds an entry for every image still in the list; previews for removed ones are skipped or revoked.
    added.forEach((item) => {
      thumbUrlsRef.current.set(item.id, '');
      queue.push(async () => {
        if (!thumbUrlsRef.current.has(item.id)) return null;
        await assertFileKind(item.file, RULES.kinds);
        return createImagePreview(item.file);
      }).then((preview) => {
        if (!preview || !thumbUrlsRef.current.has(item.id)) return;
        const url = URL.createObjectURL(preview.blob);
        thumbUrlsRef.current.set(item.id, url);
        updateItem(item.id, { status: 'ready', thumbUrl: url, width: preview.width, height: preview.height });
      }).catch((error) => {
        if (thumbUrlsRef.current.has(item.id)) updateItem(item.id, { status: 'error', error: error.message });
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

  function changeOption(key, value) {
    setOptions((current) => ({ ...current, [key]: value }));
    clearOutput();
  }

  const plannedPdfs = useMemo(() => {
    if (!items.length) return [];
    const getBase = (item) => (options.stripTrang ? stripPageSuffix(item.name) : baseName(item.name));

    if (options.outputMode === 'separate') {
      const names = makeUniqueNames(items.map(getBase), 'pdf');
      return items.map((item, index) => ({ name: names[index], items: [item] }));
    }

    if (options.outputMode === 'group') {
      const groups = groupItemsByName(items, getBase);
      const names = makeUniqueNames(groups.map((group) => group.base), 'pdf');
      return groups.map((group, index) => ({ name: names[index], items: group.items }));
    }

    return [{ name: resolveSinglePdfName(items.map((item) => item.name), { stripTrang: options.stripTrang }), items }];
  }, [items, options.outputMode, options.stripTrang]);

  const itemTargetPdf = useMemo(() => {
    const map = new Map();
    plannedPdfs.forEach((plan) => {
      plan.items.forEach((item) => map.set(item.id, plan.name));
    });
    return map;
  }, [plannedPdfs]);

  const listItems = useMemo(() => items.map((item) => {
    if (item.status !== 'ready') return { ...item, meta: '' };
    const sizeInfo = `${item.width}×${item.height} px → ${describePage(item, options)}`;
    const targetName = itemTargetPdf.get(item.id);
    const showTarget = options.outputMode !== 'single' || items.length === 1;
    return {
      ...item,
      meta: showTarget && targetName ? `${sizeInfo} · Xuất: ${targetName}` : sizeInfo,
    };
  }), [items, options, itemTargetPdf]);

  const loading = items.some((item) => item.status === 'loading');
  const failed = items.filter((item) => item.status === 'error').length;
  const blocked = !items.length ? 'Thêm ít nhất một ảnh.' : loading ? 'Đang kiểm tra ảnh…' : failed ? `Xóa ${failed} ảnh bị lỗi trước khi tạo PDF.` : '';
  const totalResultSize = results.reduce((sum, item) => sum + item.blob.size, 0);
  const totalResultPages = results.reduce((sum, item) => sum + (item.pageCount || 0), 0);

  async function exportPdf() {
    const plan = plannedPdfs;
    const totalImages = items.length;
    const label = plan.length > 1 ? `Đang tạo ${plan.length} file PDF…` : 'Đang tạo PDF…';

    const created = await task.run(label, async ({ signal, progress }) => {
      const output = [];
      let processed = 0;

      for (const entry of plan) {
        signal?.throwIfAborted();
        const blob = await buildImagesPdf(
          entry.items.map((item) => ({ name: item.name, load: () => prepareImageForPdf(item.file) })),
          options,
          {
            signal,
            onProgress: (done) => progress(processed + done, totalImages),
          },
        );
        processed += entry.items.length;
        output.push({ blob, name: entry.name, pageCount: entry.items.length });
      }
      return output;
    });

    if (created) setResults(created);
  }

  async function downloadZip() {
    if (zipping || results.length < 2) return;
    setZipping(true);
    try {
      const { default: JSZip } = await import('jszip');
      const zip = new JSZip();
      results.forEach((item) => zip.file(item.name, item.blob));
      const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      downloadBlob(blob, `anh-sang-pdf-${results.length}-file.zip`);
    } catch (error) {
      console.warn(error);
      setRejections([`Không tạo được file ZIP: ${error.message}. Hãy tải từng file PDF.`]);
    } finally {
      setZipping(false);
    }
  }

  const outputModeHint = {
    single: plannedPdfs[0]
      ? `Tất cả ảnh ghép thành 1 file: ${plannedPdfs[0].name}`
      : 'Ghép tất cả ảnh theo thứ tự thành 1 file PDF duy nhất.',
    separate: items.length > 1
      ? `Sẽ tạo ${plannedPdfs.length} file PDF riêng (tải lẻ hoặc tải 1 file .zip).`
      : 'Mỗi ảnh xuất thành một file PDF 1 trang riêng biệt.',
    group: items.length > 1
      ? `Tự động gom ảnh cùng tên gốc (sau khi bỏ trang-*) thành ${plannedPdfs.length} file PDF.`
      : 'Ảnh cùng tên gốc (ví dụ A-trang-1, A-trang-2) sẽ tự động gộp thành A.pdf.',
  }[options.outputMode];

  const actionLabel = !items.length
    ? 'Tạo PDF'
    : plannedPdfs.length > 1
      ? `Tạo ${plannedPdfs.length} file PDF`
      : `Tạo PDF (${items.length} trang)`;

  return (
    <div className={styles.toolLayout}>
      <div className={styles.toolMain}>
        <FileDropzone
          rules={RULES}
          multiple
          disabled={task.busy}
          compact={items.length > 0}
          title={items.length ? 'Thêm ảnh' : 'Kéo thả ảnh vào đây hoặc bấm để chọn'}
          onFiles={addFiles}
          onReject={setRejections}
        />
        {items.length > 0 && (
          <>
            <div className={styles.listToolbar}>
              <span>
                {items.length} ảnh
                {plannedPdfs.length > 1 ? ` → ${plannedPdfs.length} PDF` : ''}
                {' · '}
                {formatBytes(items.reduce((sum, item) => sum + item.size, 0))}
              </span>
              <span className={styles.listToolbarActions}>
                <button
                  type="button"
                  className={styles.linkButton}
                  disabled={task.busy || items.length < 2}
                  onClick={() => { setItems((current) => [...current].sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true }))); clearOutput(); }}
                >
                  Sắp xếp theo tên
                </button>
                <button type="button" className={styles.linkButton} disabled={task.busy} onClick={restart}>
                  <FiTrash2 aria-hidden="true" /> Xóa tất cả
                </button>
              </span>
            </div>
            <p className={styles.fieldHint}>
              {options.outputMode === 'separate'
                ? 'Mỗi ảnh sẽ xuất thành một file PDF riêng theo tên ảnh.'
                : options.outputMode === 'group'
                  ? 'Ảnh cùng tên gốc sẽ tự động gộp vào cùng một file PDF theo thứ tự danh sách.'
                  : 'Mỗi ảnh là một trang, theo thứ tự trong danh sách. Kéo thả hoặc dùng nút mũi tên để đổi thứ tự.'}
            </p>
            <SortableFileList
              items={listItems}
              label="Ảnh sẽ đưa vào PDF"
              noun="ảnh"
              disabled={task.busy}
              onMove={(from, to) => { setItems((current) => moveItem(current, from, to)); clearOutput(); }}
              onRemove={removeItem}
            />
          </>
        )}
      </div>

      <aside className={styles.toolSide} aria-label="Tùy chọn ảnh sang PDF">
        <ChoiceGroup
          legend="Cách tạo PDF"
          value={options.outputMode}
          options={OUTPUT_MODES}
          disabled={task.busy}
          hint={outputModeHint}
          onChange={(value) => changeOption('outputMode', value)}
        />
        <label className={styles.checkboxRow} htmlFor={stripTrangId}>
          <input
            id={stripTrangId}
            type="checkbox"
            checked={options.stripTrang}
            disabled={task.busy}
            onChange={(event) => changeOption('stripTrang', event.target.checked)}
          />
          <span>
            <strong>Tự động bỏ <code>trang-*</code> trong tên file</strong>
            <small>Ví dụ: <code>bao-gia-trang-01.png</code> → <code>bao-gia.pdf</code></small>
          </span>
        </label>
        <ChoiceGroup legend="Khổ trang" value={options.pageSize} options={PAGE_SIZES} disabled={task.busy} onChange={(value) => changeOption('pageSize', value)} />
        <ChoiceGroup
          legend="Hướng trang"
          value={options.orientation}
          options={ORIENTATIONS}
          disabled={task.busy || options.pageSize === 'image'}
          hint={options.pageSize === 'image' ? 'Trang theo kích thước ảnh luôn cùng hướng với ảnh.' : 'Tự động: ảnh ngang dùng trang ngang, ảnh dọc dùng trang dọc.'}
          onChange={(value) => changeOption('orientation', value)}
        />
        <ChoiceGroup legend="Lề trang" value={options.marginMm} options={MARGINS} disabled={task.busy} onChange={(value) => changeOption('marginMm', value)} />

        {!results.length && (
          <>
            <button type="button" className={styles.primary} disabled={Boolean(blocked) || task.busy} onClick={exportPdf}>
              <FiFileText aria-hidden="true" /> {actionLabel}
            </button>
            <BlockedReason>{task.busy ? '' : blocked}</BlockedReason>
          </>
        )}
        <TaskStatus task={task} messages={rejections} />

        {results.length === 1 && (
          <ResultBox
            title="Đã tạo PDF"
            detail={`${results[0].name} · ${results[0].pageCount} trang · ${formatBytes(results[0].blob.size)}`}
            onRestart={restart}
          >
            <a className={styles.primary} href={results[0].url} download={results[0].name}>
              <FiDownload aria-hidden="true" /> Tải PDF
            </a>
          </ResultBox>
        )}

        {results.length > 1 && (
          <>
            <ResultBox
              title={`Đã tạo ${results.length} file PDF`}
              detail={`${totalResultPages} trang · Tổng ${formatBytes(totalResultSize)}`}
              onRestart={restart}
              restartDisabled={zipping}
            >
              <button type="button" className={styles.primary} disabled={zipping} onClick={downloadZip}>
                <FiArchive aria-hidden="true" /> {zipping ? 'Đang nén…' : 'Tải tất cả (.zip)'}
              </button>
            </ResultBox>
            <ul className={styles.outputList} aria-label="File PDF đã tạo">
              {results.map((item) => (
                <li key={item.name}>
                  <span className={styles.fileInfo}>
                    <strong title={item.name}>{item.name}</strong>
                    <span className={styles.fileMeta}>{item.pageCount} trang · {formatBytes(item.blob.size)}</span>
                  </span>
                  <a className={styles.iconButton} href={item.url} download={item.name} aria-label={`Tải ${item.name}`} title="Tải PDF">
                    <FiDownload aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}
      </aside>
    </div>
  );
}
