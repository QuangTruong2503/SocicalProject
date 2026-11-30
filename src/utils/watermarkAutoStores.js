/**
 * Pure domain utilities for team Store Profiles, smart Result indexing
 * (.zeplao-index.json), zero-collision multi-store naming, and progress matrices
 * in /tools/watermark/auto.
 */
import { IMAGE_NAME_LIMITS, slugifyFileName } from '../../supabase/functions/suggest-image-names/imageNaming.js';
import { DEFAULT_OPTIONS, mergeWatermarkOptions } from './watermarkOptions.js';
import { outputBaseName, productSlug } from './watermarkAutoNaming.js';
import { getOutputFolderName } from './watermarkAutoFolderNames.js';

export const RESULT_INDEX_FILE = '.zeplao-index.json';
export const RESULT_INDEX_VERSION = 1;

export const STORE_NAMING_MODES = Object.freeze([
  { id: 'reuse', label: 'Tái sử dụng AI + tiền tố/hậu tố riêng (tiết kiệm phí AI)' },
  { id: 'ai_fresh', label: 'Gọi AI đặt tên mới riêng (tối ưu SEO độc lập)' },
]);

export const STORE_COLOR_PALETTE = Object.freeze([
  '#2563EB',
  '#059669',
  '#D97706',
  '#DC2626',
  '#7C3AED',
  '#0891B2',
  '#DB2777',
  '#4F46E5',
]);

export const STORE_LIMITS = Object.freeze({
  maxNameLength: 60,
  maxFolderCodeLength: 40,
  maxAffixLength: 30,
  maxPromptLength: IMAGE_NAME_LIMITS.maxPromptLength,
});

const RESERVED_FOLDER_NAMES = new Set([
  'named', 'result',
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
]);

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/;
const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

/** Normalizes a store name into a clean, Windows-safe folder code (e.g. "Cửa hàng A" -> "CuaHangA"). */
export function suggestStoreFolderCode(name) {
  const words = String(name ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (!words.length) return '';
  const pascal = words
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('')
    .slice(0, STORE_LIMITS.maxFolderCodeLength);
  return RESERVED_FOLDER_NAMES.has(pascal.toLowerCase()) ? `${pascal}Store` : pascal;
}

/** Suggests a short lowercase slug suffix from a store name (e.g. "Cửa hàng A" -> "cua-hang-a"). */
export function suggestStoreAffix(name) {
  return slugifyFileName(name, STORE_LIMITS.maxAffixLength);
}

/** Normalizes prefix/suffix into a safe lowercase slug segment. */
export function normalizeStoreAffix(value) {
  return slugifyFileName(String(value ?? ''), STORE_LIMITS.maxAffixLength);
}

/** Validates a store draft before saving to Supabase. Returns { ok, errors, normalized }. */
export function validateStoreDraft(draft, existingStores = [], editingId = null) {
  const errors = {};
  const name = String(draft?.name ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const folderCode = String(draft?.folderCode ?? '').normalize('NFC').trim();
  const color = HEX_COLOR.test(String(draft?.color ?? '')) ? String(draft.color).toUpperCase() : '#2563EB';
  const outputSize = draft?.outputSize === 'original' ? 'original' : '800x600';
  const namingMode = draft?.namingMode === 'ai_fresh' ? 'ai_fresh' : 'reuse';
  const namePrefix = normalizeStoreAffix(draft?.namePrefix ?? '');
  const nameSuffix = normalizeStoreAffix(draft?.nameSuffix ?? '');
  const customPrompt = String(draft?.customPrompt ?? '');

  if (!name) errors.name = 'Tên cửa hàng không được để trống.';
  else if (name.length > STORE_LIMITS.maxNameLength) errors.name = `Tên cửa hàng tối đa ${STORE_LIMITS.maxNameLength} ký tự.`;

  if (!folderCode) errors.folderCode = 'Mã thư mục không được để trống.';
  else if (folderCode.length > STORE_LIMITS.maxFolderCodeLength) errors.folderCode = `Mã thư mục tối đa ${STORE_LIMITS.maxFolderCodeLength} ký tự.`;
  else if (!/^[A-Za-z0-9][A-Za-z0-9._ -]*[A-Za-z0-9]$|^[A-Za-z0-9]$/.test(folderCode)) {
    errors.folderCode = 'Mã thư mục chỉ dùng chữ không dấu, số, khoảng trắng, gạch ngang, gạch dưới hoặc dấu chấm (không bắt đầu/kết thúc bằng ký tự đặc biệt).';
  } else if (RESERVED_FOLDER_NAMES.has(folderCode.toLowerCase())) {
    errors.folderCode = `Mã thư mục “${folderCode}” là tên dành riêng của hệ thống.`;
  }

  if (customPrompt.length > STORE_LIMITS.maxPromptLength) {
    errors.customPrompt = `Prompt tối đa ${STORE_LIMITS.maxPromptLength} ký tự.`;
  }

  const others = existingStores.filter((store) => store.id !== editingId);
  if (!errors.name && others.some((store) => store.name.replace(/\s+/g, ' ').trim().toLowerCase() === name.toLowerCase())) {
    errors.name = `Đã có cửa hàng tên “${name}”.`;
  }
  if (!errors.folderCode && others.some((store) => store.folderCode.toLowerCase() === folderCode.toLowerCase())) {
    errors.folderCode = `Mã thư mục “${folderCode}” đã được cửa hàng khác sử dụng.`;
  }

  const watermarkOptions = extractStoreRenderOptions(draft?.watermarkOptions);

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    normalized: {
      name,
      folderCode,
      color,
      outputSize,
      namingMode,
      namePrefix,
      nameSuffix,
      customPrompt,
      watermarkOptions,
      isActive: draft?.isActive !== false,
      sortOrder: Number.isFinite(Number(draft?.sortOrder)) ? Math.max(0, Math.min(100000, Math.trunc(Number(draft.sortOrder)))) : 0,
    },
  };
}

/** Keeps only watermark rendering options relevant to a store profile. */
export function extractStoreRenderOptions(rawOptions) {
  const merged = mergeWatermarkOptions(rawOptions ?? DEFAULT_OPTIONS);
  return {
    size: merged.size,
    opacity: merged.opacity,
    margin: merged.margin,
    tiled: merged.tiled,
    logoPosition: merged.logoPosition,
  };
}

/** Maps a Supabase watermark_stores row to the frontend store shape. */
export function normalizeStoreRow(row, resolveLogoUrl = null) {
  const logoPath = row?.logo_path ?? row?.logoPath ?? null;
  return {
    id: row.id,
    name: String(row.name ?? '').trim(),
    folderCode: String(row.folder_code ?? row.folderCode ?? '').trim(),
    color: HEX_COLOR.test(String(row.color ?? '')) ? String(row.color).toUpperCase() : '#2563EB',
    logoPath,
    logoName: row.logo_name ?? row.logoName ?? null,
    logoUrl: row.logoUrl ?? (logoPath && resolveLogoUrl ? resolveLogoUrl(logoPath) : null),
    watermarkOptions: extractStoreRenderOptions(row.watermark_options ?? row.watermarkOptions),
    outputSize: (row.output_size ?? row.outputSize) === 'original' ? 'original' : '800x600',
    namingMode: (row.naming_mode ?? row.namingMode) === 'ai_fresh' ? 'ai_fresh' : 'reuse',
    namePrefix: normalizeStoreAffix(row.name_prefix ?? row.namePrefix ?? ''),
    nameSuffix: normalizeStoreAffix(row.name_suffix ?? row.nameSuffix ?? ''),
    customPrompt: String(row.custom_prompt ?? row.customPrompt ?? ''),
    sortOrder: Number(row.sort_order ?? row.sortOrder ?? 0) || 0,
    isActive: (row.is_active ?? row.isActive) !== false,
    createdAt: row.created_at ?? row.createdAt ?? null,
    updatedAt: row.updated_at ?? row.updatedAt ?? null,
  };
}

/** Stable fingerprint of a source image inside a product folder. */
export function sourceFingerprint(image) {
  const name = String(image?.sourceName ?? image?.name ?? '').toLowerCase();
  const size = Number(image?.size ?? 0);
  const lastModified = Number(image?.lastModified ?? 0);
  return `${name}|${size}|${lastModified}`;
}

export function productKeyOf(productOrName) {
  const name = typeof productOrName === 'string' ? productOrName : getOutputFolderName(productOrName);
  return String(name ?? '').normalize('NFC').trim().toLowerCase();
}

export function storeFolderKeyOf(storeOrCode) {
  const code = typeof storeOrCode === 'string' ? storeOrCode : storeOrCode?.folderCode;
  return String(code ?? '').normalize('NFC').trim().toLowerCase();
}

export function aiCacheKeyOf(productOrName, fingerprint) {
  return `${productKeyOf(productOrName)}::${fingerprint}`;
}

/**
 * Composes a store-specific output base name (no extension) from an AI suggestion.
 * Applies the store's optional prefix and suffix while respecting max filename length
 * and Windows reserved names so Store A, C, D never produce colliding filenames.
 */
export function composeStoreFileBaseName({ suggestedName, productName, position, store }) {
  const coreBase = outputBaseName(suggestedName, productName, position);
  if (!store) return coreBase;

  const prefix = normalizeStoreAffix(store.namePrefix);
  const suffix = normalizeStoreAffix(store.nameSuffix);
  if (!prefix && !suffix) return coreBase;

  const maxTotal = IMAGE_NAME_LIMITS.maxSuggestedNameLength;
  const affixReserve = (prefix ? prefix.length + 1 : 0) + (suffix ? suffix.length + 1 : 0);
  const maxCore = Math.max(16, maxTotal - affixReserve);

  // Trim core cleanly on hyphen boundary if needed to keep prefix/suffix intact.
  let trimmedCore = coreBase;
  if (trimmedCore.length > maxCore) {
    trimmedCore = slugifyFileName(trimmedCore, maxCore) || productSlug(productName).slice(0, maxCore);
  }

  // Avoid duplicating prefix/suffix if already present at the edge.
  const parts = [];
  if (prefix && trimmedCore !== prefix && !trimmedCore.startsWith(`${prefix}-`)) parts.push(prefix);
  parts.push(trimmedCore);
  if (suffix && trimmedCore !== suffix && !trimmedCore.endsWith(`-${suffix}`)) parts.push(suffix);

  let combined = slugifyFileName(parts.join('-'), maxTotal) || coreBase;
  if (WINDOWS_RESERVED.test(combined)) combined = `${combined}-anh`;
  return combined;
}

/** Preview example filename for a store's naming settings. */
export function previewStoreFileName(store, sampleProduct = 'Máy khoan Bosch GSB 13 RE', sampleDescriptor = 'goc-nhin-mat-truoc') {
  const suggested = `${productSlug(sampleProduct)}-${sampleDescriptor}`;
  return `${composeStoreFileBaseName({ suggestedName: suggested, productName: sampleProduct, position: 1, store })}.jpg`;
}

/**
 * Checks whether two or more targeted stores would generate identical filenames
 * when reusing AI descriptions (same prefix and same suffix).
 * @param {Array<object>} stores
 * @returns {Array<{ storeNames: string[], signature: string, message: string }>}
 */
export function detectStoreNamingCollisions(stores = []) {
  const groups = new Map();
  for (const store of stores) {
    if (!store || store.namingMode === 'ai_fresh') continue;
    const prefix = normalizeStoreAffix(store.namePrefix);
    const suffix = normalizeStoreAffix(store.nameSuffix);
    const signature = `${prefix}::${suffix}`;
    const list = groups.get(signature) ?? [];
    list.push(store);
    groups.set(signature, list);
  }

  const collisions = [];
  for (const [signature, list] of groups) {
    if (list.length < 2) continue;
    const storeNames = list.map((store) => store.name);
    const [prefix, suffix] = signature.split('::');
    const detail = !prefix && !suffix
      ? 'đều chưa đặt tiền tố/hậu tố riêng'
      : `có cùng quy tắc tên (${[prefix && `tiền tố "${prefix}"`, suffix && `hậu tố "${suffix}"`].filter(Boolean).join(', ')})`;
    collisions.push({
      storeNames,
      signature,
      message: `${storeNames.join(', ')} ${detail} — ảnh vẫn lưu tách thư mục theo cửa hàng, nhưng tên file bên trong sẽ giống nhau. Hãy thêm tiền tố/hậu tố riêng hoặc bật chế độ AI riêng nếu cần tên file khác nhau cho SEO.`,
    });
  }
  return collisions;
}

/**
 * Enhances a store's AI prompt with an anti-duplication hint listing filenames/descriptors
 * already generated for other stores on the same product, keeping within maxPromptLength.
 */
export function buildStoreSeoPrompt(basePrompt, store, usedNames = []) {
  const chosen = (store?.customPrompt && store.customPrompt.trim()) ? store.customPrompt : basePrompt;
  const uniqueUsed = [...new Set(usedNames.map((item) => String(item ?? '').trim()).filter(Boolean))].slice(0, 18);
  if (!uniqueUsed.length) return chosen;

  const storeTag = store?.name ? ` cho cửa hàng "${store.name}"` : '';
  const addition = `\n\nLƯU Ý TRÁNH TRÙNG LẶP ĐA CỬA HÀNG: Bộ ảnh này đang đặt tên${storeTag}. Các mô tả/tên sau đã dùng ở cửa hàng khác, hãy ưu tiên diễn đạt bằng góc nhìn, chi tiết hoặc từ đồng nghĩa tự nhiên khác nếu ảnh cho phép (nhưng vẫn giữ đúng sự thật của ảnh): ${uniqueUsed.join(', ')}.`;
  if (chosen.length + addition.length <= IMAGE_NAME_LIMITS.maxPromptLength) {
    return `${chosen}${addition}`;
  }
  const available = IMAGE_NAME_LIMITS.maxPromptLength - chosen.length;
  if (available < 80) return chosen;
  return `${chosen}${addition.slice(0, available - 3)}...`;
}

// ─── Smart Result Index (.zeplao-index.json) ─────────────────────────────────

export function createEmptyResultIndex() {
  return {
    version: RESULT_INDEX_VERSION,
    updatedAt: null,
    aiCache: {},
    records: {},
  };
}

export function parseResultIndex(raw) {
  if (!raw) return createEmptyResultIndex();
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== 'object') return createEmptyResultIndex();
    return {
      version: RESULT_INDEX_VERSION,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
      aiCache: parsed.aiCache && typeof parsed.aiCache === 'object' ? { ...parsed.aiCache } : {},
      records: parsed.records && typeof parsed.records === 'object' ? structuredCloneSafe(parsed.records) : {},
    };
  } catch {
    return createEmptyResultIndex();
  }
}

function structuredCloneSafe(value) {
  return JSON.parse(JSON.stringify(value));
}

export function serializeResultIndex(indexData) {
  const clean = {
    version: RESULT_INDEX_VERSION,
    updatedAt: indexData?.updatedAt ?? new Date().toISOString(),
    aiCache: indexData?.aiCache ?? {},
    records: indexData?.records ?? {},
  };
  return JSON.stringify(clean, null, 2);
}

export function getCachedAiSuggestion(indexData, productName, fingerprint) {
  if (!indexData?.aiCache) return null;
  const entry = indexData.aiCache[aiCacheKeyOf(productName, fingerprint)];
  if (!entry || typeof entry.suggestedName !== 'string' || !entry.suggestedName) return null;
  return {
    name: entry.suggestedName,
    needsReview: Boolean(entry.needsReview),
    updatedAt: entry.updatedAt ?? null,
  };
}

export function putCachedAiSuggestion(indexData, { productName, fingerprint, sourceName, suggestedName, needsReview = false, now = new Date().toISOString() }) {
  if (!indexData || !suggestedName) return;
  indexData.aiCache ??= {};
  indexData.aiCache[aiCacheKeyOf(productName, fingerprint)] = {
    productName,
    sourceName,
    suggestedName,
    needsReview: Boolean(needsReview),
    updatedAt: now,
  };
  indexData.updatedAt = now;
}

/** Returns output base names already used by OTHER stores for this product & source fingerprint. */
export function getUsedNamesForSource(indexData, productFolderName, fingerprint, excludeStoreFolderCode = null) {
  if (!indexData?.records) return [];
  const pKey = productKeyOf(productFolderName);
  const excluded = excludeStoreFolderCode ? storeFolderKeyOf(excludeStoreFolderCode) : null;
  const used = [];
  for (const [storeKey, storeRecord] of Object.entries(indexData.records)) {
    if (excluded && storeKey === excluded) continue;
    const productRecord = storeRecord?.products?.[pKey];
    const fileRecord = productRecord?.files?.[fingerprint];
    if (fileRecord?.outputName) {
      used.push(fileRecord.outputName.replace(/\.jpg$/i, ''));
    }
  }
  return used;
}

/** Records a newly saved image into the index (mutates indexData in place). */
export function recordSavedStoreImage(indexData, {
  store,
  productFolderName,
  productName,
  fingerprint,
  sourceName,
  outputName,
  savedAt = new Date().toISOString(),
  needsReview = false,
  reusedAi = false,
  runId = null,
}) {
  if (!indexData || !store) return;
  indexData.records ??= {};
  const sKey = storeFolderKeyOf(store.folderCode);
  const pKey = productKeyOf(productFolderName);

  const storeRecord = indexData.records[sKey] ?? {
    storeId: store.id,
    storeName: store.name,
    folderCode: store.folderCode,
    products: {},
  };
  storeRecord.storeId = store.id;
  storeRecord.storeName = store.name;
  storeRecord.folderCode = store.folderCode;
  storeRecord.products ??= {};

  const productRecord = storeRecord.products[pKey] ?? {
    productName: productName || productFolderName,
    folderName: productFolderName,
    verifiedAt: null,
    lastSavedAt: null,
    files: {},
  };
  productRecord.productName = productName || productFolderName;
  productRecord.folderName = productFolderName;
  productRecord.lastSavedAt = savedAt;
  // New output invalidates previous verification so newly saved images appear in "Mới lưu (chưa duyệt)".
  productRecord.verifiedAt = null;
  productRecord.files ??= {};
  productRecord.files[fingerprint] = {
    sourceName,
    outputName,
    savedAt,
    needsReview: Boolean(needsReview),
    reusedAi: Boolean(reusedAi),
    runId,
  };

  storeRecord.products[pKey] = productRecord;
  indexData.records[sKey] = storeRecord;
  indexData.updatedAt = savedAt;
}

/** Updates an indexed output filename after inline rename in the Inspector. */
export function renameIndexedSavedImage(indexData, { storeFolderCode, productFolderName, fingerprint, oldOutputName, newOutputName, now = new Date().toISOString() }) {
  if (!indexData?.records) return false;
  const sKey = storeFolderKeyOf(storeFolderCode);
  const pKey = productKeyOf(productFolderName);
  const productRecord = indexData.records[sKey]?.products?.[pKey];
  if (!productRecord?.files) return false;

  if (fingerprint && productRecord.files[fingerprint]) {
    productRecord.files[fingerprint] = {
      ...productRecord.files[fingerprint],
      outputName: newOutputName,
      needsReview: false,
      renamedAt: now,
    };
    indexData.updatedAt = now;
    return true;
  }

  for (const [key, fileEntry] of Object.entries(productRecord.files)) {
    if (fileEntry?.outputName?.toLowerCase() === String(oldOutputName ?? '').toLowerCase()) {
      productRecord.files[key] = { ...fileEntry, outputName: newOutputName, needsReview: false, renamedAt: now };
      indexData.updatedAt = now;
      return true;
    }
  }
  return false;
}

/** Marks or unmarks a product×store pair as verified ("Đã duyệt"). */
export function setProductStoreVerified(indexData, { store, storeFolderCode, productFolderName, productName, verified, now = new Date().toISOString() }) {
  if (!indexData) return;
  indexData.records ??= {};
  const code = store?.folderCode ?? storeFolderCode;
  const sKey = storeFolderKeyOf(code);
  const pKey = productKeyOf(productFolderName);
  const storeRecord = indexData.records[sKey] ?? {
    storeId: store?.id ?? null,
    storeName: store?.name ?? code,
    folderCode: code,
    products: {},
  };
  storeRecord.products ??= {};
  const productRecord = storeRecord.products[pKey] ?? {
    productName: productName || productFolderName,
    folderName: productFolderName,
    verifiedAt: null,
    lastSavedAt: null,
    files: {},
  };
  productRecord.verifiedAt = verified ? now : null;
  storeRecord.products[pKey] = productRecord;
  indexData.records[sKey] = storeRecord;
  indexData.updatedAt = now;
}

/**
 * Computes per-store completion status for one product by combining actual disk scan
 * (`storeScanMap`) with `.zeplao-index.json` metadata.
 *
 * @param {object} product
 * @param {Array<object>} stores
 * @param {Map<string, Map<string, { folderName: string, imageCount: number, fileNames: Set<string> }>>} storeScanMap
 * @param {object} indexData
 * @returns {Record<string, {
 *   state: 'empty' | 'new' | 'partial' | 'processed',
 *   savedCount: number,
 *   totalCount: number,
 *   missingFingerprints: string[],
 *   savedByFingerprint: Record<string, object>,
 *   verifiedAt: string | null,
 *   lastSavedAt: string | null,
 *   unverified: boolean,
 *   reviewCount: number,
 * }>}
 */
export function computeProductStoreMatrix(product, stores, storeScanMap, indexData) {
  const matrix = {};
  const pKey = productKeyOf(product);
  const productImages = product.images ?? [];
  const totalCount = productImages.length;

  for (const store of stores) {
    const sKey = storeFolderKeyOf(store.folderCode);
    const diskMap = storeScanMap?.get(store.id);
    const diskEntry = diskMap?.get(pKey);
    const diskFileNames = diskEntry?.fileNames ?? new Set();
    const diskCount = diskEntry?.imageCount ?? 0;

    const indexProduct = indexData?.records?.[sKey]?.products?.[pKey] ?? null;
    const indexFiles = indexProduct?.files ?? {};

    const savedByFingerprint = {};
    const missingFingerprints = [];
    let matchedIndexedCount = 0;
    let reviewCount = 0;

    for (const img of productImages) {
      const fp = sourceFingerprint(img);
      const indexed = indexFiles[fp];
      const stillOnDisk = indexed?.outputName && diskFileNames.has(indexed.outputName.toLowerCase());
      if (stillOnDisk) {
        savedByFingerprint[fp] = indexed;
        matchedIndexedCount += 1;
        if (indexed.needsReview) reviewCount += 1;
      } else {
        missingFingerprints.push(fp);
      }
    }

    // If disk has files that predate the index (or index wasn't present), fall back to disk count
    // while still tracking exact missing fingerprints when index matches partially.
    const savedCount = Object.keys(indexFiles).length > 0
      ? Math.max(matchedIndexedCount, Math.min(diskCount, totalCount) && matchedIndexedCount === 0 ? diskCount : matchedIndexedCount)
      : diskCount;

    let state = 'new';
    if (totalCount === 0) state = 'empty';
    else if (savedCount === 0) state = 'new';
    else if (savedCount >= totalCount && (Object.keys(indexFiles).length === 0 || missingFingerprints.length === 0)) state = 'processed';
    else state = 'partial';

    const verifiedAt = indexProduct?.verifiedAt ?? null;
    const lastSavedAt = indexProduct?.lastSavedAt ?? null;
    const unverified = savedCount > 0 && !verifiedAt;

    matrix[store.id] = {
      state,
      savedCount,
      totalCount,
      missingFingerprints: state === 'processed' ? [] : missingFingerprints,
      savedByFingerprint,
      verifiedAt,
      lastSavedAt,
      unverified,
      reviewCount,
      diskFileNames: [...diskFileNames],
    };
  }

  return matrix;
}

/**
 * Collects flat saved items for the "Kiểm tra sản phẩm mới lưu" inspector
 * across loaded products and stores (merging disk files + index metadata + current session run).
 */
export function collectSavedInspectorItems({ products, stores, storeScanMap, indexData, sessionRunId = null }) {
  const items = [];
  const storeById = new Map(stores.map((store) => [store.id, store]));
  const storeByKey = new Map(stores.map((store) => [storeFolderKeyOf(store.folderCode), store]));

  // Walk known products first so we preserve display order and product folder info.
  const seenKeys = new Set();

  for (const product of products) {
    const folderName = getOutputFolderName(product);
    const pKey = productKeyOf(folderName);
    const imageByFp = new Map((product.images ?? []).map((img) => [sourceFingerprint(img), img]));

    for (const store of stores) {
      const sKey = storeFolderKeyOf(store.folderCode);
      const diskEntry = storeScanMap?.get(store.id)?.get(pKey);
      const diskFiles = diskEntry?.fileNames ?? new Set();
      if (!diskFiles.size) continue;

      const indexProduct = indexData?.records?.[sKey]?.products?.[pKey] ?? null;
      const indexedByFile = new Map();
      for (const [fp, meta] of Object.entries(indexProduct?.files ?? {})) {
        if (meta?.outputName) indexedByFile.set(meta.outputName.toLowerCase(), { fp, ...meta });
      }

      const sortedFiles = [...diskFiles].sort();
      for (const lowerName of sortedFiles) {
        const meta = indexedByFile.get(lowerName);
        const actualName = meta?.outputName ?? diskEntry?.actualNames?.get(lowerName) ?? lowerName;
        const itemKey = `${sKey}::${pKey}::${lowerName}`;
        if (seenKeys.has(itemKey)) continue;
        seenKeys.add(itemKey);

        const sourceImg = meta?.fp ? imageByFp.get(meta.fp) : null;
        items.push({
          id: itemKey,
          storeId: store.id,
          storeName: store.name,
          storeFolderCode: store.folderCode,
          storeColor: store.color,
          productId: product.id,
          productKey: pKey,
          productName: product.name,
          productFolderName: diskEntry?.folderName ?? folderName,
          sourceFingerprint: meta?.fp ?? null,
          sourceName: meta?.sourceName ?? sourceImg?.sourceName ?? '',
          outputName: actualName,
          savedAt: meta?.savedAt ?? indexProduct?.lastSavedAt ?? null,
          verifiedAt: indexProduct?.verifiedAt ?? null,
          needsReview: Boolean(meta?.needsReview),
          reusedAi: Boolean(meta?.reusedAi),
          isCurrentRun: Boolean(sessionRunId && meta?.runId === sessionRunId),
        });
      }
    }
  }

  // Also include any store products found in disk scan that aren't currently in the source list
  // (e.g., if user only inspected Result or removed a source folder).
  if (storeScanMap) {
    for (const [storeId, productMap] of storeScanMap) {
      const store = storeById.get(storeId);
      if (!store) continue;
      const sKey = storeFolderKeyOf(store.folderCode);
      for (const [pKey, diskEntry] of productMap) {
        const indexProduct = indexData?.records?.[sKey]?.products?.[pKey] ?? null;
        const indexedByFile = new Map();
        for (const [fp, meta] of Object.entries(indexProduct?.files ?? {})) {
          if (meta?.outputName) indexedByFile.set(meta.outputName.toLowerCase(), { fp, ...meta });
        }
        for (const lowerName of [...diskEntry.fileNames].sort()) {
          const itemKey = `${sKey}::${pKey}::${lowerName}`;
          if (seenKeys.has(itemKey)) continue;
          seenKeys.add(itemKey);
          const meta = indexedByFile.get(lowerName);
          const actualName = meta?.outputName ?? diskEntry?.actualNames?.get(lowerName) ?? lowerName;
          items.push({
            id: itemKey,
            storeId: store.id,
            storeName: store.name,
            storeFolderCode: store.folderCode,
            storeColor: store.color,
            productId: null,
            productKey: pKey,
            productName: indexProduct?.productName ?? diskEntry.folderName,
            productFolderName: diskEntry.folderName,
            sourceFingerprint: meta?.fp ?? null,
            sourceName: meta?.sourceName ?? '',
            outputName: actualName,
            savedAt: meta?.savedAt ?? indexProduct?.lastSavedAt ?? null,
            verifiedAt: indexProduct?.verifiedAt ?? null,
            needsReview: Boolean(meta?.needsReview),
            reusedAi: Boolean(meta?.reusedAi),
            isCurrentRun: Boolean(sessionRunId && meta?.runId === sessionRunId),
          });
        }
      }
    }
  }

  // Sort newest saved first, then product, then store, then filename.
  items.sort((a, b) => {
    const timeA = a.savedAt ? Date.parse(a.savedAt) : 0;
    const timeB = b.savedAt ? Date.parse(b.savedAt) : 0;
    if (timeB !== timeA) return timeB - timeA;
    return a.productName.localeCompare(b.productName, 'vi')
      || a.storeName.localeCompare(b.storeName, 'vi')
      || a.outputName.localeCompare(b.outputName, 'vi');
  });

  // Unused lookup kept for future store resolution if needed.
  void storeByKey;
  return items;
}

export const MULTI_STORE_CSV_HEADER = [
  'Cửa hàng',
  'Sản phẩm',
  'Ảnh nguồn',
  'Ảnh kết quả',
  'Đường dẫn',
  'Nguồn tên',
  'Cần kiểm tra',
  'Trạng thái duyệt',
  'Thời gian lưu',
];

export function multiStoreItemsToCsvRows(items, rootNameByStoreId = new Map(), defaultRootName = '') {
  return items.map((item) => {
    const rootName = rootNameByStoreId.get(item.storeId) || defaultRootName || '<Result>';
    const path = `${rootName}/Result/${item.storeFolderCode}/${item.productFolderName}/${item.outputName}`;
    return [
      item.storeName,
      item.productName,
      item.sourceName || '',
      item.outputName,
      path,
      item.reusedAi ? 'Tái sử dụng AI' : 'AI mới',
      item.needsReview ? 'Có' : '',
      item.verifiedAt ? 'Đã duyệt' : 'Mới lưu (chưa duyệt)',
      item.savedAt || '',
    ];
  });
}

export function multiStoreItemsToText(items, rootNameByStoreId = new Map(), defaultRootName = '') {
  const lines = [`Báo cáo ảnh đa cửa hàng (${items.length} ảnh)`, ''];
  for (const item of items) {
    const rootName = rootNameByStoreId.get(item.storeId) || defaultRootName || '<Result>';
    const path = `${rootName}/Result/${item.storeFolderCode}/${item.productFolderName}/${item.outputName}`;
    const flags = [
      item.reusedAi ? 'tái sử dụng AI' : null,
      item.needsReview ? 'cần kiểm tra' : null,
      item.verifiedAt ? 'đã duyệt' : 'chưa duyệt',
    ].filter(Boolean).join(', ');
    lines.push(`[${item.storeName}] ${item.productName}/${item.sourceName || '?'} → ${path} (${flags})`);
  }
  return lines.join('\n');
}
