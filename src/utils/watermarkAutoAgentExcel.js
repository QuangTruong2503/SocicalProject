/**
 * Excel (.xlsx / .csv) and Agent Naming Pack (.zip) export/import utilities
 * for /tools/watermark/auto. Loaded dynamically on user click to keep main bundle slim.
 */
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { saveAs } from './fileSaver.js';
import {
  AGENT_EXCEL_HEADERS,
  AGENT_EXCEL_SHEET,
  SAVED_RENAME_HEADERS,
  SAVED_RENAME_SHEET,
  buildAgentExportEntries,
  buildAgentPromptText,
  parseStoreColumnHeader,
  storeColumnHeader,
} from './watermarkAutoAgentNaming.js';

function dateStamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

/** Creates an Excel workbook listing every source image ready for Agent or manual batch naming. */
export function createAgentImageWorkbook({
  products = [],
  stores = [],
  indexData = null,
  multiStoreColumns = false,
  onlyMissingImages = false,
  entries: prebuiltEntries = null,
}) {
  const entries = prebuiltEntries ?? buildAgentExportEntries({ products, stores, indexData, onlyMissingImages });
  if (!entries.length) {
    throw new Error('Không có ảnh nào cần xuất đặt tên (hãy chọn sản phẩm có ảnh hoặc bỏ chọn lọc ảnh đã có).');
  }

  const useStoreCols = multiStoreColumns && stores.length > 1;
  const headers = useStoreCols
    ? [
      ...AGENT_EXCEL_HEADERS.slice(0, 7),
      ...stores.map((store) => storeColumnHeader(store)),
      AGENT_EXCEL_HEADERS[8],
    ]
    : [...AGENT_EXCEL_HEADERS];

  const rows = entries.map((entry) => {
    const base = [
      entry.imageId,
      entry.productName,
      entry.sourceName,
      entry.sourcePath,
      entry.previewFileName,
      entry.usedNames.join(', '),
      entry.existingSuggestion,
    ];
    if (useStoreCols) {
      return [...base, ...stores.map(() => ''), entry.cacheKey];
    }
    return [...base, '', entry.cacheKey];
  });

  const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  sheet['!cols'] = [
    { wch: 12 },
    { wch: 32 },
    { wch: 24 },
    { wch: 44 },
    { wch: 20 },
    { wch: 34 },
    { wch: 34 },
    ...(useStoreCols ? stores.map(() => ({ wch: 36 })) : [{ wch: 38 }]),
    { wch: 42 },
  ];
  sheet['!autofilter'] = { ref: sheet['!ref'] };

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, AGENT_EXCEL_SHEET);
  return { workbook, entries, headers };
}

/** Exports only the Excel naming sheet (.xlsx) — instant, ideal for local Agents or manual editing. */
export function exportAgentImageExcel(options) {
  const { workbook, entries } = createAgentImageWorkbook(options);
  const data = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
  saveAs(
    new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    `Watermark-dat-ten-anh-agent-${dateStamp()}.xlsx`,
  );
  return entries;
}

/**
 * Exports a complete compact ZIP package for ANY external AI Agent:
 * - PROMPT_CHO_AGENT.md (ready-to-paste instructions & user naming rules)
 * - danh-sach-dat-ten.xlsx (pre-filled with stable IDs & fingerprints)
 * - manifest.json (structured metadata for code/CLI agents)
 * - anh-xem-truoc/<001>__<id>.jpg (compact ≤512px JPEG thumbnails, no logo)
 */
export async function exportAgentPackageZip({
  products = [],
  stores = [],
  indexData = null,
  userPrompt = '',
  multiStoreColumns = false,
  onlyMissingImages = false,
  createPreviewBlob,
  onProgress,
}) {
  const { workbook, entries } = createAgentImageWorkbook({
    products,
    stores,
    indexData,
    multiStoreColumns,
    onlyMissingImages,
  });

  const zip = new JSZip();
  const promptText = buildAgentPromptText({
    entries,
    stores,
    userPrompt,
    multiStoreColumns,
    hasPreviewZip: true,
  });
  zip.file('PROMPT_CHO_AGENT.md', promptText);

  const excelArray = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
  zip.file('danh-sach-dat-ten.xlsx', excelArray);

  const previewFolder = zip.folder('anh-xem-truoc');
  const skippedPreviews = [];

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    onProgress?.({ current: i + 1, total: entries.length, name: entry.sourceName });
    try {
      const file = await entry.handle.getFile();
      const blob = createPreviewBlob ? await createPreviewBlob(file) : file;
      previewFolder.file(entry.previewFileName, blob);
    } catch {
      skippedPreviews.push(entry.sourcePath);
    }
  }

  const manifest = {
    createdAt: new Date().toISOString(),
    totalImages: entries.length,
    multiStoreColumns: Boolean(multiStoreColumns && stores.length > 1),
    stores: stores.map((store) => ({
      name: store.name,
      folderCode: store.folderCode,
      namePrefix: store.namePrefix || '',
      nameSuffix: store.nameSuffix || '',
      namingMode: store.namingMode,
    })),
    skippedPreviews,
    images: entries.map((entry) => ({
      imageId: entry.imageId,
      productName: entry.productName,
      sourceName: entry.sourceName,
      sourcePath: entry.sourcePath,
      previewFile: `anh-xem-truoc/${entry.previewFileName}`,
      usedNames: entry.usedNames,
      existingSuggestion: entry.existingSuggestion,
      fingerprintKey: entry.cacheKey,
    })),
  };
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));

  const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  saveAs(zipBlob, `Agent-dat-ten-anh-${dateStamp()}.zip`);
  return { total: entries.length, skippedPreviews };
}

/** Parses an uploaded .xlsx, .xls, or .csv naming file returned by an Agent or edited in Excel. */
export async function parseAgentImageExcelFile(file) {
  if (!/\.(xlsx?|csv)$/i.test(file?.name ?? '')) {
    throw new Error('Vui lòng chọn file Excel (.xlsx, .xls) hoặc .csv.');
  }
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const sheet = workbook.Sheets[AGENT_EXCEL_SHEET] ?? workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet?.['!ref']) throw new Error('Không tìm thấy sheet dữ liệu trong file.');

  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', blankrows: true, raw: true });
  const headers = (rows[0] ?? []).map((val) => String(val ?? '').trim());

  const idCol = headers.findIndex((h) => /^id ảnh$|^id$/i.test(h));
  const fpCol = headers.findIndex((h) => /^vân tay nguồn$/i.test(h));
  const productCol = headers.findIndex((h) => /^sản phẩm$/i.test(h));
  const sourceCol = headers.findIndex((h) => /^ảnh nguồn$/i.test(h));
  const nameCol = headers.findIndex((h) => /^tên ảnh mới$|^tên file mới$|^tên mới$/i.test(h));
  const storeCols = headers
    .map((h, index) => ({ index, code: parseStoreColumnHeader(h) }))
    .filter((item) => item.code);

  if (nameCol < 0 && storeCols.length === 0) {
    throw new Error('File Excel cần có cột “Tên ảnh mới” hoặc cột “Tên mới [<Mã cửa hàng>]”. Hãy dùng file mẫu đã xuất từ trang này.');
  }
  if (idCol < 0 && fpCol < 0 && (productCol < 0 || sourceCol < 0)) {
    throw new Error('File Excel thiếu cột định danh (“ID ảnh”, “Vân tay nguồn” hoặc “Sản phẩm” + “Ảnh nguồn”).');
  }

  const start = XLSX.utils.decode_range(sheet['!ref']).s;
  const checkFormulaCols = [idCol, fpCol, nameCol, ...storeCols.map((c) => c.index)].filter((c) => c >= 0);

  return rows.slice(1).flatMap((row, idx) => {
    if (row.every((cell) => String(cell ?? '').trim() === '')) return [];
    const rowIndex = start.r + idx + 1;
    for (const col of checkFormulaCols) {
      if (sheet[XLSX.utils.encode_cell({ r: rowIndex, c: start.c + col })]?.f) {
        throw new Error(`Dòng ${rowIndex + 1}: Không dùng công thức Excel trong cột ID hoặc tên ảnh.`);
      }
    }
    const byStore = {};
    for (const col of storeCols) {
      const value = String(row[col.index] ?? '').trim();
      if (value) byStore[col.code] = value;
    }
    return [{
      rowNumber: rowIndex + 1,
      imageId: idCol >= 0 ? String(row[idCol] ?? '').trim() : '',
      fingerprintKey: fpCol >= 0 ? String(row[fpCol] ?? '').trim() : '',
      productName: productCol >= 0 ? String(row[productCol] ?? '').trim() : '',
      sourceName: sourceCol >= 0 ? String(row[sourceCol] ?? '').trim() : '',
      newName: nameCol >= 0 ? String(row[nameCol] ?? '').trim() : '',
      byStore,
    }];
  });
}

/** Creates an Excel workbook for batch renaming already-saved files inside Result/<Store>/<Product>/. */
export function createSavedRenameWorkbook(savedItems) {
  if (!savedItems?.length) throw new Error('Chưa có ảnh đã lưu nào để xuất Excel đổi tên.');
  const rows = savedItems.map((item) => [
    item.id,
    item.storeName,
    item.productName,
    item.sourceName || '',
    item.outputName,
    item.outputName.replace(/\.jpg$/i, ''),
  ]);
  const sheet = XLSX.utils.aoa_to_sheet([SAVED_RENAME_HEADERS, ...rows]);
  sheet['!cols'] = [{ wch: 46 }, { wch: 22 }, { wch: 30 }, { wch: 22 }, { wch: 38 }, { wch: 38 }];
  sheet['!autofilter'] = { ref: sheet['!ref'] };
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, SAVED_RENAME_SHEET);
  return workbook;
}

export function exportSavedRenameExcel(savedItems) {
  const data = XLSX.write(createSavedRenameWorkbook(savedItems), { type: 'array', bookType: 'xlsx' });
  saveAs(
    new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    `Watermark-doi-ten-anh-da-luu-${dateStamp()}.xlsx`,
  );
}

export async function parseSavedRenameExcelFile(file) {
  if (!/\.(xlsx?|csv)$/i.test(file?.name ?? '')) {
    throw new Error('Vui lòng chọn file Excel (.xlsx, .xls) hoặc .csv.');
  }
  const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const sheet = workbook.Sheets[SAVED_RENAME_SHEET] ?? workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet?.['!ref']) throw new Error('Không tìm thấy sheet dữ liệu trong Excel.');

  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', blankrows: true, raw: true });
  const headers = (rows[0] ?? []).map((val) => String(val ?? '').trim());
  const idCol = headers.indexOf(SAVED_RENAME_HEADERS[0]);
  const newCol = headers.indexOf(SAVED_RENAME_HEADERS[5]);
  if (idCol < 0 || newCol < 0 || headers.lastIndexOf(SAVED_RENAME_HEADERS[0]) !== idCol || headers.lastIndexOf(SAVED_RENAME_HEADERS[5]) !== newCol) {
    throw new Error('Excel cần có đúng một cột “ID mục” và một cột “Tên file mới”. Hãy dùng file đã xuất từ mục Kiểm tra mới lưu.');
  }

  const start = XLSX.utils.decode_range(sheet['!ref']).s;
  return rows.slice(1).flatMap((row, idx) => {
    if (row.every((cell) => String(cell ?? '').trim() === '')) return [];
    const rowIndex = start.r + idx + 1;
    for (const col of [idCol, newCol]) {
      if (sheet[XLSX.utils.encode_cell({ r: rowIndex, c: start.c + col })]?.f) {
        throw new Error(`Dòng ${rowIndex + 1}: Không dùng công thức Excel trong cột ID mục hoặc Tên file mới.`);
      }
    }
    return [{
      id: String(row[idCol] ?? '').trim(),
      newName: String(row[newCol] ?? '').trim(),
      rowNumber: rowIndex + 1,
    }];
  });
}
