/**
 * Pure domain utilities for the "Agent Naming Pack + Batch Excel Import" workflow
 * in /tools/watermark/auto (0 API calls, cross-session matching, multi-store SEO support,
 * and batch renaming of already-saved Result files).
 */
import { IMAGE_NAME_LIMITS, slugifyFileName } from '../../supabase/functions/suggest-image-names/imageNaming.js';
import { getOutputFolderName } from './watermarkAutoFolderNames.js';
import {
  aiCacheKeyOf,
  composeStoreFileBaseName,
  getCachedAiSuggestion,
  getUsedNamesForSource,
  productKeyOf,
  sourceFingerprint,
  storeFolderKeyOf,
} from './watermarkAutoStores.js';

export const AGENT_EXCEL_SHEET = 'Dat ten anh';
export const AGENT_EXCEL_HEADERS = Object.freeze([
  'ID ảnh',
  'Sản phẩm',
  'Ảnh nguồn',
  'Đường dẫn nguồn',
  'File xem trước',
  'Tên đã dùng (cửa hàng khác)',
  'Tên gợi ý hiện có',
  'Tên ảnh mới',
  'Vân tay nguồn',
]);

export const SAVED_RENAME_SHEET = 'Doi ten anh da luu';
export const SAVED_RENAME_HEADERS = Object.freeze([
  'ID mục',
  'Cửa hàng',
  'Sản phẩm',
  'Ảnh nguồn',
  'Tên file hiện tại',
  'Tên file mới',
]);

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/;
const STORE_COL_PREFIX = 'Tên mới [';

/** Column header for a per-store custom naming column: "Tên mới [CuaHangC]". */
export function storeColumnHeader(store) {
  return `${STORE_COL_PREFIX}${store.folderCode}]`;
}

/** Extracts the folderCode from a per-store column header, or null if not a store column. */
export function parseStoreColumnHeader(header) {
  const text = String(header ?? '').trim();
  if (!text.startsWith(STORE_COL_PREFIX) || !text.endsWith(']')) return null;
  const code = text.slice(STORE_COL_PREFIX.length, -1).trim();
  return code || null;
}

/** Normalizes any user/agent-provided filename (with or without .jpg) into a safe lowercase slug. */
export function sanitizeImportedBaseName(raw) {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/\.(jpe?g|png|webp)$/i, '');
  let slug = slugifyFileName(cleaned, IMAGE_NAME_LIMITS.maxSuggestedNameLength);
  if (!slug) return '';
  if (WINDOWS_RESERVED.test(slug)) slug = `${slug}-anh`;
  return slug;
}

/**
 * Builds the flat ordered list of source image rows to export for an external Agent.
 * When `onlyMissingForStores` is passed, omits images already saved on disk for ALL targeted stores.
 */
export function buildAgentExportEntries({ products = [], stores = [], indexData = null, onlyMissingImages = false }) {
  const entries = [];
  let seq = 0;

  for (const product of products) {
    const folderName = getOutputFolderName(product);
    for (const image of product.images ?? []) {
      const fp = sourceFingerprint(image);
      if (onlyMissingImages && stores.length > 0) {
        const allHave = stores.every((store) => Boolean(product.storeStates?.[store.id]?.savedByFingerprint?.[fp]));
        if (allHave) continue;
      }

      seq += 1;
      const previewFileName = `${String(seq).padStart(3, '0')}__${image.id}.jpg`;
      const cached = getCachedAiSuggestion(indexData, product.name, fp);
      const excludeCode = stores.length === 1 ? stores[0].folderCode : null;
      const usedNames = getUsedNamesForSource(indexData, folderName, fp, excludeCode);
      const cacheKey = aiCacheKeyOf(product.name, fp);

      entries.push({
        seq,
        imageId: image.id,
        productId: product.id,
        productName: product.name,
        productFolderName: folderName,
        sourceName: image.sourceName,
        sourcePath: `${product.relativePath}/${image.sourceName}`,
        previewFileName,
        fingerprint: fp,
        cacheKey,
        usedNames,
        existingSuggestion: cached?.name ?? '',
        position: image.position,
        handle: image.handle,
        size: image.size,
        lastModified: image.lastModified,
      });
    }
  }
  return entries;
}

/**
 * Generates a ready-to-send Vietnamese prompt (`PROMPT_CHO_AGENT.md`) for external Agents
 * (ChatGPT, Gemini, Claude, Antigravity, Codex...) describing the exact Excel/ZIP format,
 * user's naming rules, target stores, and anti-duplication guidelines.
 */
export function buildAgentPromptText({
  entries = [],
  stores = [],
  userPrompt = '',
  multiStoreColumns = false,
  hasPreviewZip = true,
}) {
  const uniqueProducts = [...new Set(entries.map((e) => e.productName))];
  const usedStoreList = stores.map((store) => {
    const affixes = [
      store.namePrefix ? `tiền tố "${store.namePrefix}-"` : null,
      store.nameSuffix ? `hậu tố "-${store.nameSuffix}"` : null,
    ].filter(Boolean).join(', ');
    return `- **${store.name}** (thư mục \`Result/${store.folderCode}/\`, ${affixes || 'không tiền tố/hậu tố riêng'})`;
  });

  const targetColumns = multiStoreColumns && stores.length > 1
    ? stores.map((store) => `\`${storeColumnHeader(store)}\``).join(', ')
    : '`Tên ảnh mới`';

  const lines = [
    '# HƯỚNG DẪN ĐẶT TÊN ẢNH SẢN PHẨM CHO AGENT',
    '',
    `Tổng cộng: **${entries.length} ảnh** thuộc **${uniqueProducts.length} sản phẩm**.`,
    '',
    '## 1. File trong gói này',
    '- `danh-sach-dat-ten.xlsx`: Bảng danh sách ảnh cần đặt tên (KHÔNG sửa hoặc xóa các cột `ID ảnh`, `Vân tay nguồn`).',
    ...(hasPreviewZip
      ? ['- `anh-xem-truoc/`: Ảnh thu nhỏ rõ nét (≤512px) chưa gắn logo. Tên file khớp 1-1 với cột `File xem trước` trong Excel.']
      : ['- Ảnh gốc nằm theo cột `Đường dẫn nguồn` trên máy tính của người dùng.']),
    '- `manifest.json`: Bản JSON cùng dữ liệu (nếu Agent muốn đọc bằng code/script).',
    '',
    '## 2. Nhiệm vụ của Agent',
    `1. Xem từng ảnh tương ứng với mỗi dòng trong \`danh-sach-dat-ten.xlsx\`.`,
    `2. Điền tên file chuẩn SEO (chữ thường không dấu, chỉ gồm \`a-z\`, \`0-9\` và dấu \`-\`, không khoảng trắng, không cần ghi \`.jpg\` hoặc có \`.jpg\` đều được) vào cột: ${targetColumns}.`,
    '3. Giữ nguyên thứ tự dòng, giữ nguyên cột `ID ảnh` và `Vân tay nguồn`.',
    '4. Không đặt trùng tên giữa các ảnh trong cùng một sản phẩm.',
    '5. Nếu cột `Tên đã dùng (cửa hàng khác)` đã có tên, hãy ưu tiên mô tả bằng từ khóa/góc chụp khác tự nhiên để tránh trùng lặp SEO giữa các gian hàng.',
    '6. Xuất trả lại đúng file `danh-sach-dat-ten.xlsx` đã điền đầy đủ (hoặc trả bảng Markdown gồm 2 cột `ID ảnh` và cột tên mới để người dùng dán trực tiếp vào web).',
    '',
  ];

  if (usedStoreList.length) {
    lines.push('## 3. Các cửa hàng mục tiêu');
    lines.push(...usedStoreList);
    if (multiStoreColumns && stores.length > 1) {
      lines.push('');
      lines.push('> Đang bật chế độ **tách cột riêng theo cửa hàng**: hãy điền tên khác nhau cho từng cột cửa hàng để tối ưu SEO độc lập.');
    } else if (stores.length > 1) {
      lines.push('');
      lines.push('> Đang dùng **1 cột `Tên ảnh mới` chung**: hệ thống sẽ tự động gắn tiền tố/hậu tố riêng của từng cửa hàng khi lưu để không bị trùng nhau.');
    }
    lines.push('');
  }

  if (userPrompt && userPrompt.trim()) {
    lines.push('## 4. Quy tắc đặt tên chi tiết của người dùng');
    lines.push('```text');
    lines.push(userPrompt.trim());
    lines.push('```');
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Parses text pasted directly from an AI Agent chat window:
 * - Markdown tables (`| ID ảnh | Tên ảnh mới |` or with per-store columns)
 * - TSV / CSV pasted from Excel / Google Sheets
 * - `id: new-name` or `id -> new-name` pairs
 * - Plain list of filenames (one per line, matched in order against `entries`)
 */
export function parseAgentPastedText(rawText, entries = []) {
  const cleaned = String(rawText ?? '')
    .replace(/```[a-z]*\r?\n?/gi, '')
    .replace(/```/g, '')
    .trim();
  if (!cleaned) throw new Error('Chưa có nội dung dán từ Agent.');

  const rawLines = cleaned
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(line));

  if (!rawLines.length) throw new Error('Không tìm thấy dòng dữ liệu hợp lệ.');

  const isMarkdownTable = rawLines.some((line) => line.includes('|'));
  const isTsv = !isMarkdownTable && rawLines.some((line) => line.includes('\t'));

  if (isMarkdownTable || isTsv) {
    const splitRow = (line) => {
      if (isMarkdownTable) {
        const trimmed = line.replace(/^\|/, '').replace(/\|$/, '');
        return trimmed.split('|').map((cell) => cell.trim());
      }
      return line.split('\t').map((cell) => cell.trim());
    };

    const matrix = rawLines.map(splitRow);
    const first = matrix[0];
    const hasHeader = first.some((cell) => /id ảnh|tên ảnh mới|tên mới|vân tay|sản phẩm/i.test(cell));

    if (hasHeader) {
      const headers = first;
      const idIdx = headers.findIndex((h) => /^id ảnh$|^id$/i.test(h));
      const fpIdx = headers.findIndex((h) => /^vân tay nguồn$/i.test(h));
      const productIdx = headers.findIndex((h) => /^sản phẩm$/i.test(h));
      const sourceIdx = headers.findIndex((h) => /^ảnh nguồn$/i.test(h));
      const nameIdx = headers.findIndex((h) => /^tên ảnh mới$|^tên file mới$|^tên mới$/i.test(h));
      const storeCols = headers
        .map((h, index) => ({ index, code: parseStoreColumnHeader(h) }))
        .filter((item) => item.code);

      if (nameIdx < 0 && !storeCols.length) {
        throw new Error('Bảng dán vào cần có cột “Tên ảnh mới” hoặc cột “Tên mới [<Mã cửa hàng>]”.');
      }

      return matrix.slice(1).map((cells, idx) => {
        const byStore = {};
        for (const col of storeCols) {
          const val = cells[col.index] ?? '';
          if (val) byStore[col.code] = val;
        }
        return {
          rowNumber: idx + 2,
          imageId: idIdx >= 0 ? (cells[idIdx] ?? '') : '',
          fingerprintKey: fpIdx >= 0 ? (cells[fpIdx] ?? '') : '',
          productName: productIdx >= 0 ? (cells[productIdx] ?? '') : '',
          sourceName: sourceIdx >= 0 ? (cells[sourceIdx] ?? '') : '',
          newName: nameIdx >= 0 ? (cells[nameIdx] ?? '') : '',
          byStore,
        };
      });
    }

    // Headerless 2-column table: [id, newName]
    return matrix.map((cells, idx) => ({
      rowNumber: idx + 1,
      imageId: cells.length >= 2 ? cells[0] : (entries[idx]?.imageId ?? ''),
      fingerprintKey: '',
      productName: '',
      sourceName: '',
      newName: cells.length >= 2 ? cells[cells.length - 1] : cells[0],
      byStore: {},
    }));
  }

  // Plain lines: either "p1-1: ten-anh.jpg" / "p1-1 -> ten-anh.jpg" or sequential filenames.
  return rawLines.map((line, idx) => {
    const stripped = line.replace(/^\d+[.)]\s+/, '').trim();
    const pairMatch = /^([A-Za-z0-9_-]{1,64})\s*(?:->|→|:|=)\s*(.+)$/.exec(stripped);
    if (pairMatch) {
      return {
        rowNumber: idx + 1,
        imageId: pairMatch[1].trim(),
        fingerprintKey: '',
        productName: '',
        sourceName: '',
        newName: pairMatch[2].trim(),
        byStore: {},
      };
    }
    const target = entries[idx];
    return {
      rowNumber: idx + 1,
      imageId: target?.imageId ?? '',
      fingerprintKey: target?.cacheKey ?? '',
      productName: target?.productName ?? '',
      sourceName: target?.sourceName ?? '',
      newName: stripped,
      byStore: {},
    };
  });
}

/**
 * Matches imported Excel/pasted rows against currently loaded products & stores.
 * Uses 3-tier resilient matching (Vân tay nguồn -> ID ảnh -> Sản phẩm + Ảnh nguồn)
 * so imports still match 100% even after a page reload.
 */
export function resolveImportedImageNames({ rows = [], products = [], stores = [] }) {
  if (!rows.length) {
    throw new Error('Không tìm thấy dòng tên ảnh nào để nhập.');
  }

  const entryByCacheKey = new Map();
  const entryByImageId = new Map();
  const entryByProductSource = new Map();
  const selectedEntries = [];

  for (const product of products) {
    const pKey = productKeyOf(product);
    for (const image of product.images ?? []) {
      const fp = sourceFingerprint(image);
      const cacheKey = aiCacheKeyOf(product.name, fp);
      const entry = {
        imageId: image.id,
        productId: product.id,
        productName: product.name,
        productKey: pKey,
        sourceName: image.sourceName,
        position: image.position,
        fingerprint: fp,
        cacheKey,
        selected: Boolean(product.selected),
      };
      entryByCacheKey.set(cacheKey.toLowerCase(), entry);
      entryByImageId.set(image.id.toLowerCase(), entry);
      const psKey = `${pKey}::${image.sourceName.toLowerCase()}`;
      if (!entryByProductSource.has(psKey)) entryByProductSource.set(psKey, entry);
      if (product.selected) selectedEntries.push(entry);
    }
  }

  const shared = new Map(); // cacheKey -> sanitizedSlug
  const byStore = new Map(); // storeFolderKey -> Map<cacheKey, sanitizedSlug>
  const matchedCacheKeys = new Set();
  const unmatchedRows = [];
  const invalidRows = [];
  const previewRows = [];

  for (const row of rows) {
    const rawFp = String(row.fingerprintKey ?? '').trim().toLowerCase();
    const rawId = String(row.imageId ?? '').trim().toLowerCase();
    const rawProd = String(row.productName ?? '').trim().toLowerCase();
    const rawSrc = String(row.sourceName ?? '').trim().toLowerCase();

    const matched = (rawFp && entryByCacheKey.get(rawFp))
      || (rawId && entryByImageId.get(rawId))
      || (rawProd && rawSrc && entryByProductSource.get(`${rawProd}::${rawSrc}`))
      || null;

    const hasShared = Boolean(String(row.newName ?? '').trim());
    const storeEntries = Object.entries(row.byStore ?? {}).filter(([, val]) => Boolean(String(val ?? '').trim()));
    if (!hasShared && !storeEntries.length) continue;

    if (!matched) {
      unmatchedRows.push({ rowNumber: row.rowNumber, id: row.imageId || row.sourceName || `#${row.rowNumber}` });
      continue;
    }

    let anyValid = false;
    let sharedSlug = '';
    if (hasShared) {
      sharedSlug = sanitizeImportedBaseName(row.newName);
      if (!sharedSlug) {
        invalidRows.push({ rowNumber: row.rowNumber, value: row.newName, reason: 'Tên ảnh không có chữ cái hoặc chữ số hợp lệ.' });
      } else {
        shared.set(matched.cacheKey, sharedSlug);
        anyValid = true;
      }
    }

    const storeSlugs = {};
    for (const [folderCode, rawVal] of storeEntries) {
      const slug = sanitizeImportedBaseName(rawVal);
      if (!slug) {
        invalidRows.push({ rowNumber: row.rowNumber, value: rawVal, reason: `Tên ảnh cho cửa hàng ${folderCode} không hợp lệ.` });
        continue;
      }
      const sKey = storeFolderKeyOf(folderCode);
      let storeMap = byStore.get(sKey);
      if (!storeMap) {
        storeMap = new Map();
        byStore.set(sKey, storeMap);
      }
      storeMap.set(matched.cacheKey, slug);
      storeSlugs[sKey] = slug;
      anyValid = true;
    }

    if (anyValid) {
      matchedCacheKeys.add(matched.cacheKey);
      const storePreviews = {};
      for (const store of stores) {
        const sKey = storeFolderKeyOf(store.folderCode);
        if (storeSlugs[sKey]) {
          storePreviews[store.id] = `${storeSlugs[sKey]}.jpg`;
        } else if (sharedSlug) {
          storePreviews[store.id] = `${composeStoreFileBaseName({
            suggestedName: sharedSlug,
            productName: matched.productName,
            position: matched.position,
            store,
          })}.jpg`;
        }
      }
      previewRows.push({
        cacheKey: matched.cacheKey,
        imageId: matched.imageId,
        productName: matched.productName,
        sourceName: matched.sourceName,
        sharedName: sharedSlug ? `${sharedSlug}.jpg` : '',
        storePreviews,
      });
    }
  }

  // Detect duplicates within same product (or same store+product) so user is informed cleanly.
  const duplicateWarnings = [];
  if (stores.length > 0) {
    for (const store of stores) {
      const seenByProduct = new Map();
      for (const row of previewRows) {
        const fileName = row.storePreviews[store.id];
        if (!fileName) continue;
        const key = `${row.productName.toLowerCase()}::${fileName.toLowerCase()}`;
        const prev = seenByProduct.get(key);
        if (prev) {
          duplicateWarnings.push(`[${store.name}] ${row.productName}: "${fileName}" trùng giữa ${prev} và ${row.sourceName} (sẽ tự thêm hậu tố -2).`);
        } else {
          seenByProduct.set(key, row.sourceName);
        }
      }
    }
  } else {
    const seenByProduct = new Map();
    for (const row of previewRows) {
      if (!row.sharedName) continue;
      const key = `${row.productName.toLowerCase()}::${row.sharedName.toLowerCase()}`;
      const prev = seenByProduct.get(key);
      if (prev) {
        duplicateWarnings.push(`${row.productName}: "${row.sharedName}" trùng giữa ${prev} và ${row.sourceName} (sẽ tự thêm hậu tố -2).`);
      } else {
        seenByProduct.set(key, row.sourceName);
      }
    }
  }

  const missingEntries = selectedEntries.filter((entry) => {
    if (shared.has(entry.cacheKey)) return false;
    if (stores.length > 0) {
      return stores.some((store) => !byStore.get(storeFolderKeyOf(store.folderCode))?.has(entry.cacheKey));
    }
    return true;
  });

  return {
    shared,
    byStore,
    matchedCount: matchedCacheKeys.size,
    selectedTotal: selectedEntries.length,
    selectedCovered: selectedEntries.length - missingEntries.length,
    missingEntries,
    unmatchedRows,
    invalidRows,
    duplicateWarnings,
    previewRows,
  };
}

/**
 * Validates a batch rename Excel for already-saved files in Result (Step 4 Inspector)
 * before touching any file on disk.
 */
export function prepareSavedBatchRenames(rows, savedItems) {
  if (!rows.length) throw new Error('File Excel chưa có dòng đổi tên nào.');
  const byId = new Map(savedItems.map((item) => [item.id, item]));
  const seenIds = new Set();
  const changes = [];

  for (const row of rows) {
    const prefix = `Dòng ${row.rowNumber}: `;
    const item = byId.get(row.id);
    if (!item) throw new Error(`${prefix}ID mục không khớp danh sách ảnh đã lưu hiện tại. Hãy xuất lại Excel từ trang này.`);
    if (seenIds.has(row.id)) throw new Error(`${prefix}ID mục bị trùng trong Excel.`);
    seenIds.add(row.id);

    const newBase = sanitizeImportedBaseName(row.newName);
    if (!newBase) throw new Error(`${prefix}tên file mới không hợp lệ hoặc bị bỏ trống.`);
    const targetFileName = `${newBase}.jpg`;
    if (targetFileName.toLowerCase() === item.outputName.toLowerCase()) continue;

    changes.push({ item, newBaseName: newBase, targetFileName, rowNumber: row.rowNumber });
  }

  if (!changes.length) return [];

  // Check collisions within each (storeFolderCode, productKey) folder.
  const changedById = new Map(changes.map((c) => [c.item.id, c]));
  const groups = new Map();
  for (const item of savedItems) {
    const gKey = `${storeFolderKeyOf(item.storeFolderCode)}::${item.productKey}`;
    const list = groups.get(gKey) ?? [];
    list.push(item);
    groups.set(gKey, list);
  }

  for (const groupItems of groups.values()) {
    const finalNames = new Map();
    for (const item of groupItems) {
      const change = changedById.get(item.id);
      const finalName = change ? change.targetFileName : item.outputName;
      const lower = finalName.toLowerCase();
      if (finalNames.has(lower)) {
        const prefix = change ? `Dòng ${change.rowNumber}: ` : '';
        throw new Error(`${prefix}tên file “${finalName}” bị trùng trong thư mục ${item.storeName}/${item.productName}. Hãy sửa để không trùng.`);
      }
      finalNames.set(lower, item);
    }
  }

  return changes;
}
