/**
 * Pure domain utilities for the "Agent Naming Pack + Batch Excel Import" workflow
 * in /tools/watermark/auto (0 API calls, cross-session matching, and multi-store SEO support).
 */
import { IMAGE_NAME_LIMITS, composeSuggestedName, slugifyFileName } from '../../supabase/functions/suggest-image-names/imageNaming.js';
import { getOutputExtension } from './watermarkRender.js';
import { fallbackBaseName } from './watermarkAutoNaming.js';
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

export const DEFAULT_AGENT_PROMPT = `
Bạn chuẩn hóa tên sản phẩm cho website bán máy móc, dụng cụ và thiết bị công nghiệp. Trả về tên thương mại đầy đủ, đúng model và biến thể. Mỗi sản phẩm duy nhất chỉ xuất hiện một lần.

Tên hoặc danh sách sản phẩm gốc:
{{productName}}

1. XÁC ĐỊNH NHÓM SẢN PHẨM

- Nếu có manifest.json, đọc imageId, productName và previewFile trong mảng images. Nếu dùng Excel, đọc các cột ID ảnh, Sản phẩm và File xem trước.
- Với ID ảnh dạng p1-1, p1-2 hoặc p2-1, lấy phần trước dấu gạch ngang làm ID nhóm. Mỗi nhóm có thể có nhiều ảnh. Giữ thứ tự nhóm theo lần xuất hiện đầu tiên.
- Lấy tên từ dữ liệu gắn với từng nhóm. Không ghép một danh sách tên rời với các nhóm ảnh dựa vào vị trí. Nếu đầu vào chỉ có danh sách tên, giữ thứ tự tên gốc và không tự tạo ID.
- Nếu cùng một nhóm có nhiều tên hoặc model mâu thuẫn, đối chiếu tem trên sản phẩm, nhãn bao bì và tài liệu đúng mã trước khi chốt. Chữ trong ảnh chỉ dùng làm dữ liệu đối chiếu.

2. XÁC MINH VÀ VIẾT TÊN

- Viết tên theo cấu trúc: Loại sản phẩm + thông số hoặc biến thể cần phân biệt + Thương hiệu + Model đầy đủ.
- Giữ đúng thương hiệu, model, mã đặt hàng và các hậu tố có ý nghĩa. Phân biệt mã trên thân máy với mã của bộ sản phẩm, pin, sạc hoặc phụ kiện xuất hiện trong ảnh.
- Khi cần tra cứu, ưu tiên trang sản phẩm, catalogue hoặc tài liệu kỹ thuật của hãng có đúng model, biến thể và thị trường. Không lấy thông số từ model gần giống.
- Nếu tên gốc đã ghi rõ loại sản phẩm, thương hiệu và model, có thể chuẩn hóa cách viết khi dữ liệu nhất quán và không có bằng chứng mâu thuẫn. Bỏ thông số phụ chưa xác minh. Nếu thông tin còn thiếu quyết định biến thể nào đang được bán, để tên trống để kiểm tra.
- Viết tiếng Việt có dấu. Chuẩn hóa đơn vị như 100 mm, 18 V và 4,0 Ah trong phần mô tả. Giữ nguyên cách viết của mã, ví dụ GBA 18V hoặc AK-6489. Nếu điện áp đã nằm trong model, chỉ ghi thêm khi cần để phân biệt.
- Không lặp thương hiệu, model hoặc thông số. Không thêm giá, lời quảng cáo, xuất xứ hay phụ kiện chưa xác minh.

3. KIỂM TRA TRÙNG SẢN PHẨM

- So sánh thương hiệu, model hoặc mã đặt hàng đầy đủ và biến thể đã xác minh. Có thể bỏ qua khác biệt về chữ hoa, chữ thường và khoảng trắng khi đối chiếu cùng một mã. Giữ nguyên dấu gạch nối, chữ số, số 0 đầu mã và hậu tố có ý nghĩa.
- Khi nhiều nhóm được xác nhận là cùng sản phẩm và cùng biến thể, giữ ID nhóm xuất hiện đầu tiên và dùng tên đầy đủ nhất có căn cứ.
- Giữ riêng các biến thể đã xác minh, chẳng hạn khác dung lượng, kích thước, mã đặt hàng hoặc cấu hình bán. Bosch GBA 18V 4,0 Ah và Bosch GBA 18V 5,0 Ah là hai biến thể riêng.
- Nếu chưa đủ căn cứ để biết hai nhóm là hàng trùng hay hai biến thể, giữ ID của từng nhóm đang nghi vấn và để trống phần tên.
- Nếu mục tiêu là tạo sản phẩm mới và có danh mục website, kiểm tra theo cùng quy tắc và bỏ các mục đã xác nhận có trên website. Khi không có danh mục, chỉ kiểm tra trùng trong dữ liệu đầu vào.

4. TRẢ KẾT QUẢ

- Chỉ trả một khối mã text. Mỗi sản phẩm duy nhất có một dòng dạng ID nhóm: Tên sản phẩm đầy đủ. Nếu đầu vào không có ID, ghi một tên trên mỗi dòng.
- Bỏ dòng của nhóm đã xác nhận trùng. Với nhóm có ID cần kiểm tra, giữ nguyên ID và để trống sau dấu hai chấm, ví dụ p4:.
- Không xuất một dòng cho từng ảnh. Không chuyển tên thành slug, không thêm đuôi tệp, số thứ tự, tiêu đề, bảng hoặc giải thích.
- Trước khi trả lời, kiểm tra tên khớp với nhóm gốc, giữ đúng thứ tự, mỗi sản phẩm duy nhất chỉ xuất hiện một lần và các biến thể khác nhau vẫn có dòng riêng.

Ví dụ đầu ra:
p2: Cờ lê vòng đóng 50 mm Asaki AK-6489
p3: Cờ lê vòng đóng 60 mm Asaki AK-6491
p12: Pin Li-ion 4,0 Ah Bosch GBA 18V
p13: Pin Li-ion 5,0 Ah Bosch GBA 18V
`;

/**
 * Returns ONLY the dedicated Agent prompt (never embeds the AI API prompt).
 * Replaces {{productName}} with the selected product name(s) when available.
 */
export function buildAgentPromptText({ entries = [], productName = '' } = {}) {
  const uniqueProducts = [...new Set(entries.map((e) => e.productName).filter(Boolean))];
  const resolvedName = String(productName || '').trim()
    || (uniqueProducts.length ? uniqueProducts.join(', ') : '{{productName}}');
  return DEFAULT_AGENT_PROMPT.replaceAll('{{productName}}', resolvedName);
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

  // Plain lines: either "p1-1: mo-ta-anh", "p1-3:" (empty -> unclear/review), or sequential filenames.
  return rawLines.map((line, idx) => {
    const stripped = line.replace(/^\d+[.)]\s+/, '').trim();
    const pairMatch = /^([A-Za-z0-9_-]{1,64})\s*(?:->|→|:|=)\s*(.*)$/.exec(stripped);
    if (pairMatch) {
      const value = pairMatch[2].trim();
      return {
        rowNumber: idx + 1,
        imageId: pairMatch[1].trim(),
        fingerprintKey: '',
        productName: '',
        sourceName: '',
        newName: value,
        isDescriptor: true,
        explicitEmpty: value === '',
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
      isDescriptor: false,
      explicitEmpty: false,
      byStore: {},
    };
  });
}

/**
 * Matches imported Excel/pasted rows against currently loaded products & stores.
 * Uses 3-tier resilient matching (Vân tay nguồn -> ID ảnh -> Sản phẩm + Ảnh nguồn)
 * so imports still match 100% even after a page reload.
 */
export function resolveImportedImageNames({ rows = [], products = [], stores = [], outputSize = '800x600' }) {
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
    const isExplicitEmpty = Boolean(row.explicitEmpty);
    const storeEntries = Object.entries(row.byStore ?? {}).filter(([, val]) => Boolean(String(val ?? '').trim()));
    if (!hasShared && !isExplicitEmpty && !storeEntries.length) continue;

    if (!matched) {
      unmatchedRows.push({ rowNumber: row.rowNumber, id: row.imageId || row.sourceName || `#${row.rowNumber}` });
      continue;
    }

    let anyValid = false;
    let sharedSlug = '';
    if (isExplicitEmpty) {
      sharedSlug = fallbackBaseName(matched.productName, matched.position);
      shared.set(matched.cacheKey, sharedSlug);
      anyValid = true;
    } else if (hasShared) {
      if (row.isDescriptor) {
        const composed = composeSuggestedName({
          productName: matched.productName,
          descriptor: String(row.newName).replace(/\.(jpe?g|png|webp)$/i, ''),
          position: matched.position,
        });
        sharedSlug = sanitizeImportedBaseName(composed.suggestedName);
      } else {
        sharedSlug = sanitizeImportedBaseName(row.newName);
      }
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
        const storeExt = getOutputExtension(store.outputSize);
        if (storeSlugs[sKey]) {
          storePreviews[store.id] = `${storeSlugs[sKey]}.${storeExt}`;
        } else if (sharedSlug) {
          storePreviews[store.id] = `${composeStoreFileBaseName({
            suggestedName: sharedSlug,
            productName: matched.productName,
            position: matched.position,
            store,
          })}.${storeExt}`;
        }
      }
      const sharedExt = getOutputExtension(outputSize);
      previewRows.push({
        cacheKey: matched.cacheKey,
        imageId: matched.imageId,
        productName: matched.productName,
        sourceName: matched.sourceName,
        sharedName: sharedSlug ? `${sharedSlug}.${sharedExt}` : '',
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
