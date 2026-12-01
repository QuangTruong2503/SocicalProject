import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { IMAGE_NAME_LIMITS, chunkArray, createAiImageDataUrl, parseSuggestionResponse } from '../utils/aiImageNaming.js';
import {
  AI_NAMING_ERRORS,
  FATAL_IMAGE_NAME_ERRORS,
  newOperationId,
  requestImageNameSuggestions,
} from '../services/imageNameService.js';
import {
  classifyFileError,
  createResultCollection,
  getDroppedDirectories,
  getFolderAccessSupport,
  getWritePermission,
  inspectResultFolder,
  inspectStoreResultFolders,
  isResultFolderName,
  isSameFolder,
  listParentEntries,
  pickDirectory,
  readOutputImageFile,
  readSourceFile,
  renameChildDirectory,
  renameOutputImageFile,
  requestWritePermission,
  scanParentFolder,
  scanProductFolder,
  writeResultIndex,
} from '../utils/productFolderAccess.js';
import { KEEP_ORIGINAL_SIZE, MAX_OUTPUT_DIMENSION } from '../utils/watermarkRender.js';
import { fallbackBaseName, normalizeProductName, outputBaseName, validateProductName } from '../utils/watermarkAutoNaming.js';
import { getOutputFolderName, prepareFolderNameChanges, validateFolderRenameConflicts } from '../utils/watermarkAutoFolderNames.js';
import {
  aiCacheKeyOf,
  buildStoreSeoPrompt,
  collectSavedInspectorItems,
  composeStoreFileBaseName,
  computeProductStoreMatrix,
  createEmptyResultIndex,
  getCachedAiSuggestion,
  getUsedNamesForSource,
  putCachedAiSuggestion,
  recordSavedStoreImage,
  renameIndexedSavedImage,
  setProductStoreVerified,
  sourceFingerprint,
  storeFolderKeyOf,
} from '../utils/watermarkAutoStores.js';
import { supabase } from '../lib/supabase.js';

/**
 * Queue of /watermark/auto: up to two product folders in parallel, images of one
 * product in batches of the endpoint's limit (never two products in one
 * request), one AI request per product in flight. Per batch: read → logo → AI name (from
 * the original, without logo) → size → save into "Result/<product>" → release.
 * Only metadata stays in memory between batches.
 *
 * Image status: queued → reading → rendering → naming → resizing → writing → saved,
 * or error / cancelled (stopped before finishing; resumable like queued).
 */

/** AI answers after which no new batch is sent until the user resumes. */
export const PAUSING_AI_CODES = new Set([
  ...FATAL_IMAGE_NAME_ERRORS,
  'timeout', 'too_many_concurrent', 'upstream_rate_limited', 'upstream_timeout', 'upstream_unreachable',
  'REQUEST_IN_PROGRESS', 'server_error', 'internal_error',
]);
const ACCESS_REJECTIONS = new Set([AI_NAMING_ERRORS.authRequired, AI_NAMING_ERRORS.accessDenied, AI_NAMING_ERRORS.modelDenied]);
/** Batches failing in a row (other errors) before the run pauses instead of failing every image. */
export const MAX_FAILED_BATCHES_IN_A_ROW = 3;
export const MAX_PARALLEL_PRODUCTS = 2;
const RESULT_BLOCKING_CODES = new Set(['permission', 'not_found', 'result_is_file', 'named_is_file']);
const PENDING = new Set(['queued', 'cancelled']);
const ACTIVE = new Set(['reading', 'rendering', 'naming', 'resizing', 'writing']);
const EMIT_DELAY_MS = 60;

export const IMAGE_ERROR_MESSAGES = {
  decode_failed: 'Không đọc được ảnh (file hỏng hoặc trình duyệt không giải mã được).',
  too_large: 'Ảnh vượt khả năng xử lý của thiết bị ở kích thước gốc. Hãy chạy lượt mới với 800 × 600.',
  source_changed: 'Ảnh nguồn đã thay đổi hoặc bị xóa sau khi quét. Hãy quét lại thư mục.',
  read_failed: 'Không đọc được ảnh nguồn.',
  ai_unreadable: 'Không tạo được bản thu nhỏ để gửi AI.',
  ai_missing: 'AI chưa trả tên hợp lệ cho ảnh này.',
  ai_failed: 'Không đặt được tên AI.',
  resize_failed: 'Không chỉnh được kích thước ảnh.',
  write_failed: 'Không ghi được file vào Result. Hãy thử lại ảnh lỗi.',
  locked: 'File đích đang bị khóa hoặc chỉ đọc.',
  disk_full: 'Ổ đĩa đã đầy, không ghi thêm được.',
};

export const PRODUCT_BLOCK_MESSAGES = {
  permission: 'Chưa có quyền ghi vào thư mục này. Bấm “Cấp quyền” rồi tiếp tục.',
  not_found: 'Không tìm thấy thư mục (đã xóa, đổi tên hoặc ổ đĩa bị ngắt). Hãy chọn lại.',
};

/** Render failures in original size are usually the canvas/memory limit, not a broken file. */
function renderErrorCode(error, outputSize) {
  if (outputSize !== 'original') return 'decode_failed';
  return /không thể đọc ảnh|quá thời gian/i.test(String(error?.message)) ? 'decode_failed' : 'too_large';
}

const defaultDeps = {
  pickDirectory: () => pickDirectory(),
  getWritePermission,
  requestWritePermission,
  inspectResultFolder,
  inspectStoreResultFolders,
  writeResultIndex,
  readOutputImageFile,
  renameOutputImageFile,
  listParentEntries,
  renameChildDirectory,
  scanProductFolder,
  scanParentFolder,
  readSourceFile,
  createAiImageDataUrl,
  requestNames: requestImageNameSuggestions,
  checkSession: async () => Boolean((await supabase.auth.getSession()).data?.session),
  newId: newOperationId,
  now: () => Date.now(),
  schedule: (callback, ms) => setTimeout(callback, ms),
  getSupport: () => getFolderAccessSupport(),
};

/**
 * Framework-free store + queue; the React hook below subscribes to it.
 * @param {Partial<typeof defaultDeps> & { engine?: object, onSegmentEnd?: Function, onAccessRejected?: Function }} overrides
 */
export function createAutoRunner(overrides = {}) {
  const deps = { ...defaultDeps, ...overrides };
  const listeners = new Set();
  /** @type {Map<string, object>} */
  const products = new Map();
  /** @type {Map<string, object>} */
  const images = new Map();
  let productSeq = 0;
  let runSeq = 0;
  let run = null;
  let notices = [];
  let noticeSeq = 0;
  let picking = false;
  let granting = false;
  let renaming = false;
  let disposed = false;
  let snapshot = null;
  let emitTimer = null;
  let version = 0;
  let resultRoot = null;
  let resultPermission = null;

  // Multi-store state (empty when running in legacy single-mode without team stores).
  let stores = [];
  let targetStoreIds = [];
  let customRootsByStoreId = new Map();
  let storeScanMap = new Map();
  let legacyResultMap = new Map();
  let indexData = createEmptyResultIndex();
  let indexWriteChain = Promise.resolve();
  let syncSeq = 0;
  let lastSessionRunId = null;
  let savedItems = [];

  // ── store ──────────────────────────────────────────────────────────
  function emitNow() {
    emitTimer = null;
    version += 1;
    snapshot = null;
    listeners.forEach((listener) => listener());
  }

  function emit() {
    if (emitTimer) return;
    emitTimer = true;
    deps.schedule(emitNow, EMIT_DELAY_MS);
  }

  const setImage = (id, patch) => {
    const image = images.get(id);
    if (image) images.set(id, { ...image, ...patch });
    emit();
  };
  const setProduct = (id, patch) => {
    const product = products.get(id);
    if (product) products.set(id, { ...product, ...patch });
    emit();
  };
  const imagesOf = (product) => product.imageIds.map((id) => images.get(id));

  function failImage(id, code, message) {
    setImage(id, { status: 'error', errorCode: code, errorMessage: message || IMAGE_ERROR_MESSAGES[code] || IMAGE_ERROR_MESSAGES.write_failed });
  }

  function blockProduct(productId, code) {
    const lostGrant = code === 'permission' && products.get(productId)?.permission === 'granted';
    setProduct(productId, { blocked: { code, message: PRODUCT_BLOCK_MESSAGES[code] }, ...(lostGrant ? { permission: 'prompt' } : {}) });
  }

  function productStatus(product, productImages) {
    if (!productImages.length) return 'empty';
    if (run?.mode === 'multi_store') {
      const storeJobs = run.storeRuns.flatMap((sr) => sr.itemsByProduct.get(product.id) ?? []);
      if (storeJobs.some((item) => ACTIVE.has(item.status))) return 'processing';
      if (product.blocked) return 'blocked';
      const inRun = run.productIds.includes(product.id);
      const saved = storeJobs.filter((item) => item.status === 'saved' || item.status === 'skipped_existing').length;
      const errors = storeJobs.filter((item) => item.status === 'error').length;
      if (!inRun || (!saved && !errors)) return 'waiting';
      if (saved === storeJobs.length) return 'done';
      if (!saved && errors === storeJobs.length) return 'error';
      if (saved + errors === storeJobs.length || run.state !== 'running') return 'partial';
      return 'processing';
    }
    if (productImages.some((image) => ACTIVE.has(image.status))) return 'processing';
    if (product.blocked) return 'blocked';
    const saved = productImages.filter((image) => image.status === 'saved').length;
    const errors = productImages.filter((image) => image.status === 'error').length;
    const inRun = run?.productIds.includes(product.id);
    if (!inRun || (!saved && !errors)) return 'waiting';
    if (saved === productImages.length) return 'done';
    if (!saved && errors === productImages.length) return 'error';
    if (saved + errors === productImages.length || run.state !== 'running') return 'partial';
    return 'processing';
  }

  function buildSnapshot() {
    const productList = [...products.values()].map((product) => {
      const productImages = imagesOf(product);
      const counts = { saved: 0, error: 0, review: 0, pending: 0, skipped: 0 };
      if (run?.mode === 'multi_store' && run.productIds.includes(product.id)) {
        for (const sr of run.storeRuns) {
          for (const item of sr.itemsByProduct.get(product.id) ?? []) {
            if (item.status === 'saved') {
              counts.saved += 1;
              if (item.needsReview) counts.review += 1;
            } else if (item.status === 'skipped_existing') {
              counts.skipped += 1;
            } else if (item.status === 'error') {
              counts.error += 1;
            } else {
              counts.pending += 1;
            }
          }
        }
      } else {
        for (const image of productImages) {
          if (image.status === 'saved') {
            counts.saved += 1;
            if (image.needsReview) counts.review += 1;
          } else if (image.status === 'error') counts.error += 1;
          else counts.pending += 1;
        }
      }
      const outputFolderPath = run?.mode === 'multi_store'
        ? (run.storeRuns[run.activeStoreIndex]?.writers.get(product.id)?.folderPath ?? null)
        : (run?.writers.get(product.id)?.folderPath ?? (resultRoot ? `${resultRoot.name}/Result/${getOutputFolderName(product)}` : null));
      return { ...product, images: productImages, counts, status: productStatus(product, productImages), outputFolderPath };
    });

    let runView = null;
    if (run) {
      const runProducts = productList.filter((product) => run.productIds.includes(product.id));
      if (run.mode === 'multi_store') {
        const allItems = run.storeRuns.flatMap((sr) => [...sr.items.values()]);
        const activeStoreRun = run.storeRuns[run.activeStoreIndex] ?? null;
        const activeProducts = activeStoreRun
          ? runProducts.filter((product) => run.activeProductIds.has(product.id)).map((product) => {
            const jobItems = activeStoreRun.itemsByProduct.get(product.id) ?? [];
            return {
              id: `${activeStoreRun.store.id}:${product.id}`,
              name: `${activeStoreRun.store.name} · ${product.name}`,
              stage: jobItems.find((item) => ACTIVE.has(item.status))?.status ?? null,
            };
          })
          : [];
        const storeProgress = run.storeRuns.map((sr, index) => {
          const srItems = [...sr.items.values()];
          const srProducts = runProducts.map((product) => {
            const itemsForProduct = sr.itemsByProduct.get(product.id) ?? [];
            return {
              id: product.id,
              name: product.name,
              relativePath: product.relativePath,
              outputFolderPath: sr.writers.get(product.id)?.folderPath ?? `${sr.resultRoot.name}/Result/${sr.store.folderCode}/${getOutputFolderName(product)}`,
              images: itemsForProduct,
              counts: {
                saved: itemsForProduct.filter((item) => item.status === 'saved').length,
                skipped: itemsForProduct.filter((item) => item.status === 'skipped_existing').length,
                error: itemsForProduct.filter((item) => item.status === 'error').length,
                review: itemsForProduct.filter((item) => item.status === 'saved' && item.needsReview).length,
              },
            };
          });
          return {
            storeId: sr.store.id,
            storeName: sr.store.name,
            storeColor: sr.store.color,
            folderCode: sr.store.folderCode,
            outputSize: sr.outputSize,
            namingMode: sr.store.namingMode,
            index,
            active: run.state === 'running' && run.activeStoreIndex === index,
            total: srItems.length,
            saved: srItems.filter((item) => item.status === 'saved').length,
            skipped: srItems.filter((item) => item.status === 'skipped_existing').length,
            reusedAi: srItems.filter((item) => item.status === 'saved' && item.reusedAi).length,
            errors: srItems.filter((item) => item.status === 'error').length,
            review: srItems.filter((item) => item.status === 'saved' && item.needsReview).length,
            pending: srItems.filter((item) => PENDING.has(item.status)).length,
            products: srProducts,
          };
        });
        runView = {
          id: run.id,
          runUuid: run.runUuid,
          mode: 'multi_store',
          productIds: [...run.productIds],
          state: run.state,
          pause: run.pause,
          config: run.config,
          startedAt: run.startedAt,
          activeStoreIndex: run.activeStoreIndex,
          activeStoreName: activeStoreRun?.store.name ?? null,
          totalStores: run.storeRuns.length,
          storeProgress,
          activeProducts,
          total: allItems.length,
          saved: allItems.filter((item) => item.status === 'saved').length,
          skipped: allItems.filter((item) => item.status === 'skipped_existing').length,
          reusedAi: allItems.filter((item) => item.status === 'saved' && item.reusedAi).length,
          errors: allItems.filter((item) => item.status === 'error').length,
          review: allItems.filter((item) => item.status === 'saved' && item.needsReview).length,
          pending: allItems.filter((item) => PENDING.has(item.status)).length,
          retryableErrors: allItems.filter((item) => item.status === 'error' && item.errorCode !== 'source_changed').length,
          productsWithSaved: new Set(allItems.filter((item) => item.status === 'saved').map((item) => item.productId)).size,
          blockedProducts: runProducts.filter((product) => product.blocked).length,
        };
      } else {
        const all = runProducts.flatMap((product) => product.images);
        const activeProducts = runProducts.filter((product) => run.activeProductIds.has(product.id)).map((product) => ({
          id: product.id,
          name: product.name,
          stage: product.images.find((image) => ACTIVE.has(image.status))?.status ?? null,
        }));
        runView = {
          id: run.id,
          mode: 'single',
          productIds: [...run.productIds],
          state: run.state,
          pause: run.pause,
          config: run.config,
          startedAt: run.startedAt,
          activeProducts,
          total: all.length,
          saved: all.filter((image) => image.status === 'saved').length,
          skipped: 0,
          reusedAi: 0,
          errors: all.filter((image) => image.status === 'error').length,
          review: all.filter((image) => image.status === 'saved' && image.needsReview).length,
          pending: all.filter((image) => PENDING.has(image.status)).length,
          retryableErrors: all.filter((image) => image.status === 'error' && image.errorCode !== 'source_changed').length,
          productsWithSaved: runProducts.filter((product) => product.counts.saved > 0).length,
          blockedProducts: runProducts.filter((product) => product.blocked).length,
        };
      }
    }

    const customRootNames = {};
    for (const [storeId, handle] of customRootsByStoreId) {
      if (handle?.name) customRootNames[storeId] = handle.name;
    }

    return {
      version,
      products: productList,
      run: runView,
      notices,
      picking,
      granting,
      renaming,
      resultRootName: resultRoot?.name ?? null,
      resultPermission,
      customRootNames,
      legacyResultCount: legacyResultMap.size,
      savedItems,
      lastSessionRunId,
      support: deps.getSupport(),
    };
  }

  // ── folders ────────────────────────────────────────────────────────
  const isLocked = () => run?.state === 'running' || run?.state === 'stopping';

  async function findDuplicate(handle) {
    for (const product of products.values()) {
      if (await isSameFolder(product.handle, handle)) return product;
    }
    return null;
  }

  function computeResultStatus(product, resultMap, hasResultRoot) {
    if (!hasResultRoot) return { resultState: 'unknown', resultImageCount: 0 };
    const targetName = getOutputFolderName(product);
    const match = resultMap.get(targetName.toLowerCase());
    const resultImageCount = match?.imageCount ?? 0;
    const sourceCount = product.imageIds.length;
    if (!sourceCount) return { resultState: 'empty', resultImageCount };
    if (resultImageCount === 0) return { resultState: 'new', resultImageCount: 0 };
    if (resultImageCount >= sourceCount) return { resultState: 'processed', resultImageCount };
    return { resultState: 'partial', resultImageCount };
  }

  function aggregateStoreResultStatus(product, storeStates, scopedStoreIds) {
    const activeIds = scopedStoreIds.length ? scopedStoreIds : stores.map((store) => store.id);
    if (!activeIds.length) return { resultState: 'unknown', resultImageCount: 0 };
    if (!product.imageIds.length) return { resultState: 'empty', resultImageCount: 0 };
    const relevant = activeIds.map((id) => storeStates[id]).filter(Boolean);
    if (!relevant.length) return { resultState: 'unknown', resultImageCount: 0 };
    const totalSaved = relevant.reduce((sum, entry) => sum + entry.savedCount, 0);
    if (relevant.every((entry) => entry.state === 'processed')) return { resultState: 'processed', resultImageCount: totalSaved };
    if (relevant.some((entry) => entry.savedCount > 0)) return { resultState: 'partial', resultImageCount: totalSaved };
    return { resultState: 'new', resultImageCount: 0 };
  }

  function rebuildSavedItems() {
    if (!stores.length) {
      savedItems = [];
      return;
    }
    const productListWithImages = [...products.values()].map((product) => ({ ...product, images: imagesOf(product) }));
    savedItems = collectSavedInspectorItems({
      products: productListWithImages,
      stores,
      storeScanMap,
      indexData,
      sessionRunId: lastSessionRunId,
    });
  }

  async function syncResultStates({ autoSelectIds = null, autoSelectAll = false } = {}) {
    const counts = { fresh: 0, partial: 0, processed: 0 };
    const hasAnyRoot = Boolean(resultRoot) || [...customRootsByStoreId.values()].some(Boolean);
    if (!hasAnyRoot) {
      storeScanMap = new Map();
      legacyResultMap = new Map();
      savedItems = [];
      for (const product of products.values()) {
        const eligible = product.imageIds.length > 0 && !product.nameError;
        const selected = autoSelectAll || autoSelectIds?.has(product.id) ? eligible : product.selected;
        products.set(product.id, { ...product, resultState: 'unknown', resultImageCount: 0, storeStates: {}, selected });
      }
      emitNow();
      return counts;
    }

    const currentRoot = resultRoot;
    const currentStores = stores;
    const currentSync = (syncSeq += 1);

    if (currentStores.length > 0) {
      await indexWriteChain;
      if (disposed || isLocked() || syncSeq !== currentSync || resultRoot !== currentRoot || stores !== currentStores) return counts;
      const inspected = await deps.inspectStoreResultFolders(currentRoot, currentStores, customRootsByStoreId);
      if (disposed || isLocked() || syncSeq !== currentSync || resultRoot !== currentRoot || stores !== currentStores) return counts;
      storeScanMap = inspected.storeScanMap;
      legacyResultMap = inspected.legacyResultMap;
      indexData = inspected.indexData;

      for (const product of products.values()) {
        const productWithImages = { ...product, images: imagesOf(product) };
        const storeStates = computeProductStoreMatrix(productWithImages, currentStores, storeScanMap, indexData);
        const { resultState, resultImageCount } = aggregateStoreResultStatus(product, storeStates, targetStoreIds);
        const isTarget = autoSelectAll || !autoSelectIds || autoSelectIds.has(product.id);
        if (isTarget) {
          if (resultState === 'processed') counts.processed += 1;
          else if (resultState === 'partial') counts.partial += 1;
          else if (resultState === 'new') counts.fresh += 1;
        }
        const eligible = product.imageIds.length > 0 && !product.nameError;
        const shouldAutoSelect = autoSelectAll || autoSelectIds?.has(product.id);
        const selected = shouldAutoSelect ? (eligible && resultState !== 'processed') : product.selected;
        products.set(product.id, { ...product, resultState, resultImageCount, storeStates, selected });
      }
      rebuildSavedItems();
      emitNow();
      return counts;
    }

    const resultMap = await deps.inspectResultFolder(currentRoot);
    if (disposed || resultRoot !== currentRoot) return counts;
    storeScanMap = new Map();
    legacyResultMap = new Map();
    savedItems = [];
    for (const product of products.values()) {
      const { resultState, resultImageCount } = computeResultStatus(product, resultMap, true);
      const isTarget = autoSelectAll || !autoSelectIds || autoSelectIds.has(product.id);
      if (isTarget) {
        if (resultState === 'processed') counts.processed += 1;
        else if (resultState === 'partial') counts.partial += 1;
        else if (resultState === 'new') counts.fresh += 1;
      }
      const eligible = product.imageIds.length > 0 && !product.nameError;
      const shouldAutoSelect = autoSelectAll || autoSelectIds?.has(product.id);
      const selected = shouldAutoSelect ? (eligible && resultState !== 'processed') : product.selected;
      products.set(product.id, { ...product, resultState, resultImageCount, storeStates: {}, selected });
    }
    emitNow();
    return counts;
  }

  function setStores(nextStores = [], nextCustomRoots = null) {
    stores = Array.isArray(nextStores) ? nextStores : [];
    if (nextCustomRoots instanceof Map) {
      customRootsByStoreId = new Map(nextCustomRoots);
    }
    if (!isLocked()) {
      void syncResultStates();
    } else {
      emitNow();
    }
  }

  function setTargetStoreIds(ids = []) {
    targetStoreIds = Array.isArray(ids) ? [...ids] : [];
    if (!stores.length) return;
    for (const product of products.values()) {
      const storeStates = product.storeStates ?? {};
      const { resultState, resultImageCount } = aggregateStoreResultStatus(product, storeStates, targetStoreIds);
      products.set(product.id, { ...product, resultState, resultImageCount });
    }
    emitNow();
  }

  function selectMissingForStores(ids = targetStoreIds) {
    if (isLocked() || renaming) return;
    const scoped = Array.isArray(ids) && ids.length ? ids : stores.map((store) => store.id);
    for (const product of products.values()) {
      const eligible = product.imageIds.length > 0 && !product.nameError;
      if (!stores.length || !scoped.length) {
        products.set(product.id, { ...product, selected: Boolean(eligible && product.resultState !== 'processed') });
      } else {
        const needsWork = scoped.some((storeId) => product.storeStates?.[storeId]?.state !== 'processed');
        products.set(product.id, { ...product, selected: Boolean(eligible && needsWork) });
      }
    }
    emitNow();
  }

  function getResultRootForStore(storeId) {
    return customRootsByStoreId.get(storeId) || resultRoot;
  }

  async function readSavedImageFile(item) {
    if (!item) return null;
    const root = getResultRootForStore(item.storeId);
    if (!root) return null;
    return deps.readOutputImageFile(root, item.storeFolderCode, item.productFolderName, item.outputName);
  }

  function flushIndexToRoots(roots) {
    const rootList = [...roots].filter(Boolean);
    if (!rootList.length) return indexWriteChain;
    indexWriteChain = indexWriteChain.then(async () => {
      for (const root of rootList) {
        try {
          await deps.writeResultIndex(root, indexData);
        } catch {
          // Index write failure should never crash an already-written image.
        }
      }
    });
    return indexWriteChain;
  }

  async function markProductStoreVerified({ store, storeFolderCode, productFolderName, productName, verified }) {
    if (isLocked() || disposed) return { ok: false, error: 'Đang chạy xử lý.' };
    const code = store?.folderCode ?? storeFolderCode;
    const storeId = store?.id ?? stores.find((s) => s.folderCode.toLowerCase() === String(code).toLowerCase())?.id ?? null;
    const root = storeId ? getResultRootForStore(storeId) : resultRoot;
    if (!root) return { ok: false, error: 'Chưa chọn thư mục lưu Result.' };
    const perm = await deps.getWritePermission(root);
    if (perm !== 'granted') return { ok: false, error: 'Cần cấp quyền ghi vào nơi lưu Result trước.' };

    const nowIso = new Date(deps.now()).toISOString();
    setProductStoreVerified(indexData, { store, storeFolderCode: code, productFolderName, productName, verified, now: nowIso });
    await flushIndexToRoots(new Set([root, resultRoot].filter(Boolean)));
    for (const product of products.values()) {
      const productWithImages = { ...product, images: imagesOf(product) };
      const storeStates = computeProductStoreMatrix(productWithImages, stores, storeScanMap, indexData);
      const { resultState, resultImageCount } = aggregateStoreResultStatus(product, storeStates, targetStoreIds);
      products.set(product.id, { ...product, resultState, resultImageCount, storeStates });
    }
    rebuildSavedItems();
    emitNow();
    return { ok: true };
  }

  async function renameSavedFile({ storeId, storeFolderCode, productFolderName, sourceFingerprint: fp, oldFileName, newBaseName }) {
    if (isLocked() || disposed) throw new Error('Không thể đổi tên file khi đang xử lý.');
    const root = getResultRootForStore(storeId);
    if (!root) throw new Error('Chưa có quyền truy cập nơi lưu Result.');
    let perm = await deps.getWritePermission(root);
    if (perm === 'prompt') perm = await deps.requestWritePermission(root);
    if (perm !== 'granted') throw new Error('Cần cấp quyền ghi vào nơi lưu Result để đổi tên file.');

    const nextFileName = await deps.renameOutputImageFile(root, storeFolderCode, productFolderName, oldFileName, newBaseName);
    const nowIso = new Date(deps.now()).toISOString();
    renameIndexedSavedImage(indexData, {
      storeFolderCode,
      productFolderName,
      fingerprint: fp,
      oldOutputName: oldFileName,
      newOutputName: nextFileName,
      now: nowIso,
    });
    await flushIndexToRoots(new Set([root, resultRoot].filter(Boolean)));
    await syncResultStates();
    return { ok: true, fileName: nextFileName };
  }

  /**
   * Batch renames already-saved files in Result/<Store>/<Product>/ from a validated Excel plan.
   * Uses a two-phase temp hop inside each folder so swapped names (a <-> b) never collide.
   */
  async function batchRenameSavedFiles(changes = []) {
    if (isLocked() || picking || granting || renaming || disposed) {
      throw new Error('Đang có thao tác khác. Hãy đợi hoặc dừng lượt chạy trước khi đổi tên hàng loạt.');
    }
    if (!changes.length) return { renamed: 0 };

    const rootsToFlush = new Set();
    for (const change of changes) {
      const root = getResultRootForStore(change.item.storeId);
      if (!root) throw new Error(`Chưa có quyền truy cập nơi lưu Result của cửa hàng “${change.item.storeName}”.`);
      let perm = await deps.getWritePermission(root);
      if (perm === 'prompt') perm = await deps.requestWritePermission(root);
      if (perm !== 'granted') {
        throw new Error(`Cần cấp quyền ghi vào nơi lưu Result của cửa hàng “${change.item.storeName}” để đổi tên hàng loạt.`);
      }
      rootsToFlush.add(root);
    }
    if (resultRoot) rootsToFlush.add(resultRoot);

    renaming = true;
    emitNow();
    try {
      const byFolder = new Map();
      for (const change of changes) {
        const key = `${change.item.storeId}::${change.item.productFolderName.toLowerCase()}`;
        const list = byFolder.get(key) ?? [];
        list.push(change);
        byFolder.set(key, list);
      }

      const nowIso = new Date(deps.now()).toISOString();
      let renamed = 0;

      for (const group of byFolder.values()) {
        const sample = group[0].item;
        const root = getResultRootForStore(sample.storeId);
        const currentNames = new Map(group.map((c) => [c.item.id, c.item.outputName]));
        const sourceSet = new Set(group.map((c) => c.item.outputName.toLowerCase()));
        const targetSet = new Set(group.map((c) => c.targetFileName.toLowerCase()));

        // Phase 1: move any source file whose name is targeted by another rename in this folder to a temp slug.
        let hopSeq = 0;
        for (const change of group) {
          const srcLower = change.item.outputName.toLowerCase();
          if (targetSet.has(srcLower) && sourceSet.has(srcLower)) {
            hopSeq += 1;
            const tempBase = `wma-tmp-${deps.now()}-${hopSeq}`;
            const tempName = await deps.renameOutputImageFile(
              root,
              sample.storeFolderCode,
              sample.productFolderName,
              currentNames.get(change.item.id),
              tempBase,
            );
            currentNames.set(change.item.id, tempName);
          }
        }

        // Phase 2: move every file to its final target name and update .zeplao-index.json.
        for (const change of group) {
          const finalName = await deps.renameOutputImageFile(
            root,
            sample.storeFolderCode,
            sample.productFolderName,
            currentNames.get(change.item.id),
            change.newBaseName,
          );
          renameIndexedSavedImage(indexData, {
            storeFolderCode: sample.storeFolderCode,
            productFolderName: sample.productFolderName,
            fingerprint: change.item.sourceFingerprint,
            oldOutputName: change.item.outputName,
            newOutputName: finalName,
            now: nowIso,
          });
          renamed += 1;
        }
      }

      await flushIndexToRoots(rootsToFlush);
      await syncResultStates();
      return { renamed };
    } finally {
      renaming = false;
      emitNow();
    }
  }

  async function addScanned(scan, { permission }) {
    const id = `p${(productSeq += 1)}`;
    const name = normalizeProductName(scan.folderName);
    const nameError = validateProductName(name);
    const imageIds = scan.images.map((image, index) => {
      const imageId = `${id}-${index + 1}`;
      images.set(imageId, {
        id: imageId,
        productId: id,
        handle: image.handle,
        sourceName: image.name,
        size: image.size,
        lastModified: image.lastModified,
        position: index + 1,
        status: 'queued',
        errorCode: null,
        errorMessage: null,
        suggestion: null,
        outputName: null,
        needsReview: false,
        rendered: false,
      });
      return imageId;
    });
    products.set(id, {
      id,
      excelId: deps.newId(),
      name,
      folderName: scan.folderName,
      relativePath: scan.relativePath,
      handle: scan.handle,
      parentHandle: scan.parentHandle ?? null,
      imageIds,
      unsupported: scan.unsupported,
      invalid: scan.invalid,
      nestedFolders: scan.nestedFolders,
      nameError,
      permission,
      blocked: null,
      resultState: 'unknown',
      resultImageCount: 0,
      selected: imageIds.length > 0 && !nameError,
    });
    return products.get(id);
  }

  function setNotices(list) {
    notices = list.filter(Boolean).map((notice) => ({ id: `n${(noticeSeq += 1)}`, ...notice }));
    emit();
  }

  async function withPicker(task) {
    if (picking || granting || renaming || isLocked() || disposed) return null;
    picking = true;
    emitNow();
    try {
      return await task();
    } catch (error) {
      const known = error?.name === 'FolderAccessError';
      setNotices([{ tone: 'error', text: known ? error.message : 'Không đọc được thư mục đã chọn. Hãy thử lại hoặc chọn thư mục khác.' }]);
      return null;
    } finally {
      picking = false;
      emitNow();
    }
  }

  /** "Thêm thư mục sản phẩm": the chosen folder is one product. */
  function addProductFolder() {
    return withPicker(async () => {
      const handle = await deps.pickDirectory();
      if (!handle) return { cancelled: true };
      if (isResultFolderName(handle.name)) {
        setNotices([{ tone: 'error', text: `“${handle.name}” là thư mục kết quả. Hãy chọn thư mục sản phẩm chứa nó.` }]);
        return { added: 0 };
      }
      if (await findDuplicate(handle)) {
        setNotices([{ tone: 'info', text: `Thư mục “${handle.name}” đã có trong danh sách.` }]);
        return { added: 0 };
      }
      const permission = await deps.getWritePermission(handle);
      const scan = await deps.scanProductFolder(handle, { relativePath: handle.name });
      const product = await addScanned(scan, { permission });
      const synced = resultRoot ? await syncResultStates({ autoSelectIds: new Set([product.id]) }) : { processed: 0, partial: 0 };
      setNotices([
        !product.imageIds.length && { tone: 'warning', text: `“${product.name}” không có ảnh JPG, PNG hoặc WebP hợp lệ nằm trực tiếp trong thư mục.` },
        synced.processed > 0 && { tone: 'info', text: `“${product.name}” đã có đủ ảnh trong Result nên tự bỏ chọn để tránh xử lý lại.` },
        synced.partial > 0 && { tone: 'warning', text: `“${product.name}” đã có một phần ảnh trong Result (thiếu ảnh so với thư mục gốc).` },
        scan.nestedFolders > 0 && { tone: 'info', text: `Bỏ qua ${scan.nestedFolders} thư mục con trong “${product.name}”. Chỉ xử lý ảnh nằm trực tiếp trong thư mục sản phẩm.` },
      ]);
      return { added: 1 };
    });
  }

  function setResultRoot(handle) {
    if (isLocked() || renaming || disposed) return false;
    resultRoot = handle;
    resultPermission = null;
    // Changing the destination starts a fresh run; saved files remain on disk.
    run = null;
    if (products.size > 0) {
      void syncResultStates({ autoSelectAll: true });
    } else {
      emitNow();
    }
    return true;
  }

  function chooseResultRoot() {
    return withPicker(async () => {
      const handle = await deps.pickDirectory();
      if (!handle) return { cancelled: true };
      if (isResultFolderName(handle.name)) {
        setNotices([{ tone: 'error', text: 'Hãy chọn thư mục chứa Result; công cụ sẽ tạo Result bên trong thư mục đó.' }]);
        return null;
      }
      resultRoot = handle;
      resultPermission = await deps.getWritePermission(handle);
      run = null;
      const synced = await syncResultStates({ autoSelectAll: true });
      if (products.size > 0 && (synced.processed > 0 || synced.partial > 0)) {
        setNotices([
          synced.processed > 0 && { tone: 'info', text: `${synced.processed} thư mục đã có đủ ảnh trong Result nên tự bỏ chọn để tránh xử lý lại.` },
          synced.partial > 0 && { tone: 'warning', text: `${synced.partial} thư mục đã có một phần ảnh trong Result (thiếu ảnh so với thư mục gốc).` },
        ]);
      }
      return { ok: true };
    });
  }

  async function requestResultPermission() {
    if (!resultRoot || granting || picking || renaming || isLocked() || disposed) return 'denied';
    granting = true;
    emitNow();
    try {
      resultPermission = await deps.requestWritePermission(resultRoot);
      return resultPermission;
    } finally {
      granting = false;
      emitNow();
    }
  }

  /** Multiple folders dropped together, retaining writable directory handles. */
  function addDroppedFolders(dataTransfer) {
    return withPicker(() => importProductFolders(getDroppedDirectories(dataTransfer)));
  }

  async function importProductFolders(folderResult) {
      const { handles, ignoredFiles, failed } = await folderResult;
      let added = 0;
      let duplicates = 0;
      let resultFolders = 0;
      const addedIds = new Set();
      const warnings = [];
      for (const handle of handles) {
        if (disposed) break;
        if (isResultFolderName(handle.name)) {
          resultFolders += 1;
          continue;
        }
        if (await findDuplicate(handle)) {
          duplicates += 1;
          continue;
        }
        try {
          const permission = await deps.getWritePermission(handle);
          const scan = await deps.scanProductFolder(handle, { relativePath: handle.name });
          if (disposed) break;
          const product = await addScanned(scan, { permission });
          addedIds.add(product.id);
          added += 1;
          if (!product.imageIds.length) warnings.push({ tone: 'warning', text: `“${product.name}” không có ảnh JPG, PNG hoặc WebP hợp lệ nằm trực tiếp trong thư mục.` });
          if (scan.nestedFolders > 0) warnings.push({ tone: 'info', text: `Bỏ qua ${scan.nestedFolders} thư mục con trong “${product.name}”. Chỉ xử lý ảnh nằm trực tiếp trong thư mục sản phẩm.` });
        } catch {
          warnings.push({ tone: 'error', text: `Không đọc được thư mục “${handle.name}”. Hãy thử thêm lại thư mục này.` });
        }
      }
      if (disposed) return null;
      const synced = resultRoot && addedIds.size ? await syncResultStates({ autoSelectIds: addedIds }) : { processed: 0, partial: 0 };
      setNotices([
        { tone: added ? 'success' : 'warning', text: added ? `Đã thêm ${added} sản phẩm.` : 'Chưa thêm được thư mục sản phẩm mới. Hãy kéo thả thư mục chứa ảnh sản phẩm.' },
        synced.processed > 0 && { tone: 'info', text: `${synced.processed} thư mục đã có đủ ảnh trong Result nên tự bỏ chọn để tránh xử lý lại.` },
        synced.partial > 0 && { tone: 'warning', text: `${synced.partial} thư mục đã có một phần ảnh trong Result (thiếu ảnh so với thư mục gốc).` },
        duplicates > 0 && { tone: 'info', text: `${duplicates} thư mục đã có trong danh sách nên không thêm lại.` },
        resultFolders > 0 && { tone: 'info', text: `Bỏ qua ${resultFolders} thư mục kết quả “Named”/“Result”. Hãy chọn thư mục sản phẩm chứa nó.` },
        ignoredFiles > 0 && { tone: 'info', text: `Bỏ qua ${ignoredFiles} file được thả riêng. Hãy chọn thư mục chứa ảnh sản phẩm.` },
        failed > 0 && { tone: 'error', text: `Không đọc được ${failed} mục kéo thả. Hãy thử thêm lại các thư mục này.` },
        ...warnings,
      ]);
      return { added };
  }

  /** "Chọn thư mục cha": each direct sub-folder is a product. */
  function addParentFolder() {
    return withPicker(async () => {
      const handle = await deps.pickDirectory();
      if (!handle) return { cancelled: true };
      if (isResultFolderName(handle.name)) {
        setNotices([{ tone: 'error', text: `“${handle.name}” là thư mục kết quả, không phải thư mục cha chứa sản phẩm.` }]);
        return { added: 0 };
      }
      const permission = await deps.getWritePermission(handle);
      const result = await deps.scanParentFolder(handle);
      if (!resultRoot) {
        resultRoot = handle;
        resultPermission = permission;
      }
      let added = 0;
      let duplicates = 0;
      let nested = 0;
      const addedIds = new Set();
      for (const scan of result.products) {
        if (await findDuplicate(scan.handle)) {
          duplicates += 1;
          continue;
        }
        // Sub-folders share the parent's grant; checked per folder anyway.
        const product = await addScanned(scan, { permission: permission === 'granted' ? await deps.getWritePermission(scan.handle) : permission });
        addedIds.add(product.id);
        nested += scan.nestedFolders;
        added += 1;
      }
      const synced = addedIds.size ? await syncResultStates({ autoSelectIds: addedIds }) : { fresh: 0, partial: 0, processed: 0 };
      const summaryParts = [];
      if (synced.fresh > 0) summaryParts.push(`${synced.fresh} mới`);
      if (synced.partial > 0) summaryParts.push(`${synced.partial} thiếu ảnh`);
      if (synced.processed > 0) summaryParts.push(`${synced.processed} đã xử lý`);
      const detail = summaryParts.length && (synced.processed > 0 || synced.partial > 0) ? ` (${summaryParts.join(', ')})` : '';
      setNotices([
        { tone: added ? 'success' : 'warning', text: added ? `Đã thêm ${added} sản phẩm từ “${handle.name}”${detail}.` : `Không có thư mục sản phẩm mới trong “${handle.name}”.` },
        synced.processed > 0 && { tone: 'info', text: `${synced.processed} thư mục đã có đủ ảnh trong Result nên tự bỏ chọn để tránh xử lý lại.` },
        synced.partial > 0 && { tone: 'warning', text: `${synced.partial} thư mục đã có một phần ảnh trong Result (thiếu ảnh so với thư mục gốc) — vẫn giữ chọn để bạn kiểm tra.` },
        result.rootImages > 0 && { tone: 'info', text: `Bỏ qua ${result.rootImages} ảnh nằm ngay trong thư mục cha (không thuộc sản phẩm nào).` },
        duplicates > 0 && { tone: 'info', text: `${duplicates} thư mục đã có trong danh sách nên không thêm lại.` },
        nested > 0 && { tone: 'info', text: `Bỏ qua ${nested} thư mục cháu. Chỉ xử lý ảnh nằm trực tiếp trong thư mục sản phẩm.` },
      ]);
      return { added };
    });
  }

  function forgetProduct(id) {
    const product = products.get(id);
    if (!product) return;
    product.imageIds.forEach((imageId) => images.delete(imageId));
    products.delete(id);
    if (run) run.productIds = run.productIds.filter((productId) => productId !== id);
  }

  function removeProduct(id) {
    if (isLocked() || renaming) return;
    forgetProduct(id);
    emitNow();
  }

  function clearProducts() {
    if (isLocked() || renaming) return;
    [...products.keys()].forEach(forgetProduct);
    run = null;
    notices = [];
    emitNow();
  }

  function setSelected(id, selected) {
    const product = products.get(id);
    if (isLocked() || renaming || !product) return;
    if (selected && (!product.imageIds.length || product.nameError)) return;
    // User input is published at once: a controlled checkbox must not lag behind the click.
    products.set(id, { ...product, selected });
    emitNow();
  }

  function setAllSelected(selected) {
    if (isLocked() || renaming) return;
    for (const product of products.values()) {
      const eligible = product.imageIds.length && !product.nameError;
      products.set(product.id, { ...product, selected: Boolean(selected && eligible) });
    }
    emitNow();
  }

  function selectUnprocessed() {
    if (isLocked() || renaming) return;
    for (const product of products.values()) {
      const eligible = product.imageIds.length && !product.nameError;
      products.set(product.id, { ...product, selected: Boolean(eligible && product.resultState !== 'processed') });
    }
    emitNow();
  }

  function replaceProductImages(productId, scan) {
    const existing = products.get(productId);
    if (existing) existing.imageIds.forEach((imageId) => images.delete(imageId));
    return scan.images.map((image, index) => {
      const imageId = `${productId}-${index + 1}`;
      images.set(imageId, {
        id: imageId,
        productId,
        handle: image.handle,
        sourceName: image.name,
        size: image.size,
        lastModified: image.lastModified,
        position: index + 1,
        status: 'queued',
        errorCode: null,
        errorMessage: null,
        suggestion: null,
        outputName: null,
        needsReview: false,
        rendered: false,
      });
      return imageId;
    });
  }

  async function applyFolderNames(rows) {
    if (isLocked() || picking || granting || renaming || disposed) {
      throw new Error('Đang xử lý thư mục. Hãy đợi hoặc dừng lượt chạy trước khi đổi tên.');
    }
    const allProducts = [...products.values()];
    const changes = prepareFolderNameChanges(rows, allProducts)
      .filter(({ product, folderName }) => getOutputFolderName(product) !== folderName);
    if (!changes.length) return { changed: 0, renamedOnDisk: 0, outputOnly: 0 };

    // Collect unique parent handles for source folders that can be renamed on disk.
    const parentHandles = [...new Set(changes.map((item) => item.product.parentHandle).filter(Boolean))];
    const parentEntriesByHandle = new Map();
    for (const parentHandle of parentHandles) {
      let permission = await deps.getWritePermission(parentHandle);
      if (permission === 'prompt') permission = await deps.requestWritePermission(parentHandle);
      if (permission !== 'granted') {
        throw new Error(`Chưa có quyền ghi vào thư mục cha “${parentHandle.name}” để đổi tên thư mục gốc trên máy. Hãy cấp quyền rồi thử lại.`);
      }
      parentEntriesByHandle.set(parentHandle, await deps.listParentEntries(parentHandle));
    }

    // Validate all conflicts (duplicates in batch, other products, existing entries on disk) before touching anything.
    validateFolderRenameConflicts(changes, allProducts, parentEntriesByHandle);

    renaming = true;
    emitNow();
    let renamedOnDisk = 0;
    let outputOnly = 0;
    try {
      // Group disk renames by parentHandle so chained/swapped renames stay conflict-free.
      const byParent = new Map();
      const outputOnlyChanges = [];
      for (const item of changes) {
        if (item.product.parentHandle) {
          const list = byParent.get(item.product.parentHandle) ?? [];
          list.push(item);
          byParent.set(item.product.parentHandle, list);
        } else {
          outputOnlyChanges.push(item);
        }
      }

      for (const [parentHandle, items] of byParent) {
        const entries = parentEntriesByHandle.get(parentHandle) ?? new Map();
        const usedNames = new Set(entries.keys());
        const sourceNames = new Set(items.map((item) => item.product.folderName.toLowerCase()));
        const currentNames = new Map(items.map((item) => [item.product.id, item.product.folderName]));

        // Phase 1: move any source folder whose name is targeted by another rename (or case-only self-rename) to a temp name.
        const targetedNames = new Set(items.map((item) => item.folderName.toLowerCase()));
        let tempSeq = 0;
        for (const item of items) {
          const sourceKey = item.product.folderName.toLowerCase();
          if (targetedNames.has(sourceKey) && sourceNames.has(sourceKey)) {
            let tempName;
            do {
              tempSeq += 1;
              tempName = `.wma-rename-${deps.now()}-${tempSeq}`;
            } while (usedNames.has(tempName.toLowerCase()));
            usedNames.add(tempName.toLowerCase());
            const tempHandle = await deps.renameChildDirectory(parentHandle, currentNames.get(item.product.id), tempName);
            currentNames.set(item.product.id, tempHandle.name);
          }
        }

        // Phase 2: move each folder to its final target name and immediately refresh its handle & image handles.
        for (const item of items) {
          const newHandle = await deps.renameChildDirectory(parentHandle, currentNames.get(item.product.id), item.folderName);
          const relativePath = `${parentHandle.name}/${newHandle.name}`;
          const scan = await deps.scanProductFolder(newHandle, { relativePath });
          const permission = await deps.getWritePermission(newHandle);
          const current = products.get(item.product.id);
          if (current) {
            const imageIds = replaceProductImages(current.id, scan);
            const eligible = imageIds.length > 0;
            products.set(current.id, {
              ...current,
              name: item.name,
              folderName: newHandle.name,
              outputFolderName: null,
              relativePath,
              handle: newHandle,
              imageIds,
              unsupported: scan.unsupported,
              invalid: scan.invalid,
              nestedFolders: scan.nestedFolders,
              nameError: null,
              permission,
              blocked: null,
              selected: current.selected ? eligible : false,
            });
          }
          renamedOnDisk += 1;
        }
      }

      for (const { product, folderName, name } of outputOnlyChanges) {
        const current = products.get(product.id);
        if (current) {
          products.set(current.id, { ...current, outputFolderName: folderName, name, nameError: null });
        }
        outputOnly += 1;
      }

      // A new name invalidates cached AI suggestions and destination writers.
      // Keep existing files on disk; the next Start uses the newly applied names.
      run = null;
      for (const image of images.values()) {
        images.set(image.id, {
          ...image, status: 'queued', errorCode: null, errorMessage: null, suggestion: null,
          outputName: null, needsReview: false, rendered: false,
        });
      }

      await syncResultStates();

      if (renamedOnDisk > 0 && outputOnly === 0) {
        setNotices([{ tone: 'success', text: `Đã đổi tên ${renamedOnDisk} thư mục gốc (bên ngoài Result) và cập nhật tên dùng cho Result. Bấm “Bắt đầu xử lý” để chạy theo tên mới.` }]);
      } else if (renamedOnDisk > 0 && outputOnly > 0) {
        setNotices([
          { tone: 'success', text: `Đã đổi tên ${renamedOnDisk} thư mục gốc trên máy và cập nhật ${outputOnly} thư mục chỉ áp dụng cho Result.` },
          { tone: 'info', text: 'Các thư mục thêm lẻ hoặc kéo thả không có quyền thư mục cha nên trình duyệt không thể đổi tên thư mục gốc. Dùng “Chọn thư mục cha” nếu muốn đổi tên cả bên ngoài Result.' },
        ]);
      } else {
        setNotices([
          { tone: 'success', text: `Đã áp dụng tên mới cho Result (${outputOnly} thư mục). Bấm “Bắt đầu xử lý” để lưu vào Result theo tên mới.` },
          { tone: 'info', text: 'Do thư mục được thêm lẻ hoặc kéo thả, trình duyệt không có quyền đổi tên thư mục gốc trên máy. Dùng “Chọn thư mục cha” để đổi tên cả thư mục bên ngoài Result.' },
        ]);
      }
      return { changed: changes.length, renamedOnDisk, outputOnly };
    } finally {
      renaming = false;
      emitNow();
    }
  }

  /** From a button: may show the browser's permission prompt for this one folder. */
  async function requestPermission(id) {
    if (granting || picking || renaming || isLocked() || disposed) return 'denied';
    const product = products.get(id);
    if (!product) return 'denied';
    granting = true;
    emitNow();
    try {
      const permission = await deps.getWritePermission(product.handle, { request: true });
      if (!disposed) await refreshPermissions();
      return permission;
    } finally {
      granting = false;
      emitNow();
    }
  }

  /** All missing grants start in the same click; native browser prompts may remain separate. */
  async function requestAllPermissions() {
    if (granting || picking || renaming || isLocked() || disposed) return null;
    const pending = [...products.values()].filter((product) => product.permission !== 'granted' && product.imageIds.length > 0 && !product.nameError);
    if (!pending.length) return { requested: 0, granted: 0, remaining: 0 };
    granting = true;
    emitNow();
    try {
      // Do not await one prompt before launching the next request: activation can expire.
      await Promise.allSettled(pending.map(async (product) => deps.requestWritePermission(product.handle)));
      if (disposed) return null;
      await refreshPermissions();
      if (disposed) return null;
      const granted = pending.filter((product) => products.get(product.id)?.permission === 'granted').length;
      const remaining = pending.length - granted;
      setNotices([
        { tone: remaining ? 'warning' : 'success', text: `Đã cấp quyền ghi cho ${granted}/${pending.length} thư mục.` },
        remaining > 0 && { tone: 'warning', text: `Còn ${remaining} thư mục chưa được cấp quyền ghi. Bạn có thể thử cấp quyền lại.` },
      ]);
      return { requested: pending.length, granted, remaining };
    } finally {
      granting = false;
      emitNow();
    }
  }

  /** Recheck inherited grants without opening any browser permission prompts. */
  async function refreshPermissions() {
    if (resultRoot) resultPermission = await deps.getWritePermission(resultRoot);
    for (const product of products.values()) {
      const permission = await deps.getWritePermission(product.handle);
      if (disposed) return;
      const current = products.get(product.id);
      if (current) products.set(product.id, {
        ...current,
        permission,
        blocked: permission === 'granted' && current.blocked?.code === 'permission' ? null : current.blocked,
      });
    }
    emitNow();
  }

  /** Reads the folder again (after files changed); its results in this session start over. */
  async function rescanProduct(id) {
    const product = products.get(id);
    if (!product || isLocked() || renaming) return;
    let scan;
    try {
      scan = await deps.scanProductFolder(product.handle, { relativePath: product.relativePath });
    } catch (error) {
      setProduct(id, { blocked: { code: 'not_found', message: PRODUCT_BLOCK_MESSAGES[classifyFileError(error)] || PRODUCT_BLOCK_MESSAGES.not_found } });
      return;
    }
    const permission = await deps.getWritePermission(product.handle);
    if (isLocked() || !products.has(id)) return;
    const order = [...products.keys()];
    const runIndex = run ? run.productIds.indexOf(id) : -1;
    const outputWriter = run?.writers?.get(id);
    run?.writers?.delete(id);
    forgetProduct(id);
    const next = await addScanned({ ...scan, parentHandle: product.parentHandle ?? null }, { permission });
    // The source folder is the same after rescanning; keep its Excel identity and imported name.
    next.excelId = product.excelId;
    if (product.outputFolderName) {
      next.outputFolderName = product.outputFolderName;
      next.name = product.name;
      next.nameError = product.nameError;
      next.selected = next.imageIds.length > 0 && !next.nameError;
    }
    // Keep the list order and the run membership of the folder.
    const entries = order.map((key) => (key === id ? [next.id, next] : [key, products.get(key)]));
    products.clear();
    entries.forEach(([key, value]) => products.set(key, value));
    if (runIndex >= 0) {
      run.productIds.splice(runIndex, 0, next.id);
      if (run.writers) run.writers.set(next.id, outputWriter);
    }
    await syncResultStates();
  }

  // ── run ────────────────────────────────────────────────────────────
  const isCurrent = (target) => !disposed && run === target;
  const isActive = (target) => isCurrent(target) && !target.stopRequested && !target.pause;

  function pauseRun(target, pause) {
    // Concurrent workers may finish with different errors; retain the first cause
    // and the longest server cooldown before allowing a resume.
    if (target.pause) {
      if (pause.retryAfterSeconds) {
        target.pause.until = Math.max(target.pause.until ?? 0, deps.now() + pause.retryAfterSeconds * 1000);
      }
      emit();
      return;
    }
    target.pause = {
      ...pause,
      until: pause.retryAfterSeconds ? deps.now() + pause.retryAfterSeconds * 1000 : null,
    };
    emit();
  }

  function cancelImages(ids) {
    ids.forEach((id) => {
      const image = images.get(id);
      if (image && image.status !== 'saved' && image.status !== 'error') setImage(id, { status: 'cancelled' });
    });
  }

  async function processBatch(target, segment, productId, ids) {
    const { config } = target;
    const product = products.get(productId);
    const writer = target.writers.get(productId);
    const prepared = [];
    const cancelPrepared = () => cancelImages(prepared.map((item) => item.id));
    const maxDimension = config.outputSize === 'original' ? KEEP_ORIGINAL_SIZE : MAX_OUTPUT_DIMENSION;

    // 1. read + logo, in source order
    for (const id of ids) {
      if (!isActive(target)) {
        cancelImages([id]);
        continue;
      }
      const image = images.get(id);
      const firstRender = !image.rendered;
      setImage(id, { status: 'reading', errorCode: null, errorMessage: null });
      let file;
      try {
        file = await deps.readSourceFile(image);
      } catch (error) {
        if (!isCurrent(target)) return;
        const code = classifyFileError(error);
        if (code === 'permission') {
          cancelImages([id, ...ids.slice(ids.indexOf(id) + 1)]);
          cancelPrepared();
          blockProduct(productId, 'permission');
          return;
        }
        // Changed content: a cached AI name would describe something else.
        if (code === 'source_changed') setImage(id, { suggestion: null, outputName: null });
        failImage(id, code === 'source_changed' ? code : 'read_failed');
        if (firstRender) segment.create.failed += 1;
        continue;
      }
      if (!isActive(target)) {
        cancelImages([id]);
        continue;
      }
      setImage(id, { status: 'rendering' });
      try {
        // Always from the original file, so a retry never stamps the logo twice.
        const { blob } = await deps.engine.render(file, config.renderOptions, { maxDimension });
        if (!isCurrent(target)) return;
        prepared.push({ id, file, blob });
        if (firstRender) {
          segment.create.succeeded += 1;
          setImage(id, { rendered: true });
        }
      } catch (error) {
        if (!isCurrent(target)) return;
        failImage(id, renderErrorCode(error, config.outputSize));
        if (firstRender) segment.create.failed += 1;
      }
    }
    if (!isActive(target)) {
      cancelPrepared();
      return;
    }

    // 2. AI names or external Excel/Agent names for images without one yet
    const unnamed = prepared.filter((item) => !images.get(item.id).suggestion);
    if (unnamed.length && config.namingSource === 'excel') {
      const sharedMap = config.externalNames?.shared;
      for (const item of unnamed) {
        const img = images.get(item.id);
        const fp = sourceFingerprint(img);
        const imported = sharedMap?.get(aiCacheKeyOf(product.name, fp));
        if (imported) {
          setImage(item.id, { suggestion: { name: imported, needsReview: false, fromExcel: true, aiRunId: null } });
        } else {
          setImage(item.id, { suggestion: { name: fallbackBaseName(product.name, img.position), needsReview: true, fromExcel: true, aiRunId: null } });
        }
      }
    } else if (unnamed.length) {
      const payload = [];
      for (const item of unnamed) {
        setImage(item.id, { status: 'naming' });
        try {
          const position = Math.min(images.get(item.id).position, IMAGE_NAME_LIMITS.maxPosition);
          // The original without logo: the logo would hide the product from the model.
          payload.push({ id: item.id, position, dataUrl: await deps.createAiImageDataUrl({ sourceFile: item.file }) });
        } catch {
          failImage(item.id, 'ai_unreadable');
        }
        if (!isActive(target)) break;
      }
      if (!isActive(target)) {
        cancelPrepared();
        return;
      }

      if (payload.length) {
        const response = await deps.requestNames({
          productName: product.name,
          prompt: config.prompt,
          model: config.model,
          images: payload,
          signal: target.controller.signal,
          requestId: deps.newId(),
          aiRunId: segment.aiRunId,
        });
        // A stopped/replaced run or a closed page never applies a late answer.
        if (!isCurrent(target)) return;
        if (response.code === 'aborted' || target.stopRequested) {
          cancelPrepared();
          return;
        }
        segment.aiRequests += 1;

        if (response.error) {
          if (ACCESS_REJECTIONS.has(response.code)) deps.onAccessRejected?.(response.code);
          if (target.pause) {
            cancelPrepared();
            pauseRun(target, { retryAfterSeconds: response.retryAfterSeconds });
            return;
          }
          target.aiFailureStreak += 1;
          if (PAUSING_AI_CODES.has(response.code) || target.aiFailureStreak >= MAX_FAILED_BATCHES_IN_A_ROW) {
            // Not these images' fault: they wait for "Tiếp tục".
            cancelPrepared();
            pauseRun(target, { kind: 'ai', code: response.code, message: response.error, retryAfterSeconds: response.retryAfterSeconds });
            return;
          }
          payload.forEach((item) => failImage(item.id, 'ai_failed', response.error));
        } else {
          target.aiFailureStreak = 0;
          const { suggestions, failedIds } = parseSuggestionResponse(payload.map((item) => item.id), response.data);
          for (const [id, suggestion] of suggestions) setImage(id, { suggestion: { ...suggestion, aiRunId: segment.aiRunId } });
          failedIds.forEach((id) => failImage(id, 'ai_missing'));
        }
      }
    }

    // 3. size + save, in source order (so "-2" suffixes follow the folder order)
    for (let index = 0; index < prepared.length; index += 1) {
      const item = prepared[index];
      const image = images.get(item.id);
      if (image.status === 'error' || !image.suggestion) {
        item.blob = null;
        continue;
      }
      if (!isActive(target)) {
        cancelImages([item.id]);
        item.blob = null;
        continue;
      }

      let output = item.blob;
      if (config.outputSize === '800x600') {
        setImage(item.id, { status: 'resizing' });
        try {
          output = await deps.engine.resize(item.blob, 800, 600);
        } catch {
          if (!isCurrent(target)) return;
          failImage(item.id, 'resize_failed');
          item.blob = null;
          continue;
        }
        if (!isCurrent(target)) return;
        if (!isActive(target)) {
          cancelImages([item.id]);
          item.blob = null;
          continue;
        }
      }

      setImage(item.id, { status: 'writing' });
      segment.write.attempted += 1;
      try {
        const name = await writer.write(outputBaseName(image.suggestion.name, product.name, image.position), output, { preferredName: image.outputName });
        segment.write.written += 1;
        if (image.suggestion.aiRunId) segment.applied.set(image.suggestion.aiRunId, (segment.applied.get(image.suggestion.aiRunId) || 0) + 1);
        // A finished file is reported even if the run was stopped meanwhile.
        if (images.has(item.id)) setImage(item.id, { status: 'saved', outputName: name, needsReview: image.suggestion.needsReview });
        if (!isCurrent(target)) return;
      } catch (error) {
        if (!isCurrent(target)) return;
        const code = classifyFileError(error);
        if (error?.attemptedName) setImage(item.id, { outputName: error.attemptedName });
        if (RESULT_BLOCKING_CODES.has(code)) {
          cancelImages(prepared.slice(index).map((entry) => entry.id));
          if (code === 'permission') resultPermission = 'prompt';
          pauseRun(target, { kind: 'result', code, message: error?.code === 'result_is_file' ? error.message : 'Không truy cập được nơi lưu Result. Hãy cấp lại quyền lưu Result hoặc kết nối lại ổ đĩa rồi tiếp tục.' });
          return;
        }
        failImage(item.id, code);
        segment.write.failed += 1;
        if (code === 'disk_full') {
          cancelImages(prepared.slice(index + 1).map((entry) => entry.id));
          pauseRun(target, { kind: 'disk', code, message: IMAGE_ERROR_MESSAGES.disk_full });
          return;
        }
      } finally {
        item.blob = null;
        output = null;
      }
    }
  }

  function setStoreItem(storeRun, itemKey, patch) {
    const item = storeRun.items.get(itemKey);
    if (!item) return;
    const next = { ...item, ...patch };
    storeRun.items.set(itemKey, next);
    const list = storeRun.itemsByProduct.get(item.productId);
    if (list) {
      const idx = list.findIndex((entry) => entry.key === itemKey);
      if (idx >= 0) list[idx] = next;
    }
    emit();
  }

  function failStoreItem(storeRun, itemKey, code, message) {
    setStoreItem(storeRun, itemKey, {
      status: 'error',
      errorCode: code,
      errorMessage: message || IMAGE_ERROR_MESSAGES[code] || IMAGE_ERROR_MESSAGES.write_failed,
    });
  }

  function cancelStoreItems(storeRun, keys) {
    keys.forEach((key) => {
      const item = storeRun.items.get(key);
      if (item && item.status !== 'saved' && item.status !== 'skipped_existing' && item.status !== 'error') {
        setStoreItem(storeRun, key, { status: 'cancelled' });
      }
    });
  }

  async function processStoreBatch(target, storeRun, segment, productId, keys, dirtyRoots) {
    const product = products.get(productId);
    const productFolderName = getOutputFolderName(product);
    const writer = storeRun.writers.get(productId);
    const prepared = [];
    const cancelPrepared = () => cancelStoreItems(storeRun, prepared.map((item) => item.key));
    const maxDimension = storeRun.outputSize === 'original' ? KEEP_ORIGINAL_SIZE : MAX_OUTPUT_DIMENSION;

    // 1. read + logo, in source order
    for (const key of keys) {
      if (!isActive(target)) {
        cancelStoreItems(storeRun, [key]);
        continue;
      }
      const item = storeRun.items.get(key);
      const firstRender = !item.rendered;
      setStoreItem(storeRun, key, { status: 'reading', errorCode: null, errorMessage: null });
      let file;
      try {
        file = await deps.readSourceFile(item);
      } catch (error) {
        if (!isCurrent(target)) return;
        const code = classifyFileError(error);
        if (code === 'permission') {
          cancelStoreItems(storeRun, [key, ...keys.slice(keys.indexOf(key) + 1)]);
          cancelPrepared();
          blockProduct(productId, 'permission');
          return;
        }
        if (code === 'source_changed') setStoreItem(storeRun, key, { suggestion: null, outputName: null });
        failStoreItem(storeRun, key, code === 'source_changed' ? code : 'read_failed');
        if (firstRender) segment.create.failed += 1;
        continue;
      }
      if (!isActive(target)) {
        cancelStoreItems(storeRun, [key]);
        continue;
      }
      setStoreItem(storeRun, key, { status: 'rendering' });
      try {
        const { blob } = await deps.engine.render(file, storeRun.renderOptions, { maxDimension });
        if (!isCurrent(target)) return;
        prepared.push({ key, file, blob });
        if (firstRender) {
          segment.create.succeeded += 1;
          setStoreItem(storeRun, key, { rendered: true });
        }
      } catch (error) {
        if (!isCurrent(target)) return;
        failStoreItem(storeRun, key, renderErrorCode(error, storeRun.outputSize));
        if (firstRender) segment.create.failed += 1;
      }
    }
    if (!isActive(target)) {
      cancelPrepared();
      return;
    }

    // 2. Smart AI reuse, external Excel/Agent naming (0 API), or fresh SEO naming
    const needsAi = [];
    const nowIsoExcel = new Date(deps.now()).toISOString();
    const sKey = storeFolderKeyOf(storeRun.store.folderCode);
    for (const entry of prepared) {
      const current = storeRun.items.get(entry.key);
      if (current.suggestion) continue;

      if (target.config.namingSource === 'excel') {
        const cacheKey = aiCacheKeyOf(product.name, current.fingerprint);
        const perStoreName = target.externalNames?.byStore?.get(sKey)?.get(cacheKey);
        const sharedName = target.externalNames?.shared?.get(cacheKey);
        if (perStoreName) {
          setStoreItem(storeRun, entry.key, {
            suggestion: { name: perStoreName, needsReview: false, reusedAi: false, fromExcel: true, exactBaseName: true, aiRunId: null },
          });
        } else if (sharedName) {
          setStoreItem(storeRun, entry.key, {
            suggestion: { name: sharedName, needsReview: false, reusedAi: false, fromExcel: true, exactBaseName: false, aiRunId: null },
          });
          putCachedAiSuggestion(indexData, {
            productName: product.name,
            fingerprint: current.fingerprint,
            sourceName: current.sourceName,
            suggestedName: sharedName,
            needsReview: false,
            now: nowIsoExcel,
          });
          dirtyRoots.add(storeRun.resultRoot);
          if (resultRoot) dirtyRoots.add(resultRoot);
        } else {
          const cached = storeRun.store.namingMode === 'reuse' ? getCachedAiSuggestion(indexData, product.name, current.fingerprint) : null;
          setStoreItem(storeRun, entry.key, {
            suggestion: cached
              ? { name: cached.name, needsReview: cached.needsReview, reusedAi: true, fromExcel: false, exactBaseName: false, aiRunId: null }
              : { name: fallbackBaseName(product.name, current.position), needsReview: true, reusedAi: false, fromExcel: true, exactBaseName: false, aiRunId: null },
          });
        }
        continue;
      }

      if (storeRun.store.namingMode === 'reuse') {
        const cached = getCachedAiSuggestion(indexData, product.name, current.fingerprint);
        if (cached) {
          setStoreItem(storeRun, entry.key, {
            suggestion: { name: cached.name, needsReview: cached.needsReview, reusedAi: true, aiRunId: null },
          });
          continue;
        }
      }
      needsAi.push(entry);
    }

    if (needsAi.length) {
      const payload = [];
      const keyByImageId = new Map();
      const usedAcrossOtherStores = [];
      for (const entry of needsAi) {
        const current = storeRun.items.get(entry.key);
        setStoreItem(storeRun, entry.key, { status: 'naming' });
        if (storeRun.store.namingMode === 'ai_fresh') {
          usedAcrossOtherStores.push(...getUsedNamesForSource(indexData, productFolderName, current.fingerprint, storeRun.store.folderCode));
        }
        try {
          const position = Math.min(current.position, IMAGE_NAME_LIMITS.maxPosition);
          // Must match Edge Function IMAGE_ID_PATTERN (/^[A-Za-z0-9_-]{1,64}$/).
          // Each request contains images of a single store and single product, so current.id is unique.
          keyByImageId.set(current.id, entry.key);
          payload.push({ id: current.id, position, dataUrl: await deps.createAiImageDataUrl({ sourceFile: entry.file }) });
        } catch {
          failStoreItem(storeRun, entry.key, 'ai_unreadable');
        }
        if (!isActive(target)) break;
      }
      if (!isActive(target)) {
        cancelPrepared();
        return;
      }

      if (payload.length) {
        const effectivePrompt = storeRun.store.namingMode === 'ai_fresh'
          ? buildStoreSeoPrompt(storeRun.prompt, storeRun.store, usedAcrossOtherStores)
          : storeRun.prompt;

        const response = await deps.requestNames({
          productName: product.name,
          prompt: effectivePrompt,
          model: storeRun.model,
          images: payload,
          signal: target.controller.signal,
          requestId: deps.newId(),
          aiRunId: segment.aiRunId,
        });
        if (!isCurrent(target)) return;
        if (response.code === 'aborted' || target.stopRequested) {
          cancelPrepared();
          return;
        }
        segment.aiRequests += 1;

        if (response.error) {
          if (ACCESS_REJECTIONS.has(response.code)) deps.onAccessRejected?.(response.code);
          if (target.pause) {
            cancelPrepared();
            pauseRun(target, { retryAfterSeconds: response.retryAfterSeconds });
            return;
          }
          target.aiFailureStreak += 1;
          if (PAUSING_AI_CODES.has(response.code) || target.aiFailureStreak >= MAX_FAILED_BATCHES_IN_A_ROW) {
            cancelPrepared();
            pauseRun(target, { kind: 'ai', code: response.code, message: response.error, retryAfterSeconds: response.retryAfterSeconds });
            return;
          }
          payload.forEach((item) => {
            const key = keyByImageId.get(item.id);
            if (key) failStoreItem(storeRun, key, 'ai_failed', response.error);
          });
        } else {
          target.aiFailureStreak = 0;
          const { suggestions, failedIds } = parseSuggestionResponse(payload.map((item) => item.id), response.data);
          const nowIso = new Date(deps.now()).toISOString();
          for (const [imageId, suggestion] of suggestions) {
            const key = keyByImageId.get(imageId);
            if (!key) continue;
            const current = storeRun.items.get(key);
            setStoreItem(storeRun, key, { suggestion: { ...suggestion, reusedAi: false, aiRunId: segment.aiRunId } });
            // Cache first AI description so subsequent stores in "reuse" mode incur 0 extra AI calls.
            if (current && (!getCachedAiSuggestion(indexData, product.name, current.fingerprint) || storeRun.store.namingMode === 'reuse')) {
              putCachedAiSuggestion(indexData, {
                productName: product.name,
                fingerprint: current.fingerprint,
                sourceName: current.sourceName,
                suggestedName: suggestion.name,
                needsReview: suggestion.needsReview,
                now: nowIso,
              });
              dirtyRoots.add(storeRun.resultRoot);
              if (resultRoot) dirtyRoots.add(resultRoot);
            }
          }
          failedIds.forEach((imageId) => {
            const key = keyByImageId.get(imageId);
            if (key) failStoreItem(storeRun, key, 'ai_missing');
          });
        }
      }
    }

    // 3. size + save with store-specific zero-collision base name
    for (let index = 0; index < prepared.length; index += 1) {
      const entry = prepared[index];
      const current = storeRun.items.get(entry.key);
      if (current.status === 'error' || !current.suggestion) {
        entry.blob = null;
        continue;
      }
      if (!isActive(target)) {
        cancelStoreItems(storeRun, [entry.key]);
        entry.blob = null;
        continue;
      }

      let output = entry.blob;
      if (storeRun.outputSize === '800x600') {
        setStoreItem(storeRun, entry.key, { status: 'resizing' });
        try {
          output = await deps.engine.resize(entry.blob, 800, 600);
        } catch {
          if (!isCurrent(target)) return;
          failStoreItem(storeRun, entry.key, 'resize_failed');
          entry.blob = null;
          continue;
        }
        if (!isCurrent(target)) return;
        if (!isActive(target)) {
          cancelStoreItems(storeRun, [entry.key]);
          entry.blob = null;
          continue;
        }
      }

      setStoreItem(storeRun, entry.key, { status: 'writing' });
      segment.write.attempted += 1;
      try {
        const baseName = current.suggestion.exactBaseName
          ? outputBaseName(current.suggestion.name, product.name, current.position)
          : composeStoreFileBaseName({
            suggestedName: current.suggestion.name,
            productName: product.name,
            position: current.position,
            store: storeRun.store,
          });
        const name = await writer.write(baseName, output, { preferredName: current.outputName });
        segment.write.written += 1;
        if (current.suggestion.aiRunId) {
          segment.applied.set(current.suggestion.aiRunId, (segment.applied.get(current.suggestion.aiRunId) || 0) + 1);
        }
        const savedAt = new Date(deps.now()).toISOString();
        setStoreItem(storeRun, entry.key, {
          status: 'saved',
          outputName: name,
          needsReview: current.suggestion.needsReview,
          reusedAi: Boolean(current.suggestion.reusedAi),
          savedAt,
        });
        recordSavedStoreImage(indexData, {
          store: storeRun.store,
          productFolderName,
          productName: product.name,
          fingerprint: current.fingerprint,
          sourceName: current.sourceName,
          outputName: name,
          savedAt,
          needsReview: current.suggestion.needsReview,
          reusedAi: Boolean(current.suggestion.reusedAi),
          runId: target.runUuid,
        });
        dirtyRoots.add(storeRun.resultRoot);
        if (resultRoot) dirtyRoots.add(resultRoot);
        if (!isCurrent(target)) return;
      } catch (error) {
        if (!isCurrent(target)) return;
        const code = classifyFileError(error);
        if (error?.attemptedName) setStoreItem(storeRun, entry.key, { outputName: error.attemptedName });
        if (RESULT_BLOCKING_CODES.has(code)) {
          cancelStoreItems(storeRun, prepared.slice(index).map((item) => item.key));
          if (code === 'permission' && storeRun.resultRoot === resultRoot) resultPermission = 'prompt';
          pauseRun(target, {
            kind: 'result',
            code,
            message: error?.code === 'result_is_file'
              ? error.message
              : `Không truy cập được nơi lưu Result của cửa hàng “${storeRun.store.name}”. Hãy cấp lại quyền lưu rồi tiếp tục.`,
          });
          return;
        }
        failStoreItem(storeRun, entry.key, code);
        segment.write.failed += 1;
        if (code === 'disk_full') {
          cancelStoreItems(storeRun, prepared.slice(index + 1).map((item) => item.key));
          pauseRun(target, { kind: 'disk', code, message: IMAGE_ERROR_MESSAGES.disk_full });
          return;
        }
      } finally {
        entry.blob = null;
        output = null;
      }
    }
  }

  async function processMultiStoreSegment(target, segment) {
    const dirtyRoots = new Set();
    try {
      for (let storeIndex = 0; storeIndex < target.storeRuns.length; storeIndex += 1) {
        if (!isActive(target)) break;
        const storeRun = target.storeRuns[storeIndex];
        const hasPendingInStore = [...storeRun.items.values()].some((item) => PENDING.has(item.status));
        if (!hasPendingInStore) continue;

        target.activeStoreIndex = storeIndex;
        emitNow();

        const rootPerm = await deps.getWritePermission(storeRun.resultRoot);
        if (storeRun.resultRoot === resultRoot) resultPermission = rootPerm;
        if (!isActive(target)) return;
        if (rootPerm !== 'granted') {
          pauseRun(target, {
            kind: 'result',
            code: 'permission',
            message: `Chưa có quyền ghi vào nơi lưu Result của cửa hàng “${storeRun.store.name}”. Hãy cấp quyền rồi tiếp tục.`,
          });
          return;
        }

        try {
          await deps.engine.setLogo(storeRun.logoUrl);
        } catch {
          if (!isCurrent(target)) return;
          pauseRun(target, {
            kind: 'logo',
            code: 'logo_failed',
            message: `Không đọc được logo của cửa hàng “${storeRun.store.name}”. Hãy kiểm tra lại logo cửa hàng.`,
          });
          return;
        }
        if (!isActive(target)) return;

        const productIds = [...target.productIds];
        let nextProduct = 0;

        async function processStoreProduct(productId) {
          if (!isActive(target)) return;
          const product = products.get(productId);
          if (!product || product.blocked) return;
          const queue = (storeRun.itemsByProduct.get(productId) ?? []).filter((item) => PENDING.has(item.status));
          if (!queue.length) return;

          const permission = await deps.getWritePermission(product.handle);
          if (!isActive(target)) return;
          if (permission !== 'granted') {
            setProduct(productId, { permission });
            blockProduct(productId, 'permission');
            return;
          }
          target.activeProductIds.add(productId);
          emit();

          for (const batch of chunkArray(queue.map((item) => item.key), IMAGE_NAME_LIMITS.maxImagesPerRequest)) {
            if (!isActive(target) || products.get(productId)?.blocked) break;
            await processStoreBatch(target, storeRun, segment, productId, batch, dirtyRoots);
            if (!isCurrent(target) || target.pause) return;
          }
          if (dirtyRoots.size) {
            const toFlush = new Set(dirtyRoots);
            dirtyRoots.clear();
            await flushIndexToRoots(toFlush);
          }
        }

        async function worker() {
          while (isActive(target) && nextProduct < productIds.length) {
            const productId = productIds[nextProduct++];
            try {
              await processStoreProduct(productId);
            } catch (error) {
              if (isCurrent(target)) pauseRun(target, { kind: 'unexpected', code: 'unexpected', message: error?.message || 'Lỗi không mong muốn.' });
            } finally {
              target.activeProductIds.delete(productId);
              if (isCurrent(target)) {
                const activeKeys = (storeRun.itemsByProduct.get(productId) ?? [])
                  .filter((item) => ACTIVE.has(item.status))
                  .map((item) => item.key);
                cancelStoreItems(storeRun, activeKeys);
                emit();
              }
            }
          }
        }

        await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL_PRODUCTS, productIds.length) }, () => worker()));
        if (!isCurrent(target) || target.pause) return;
      }
    } finally {
      if (dirtyRoots.size) {
        await flushIndexToRoots(dirtyRoots);
      }
    }
  }

  async function processSegment(target, segment) {
    if (target.mode === 'multi_store') {
      await processMultiStoreSegment(target, segment);
      return;
    }
    const productIds = [...target.productIds];
    let nextProduct = 0;
    async function processProduct(productId) {
      if (!isActive(target)) return;
      const product = products.get(productId);
      if (!product || product.blocked) return;
      const queue = imagesOf(product).filter((image) => PENDING.has(image.status));
      if (!queue.length) return;

      resultPermission = await deps.getWritePermission(target.resultRoot);
      if (!isActive(target)) return;
      if (resultPermission !== 'granted') {
        pauseRun(target, { kind: 'result', code: 'permission', message: 'Chưa có quyền ghi vào nơi lưu Result. Bấm “Cấp quyền lưu Result” rồi tiếp tục.' });
        return;
      }

      const permission = await deps.getWritePermission(product.handle);
      if (!isActive(target)) return;
      if (permission !== 'granted') {
        setProduct(productId, { permission });
        blockProduct(productId, 'permission');
        return;
      }
      target.activeProductIds.add(productId);
      emit();

      for (const batch of chunkArray(queue.map((image) => image.id), IMAGE_NAME_LIMITS.maxImagesPerRequest)) {
        if (!isActive(target) || products.get(productId)?.blocked) break;
        await processBatch(target, segment, productId, batch);
        if (!isCurrent(target) || target.pause) return;
      }
    }

    async function worker() {
      while (isActive(target) && nextProduct < productIds.length) {
        const productId = productIds[nextProduct++];
        try {
          await processProduct(productId);
        } catch (error) {
          if (isCurrent(target)) pauseRun(target, { kind: 'unexpected', code: 'unexpected', message: error?.message || 'Lỗi không mong muốn.' });
        } finally {
          // Also reset statuses left behind by an unexpected dependency failure.
          target.activeProductIds.delete(productId);
          if (isCurrent(target)) {
            cancelImages(imagesOf(products.get(productId)).filter((image) => ACTIVE.has(image.status)).map((image) => image.id));
            emit();
          }
        }
      }
    }

    // Wait for every in-flight product (including a file's close()) before
    // finalizing telemetry or permitting resume/new runs.
    await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL_PRODUCTS, productIds.length) }, () => worker()));
  }

  function startSegment(target) {
    const pendingItems = target.mode === 'multi_store'
      ? target.storeRuns.flatMap((sr) => [...sr.items.values()].filter((item) => PENDING.has(item.status)))
      : target.productIds.flatMap((id) => {
        const product = products.get(id);
        return product ? imagesOf(product).filter((image) => PENDING.has(image.status)) : [];
      });
    const segment = {
      aiRunId: deps.newId(),
      startedAt: deps.now(),
      create: { requested: pendingItems.filter((image) => !image.rendered).length, succeeded: 0, failed: 0 },
      write: { requested: pendingItems.length, attempted: 0, written: 0, failed: 0 },
      applied: new Map(),
      aiRequests: 0,
    };
    target.state = 'running';
    target.stopRequested = false;
    target.pause = null;
    target.aiFailureStreak = 0;
    target.controller = new AbortController();
    emitNow();

    target.loop = processSegment(target, segment)
      .catch((error) => {
        if (isCurrent(target)) pauseRun(target, { kind: 'unexpected', code: 'unexpected', message: error?.message || 'Lỗi không mong muốn.' });
      })
      .finally(() => {
        target.activeProductIds.clear();
        const finished = { ...segment, durationMs: deps.now() - segment.startedAt, aborted: Boolean(target.stopRequested) || disposed };
        if (isCurrent(target)) {
          const pending = target.mode === 'multi_store'
            ? target.storeRuns.some((sr) => [...sr.items.values()].some((item) => PENDING.has(item.status)))
            : target.productIds.some((id) => {
              const product = products.get(id);
              return product && imagesOf(product).some((image) => PENDING.has(image.status));
            });
          if (target.stopRequested) target.pause = { kind: 'stopped', code: 'stopped', message: 'Đã dừng. Ảnh đã lưu được giữ nguyên.', until: null };
          else if (!target.pause && pending) target.pause = { kind: 'blocked', code: 'blocked', message: 'Một số sản phẩm cần cấp lại quyền hoặc xử lý lỗi thư mục trước khi tiếp tục.', until: null };
          target.state = target.pause ? 'paused' : 'finished';
          target.stopRequested = false;
          emitNow();
          if (resultRoot || customRootsByStoreId.size > 0) void syncResultStates();
        }
        try {
          deps.onSegmentEnd?.({ runId: target.id, imageBatchId: target.imageBatchId, config: target.config, segment: finished });
        } catch {
          // Telemetry problems never affect the files or the queue.
        }
      });
    return target.loop;
  }

  /**
   * "Bắt đầu xử lý": supports both legacy single-store mode and smart multi-store batch mode
   * (when `config.storeTargets` is a non-empty array).
   * Resolves { ok } or { ok: false, reason, products?, storeName? }.
   */
  async function start(config) {
    if (isLocked() || picking || granting || renaming || disposed) return { ok: false, reason: 'busy' };
    if (!deps.engine) return { ok: false, reason: 'engine' };

    const isMultiStore = Array.isArray(config?.storeTargets) && config.storeTargets.length > 0;
    const onlyProductSet = config?.onlyProductIds ? new Set(config.onlyProductIds) : null;
    const onlyImageSet = config?.onlyImageIds ? new Set(config.onlyImageIds) : null;

    const ready = [...products.values()].filter((product) => {
      const selectedMatch = onlyProductSet ? onlyProductSet.has(product.id) : product.selected;
      return selectedMatch && product.imageIds.length && !product.nameError;
    });
    if (!ready.length) return { ok: false, reason: 'no_images' };

    const invalidNames = [...products.values()].filter((product) => (onlyProductSet ? onlyProductSet.has(product.id) : product.selected) && product.nameError);
    if (invalidNames.length) return { ok: false, reason: 'product_name', products: invalidNames.map((product) => product.name) };

    if (isMultiStore) {
      for (const target of config.storeTargets) {
        if (!target.logoUrl) return { ok: false, reason: 'store_logo', storeName: target.store?.name };
        const storeRoot = target.resultRoot || getResultRootForStore(target.store.id);
        if (!storeRoot) return { ok: false, reason: 'result_root', storeName: target.store?.name };
        const perm = await deps.getWritePermission(storeRoot);
        if (storeRoot === resultRoot) resultPermission = perm;
        if (perm !== 'granted') {
          emitNow();
          return { ok: false, reason: 'result_permission', storeName: target.store?.name };
        }
      }
    } else {
      if (!resultRoot) return { ok: false, reason: 'result_root' };
      resultPermission = await deps.getWritePermission(resultRoot);
      if (resultPermission !== 'granted') {
        emitNow();
        return { ok: false, reason: 'result_permission' };
      }
    }

    const missing = [];
    for (const product of ready) {
      const permission = await deps.getWritePermission(product.handle);
      products.set(product.id, { ...product, permission });
      if (permission !== 'granted') missing.push(product.name);
    }
    emitNow();
    if (missing.length) return { ok: false, reason: 'permission', products: missing };
    const namingSource = config?.namingSource === 'excel' ? 'excel' : 'api';
    if (namingSource !== 'excel' && !(await deps.checkSession())) return { ok: false, reason: 'auth' };
    if (isLocked() || disposed) return { ok: false, reason: 'busy' };

    for (const product of ready) {
      products.set(product.id, { ...products.get(product.id), blocked: null });
    }

    if (isMultiStore) {
      const runUuid = deps.newId();
      lastSessionRunId = runUuid;
      const allProductDescriptors = [...products.values()].map((product) => ({ ...product, folderName: getOutputFolderName(product) }));
      const onlyMissingImages = config.onlyMissingImages !== false && !onlyImageSet;

      const storeRuns = config.storeTargets.map((target) => {
        const storeRoot = target.resultRoot || getResultRootForStore(target.store.id);
        const items = new Map();
        const itemsByProduct = new Map();

        for (const product of ready) {
          const storeState = product.storeStates?.[target.store.id];
          const savedMap = storeState?.savedByFingerprint ?? {};
          const list = [];
          for (const image of imagesOf(product)) {
            if (onlyImageSet && !onlyImageSet.has(image.id)) continue;
            const fp = sourceFingerprint(image);
            const existingSaved = onlyMissingImages ? savedMap[fp] : null;
            const key = `${target.store.id}::${image.id}`;
            const jobItem = {
              key,
              id: image.id,
              storeId: target.store.id,
              storeName: target.store.name,
              storeFolderCode: target.store.folderCode,
              productId: product.id,
              handle: image.handle,
              sourceName: image.sourceName,
              size: image.size,
              lastModified: image.lastModified,
              fingerprint: fp,
              position: image.position,
              status: existingSaved ? 'skipped_existing' : 'queued',
              errorCode: null,
              errorMessage: null,
              suggestion: null,
              outputName: existingSaved?.outputName ?? null,
              needsReview: Boolean(existingSaved?.needsReview),
              reusedAi: Boolean(existingSaved?.reusedAi),
              rendered: false,
              savedAt: existingSaved?.savedAt ?? null,
            };
            items.set(key, jobItem);
            list.push(jobItem);
          }
          itemsByProduct.set(product.id, list);
        }

        return {
          store: target.store,
          logoUrl: target.logoUrl,
          renderOptions: Object.freeze({ ...target.renderOptions }),
          outputSize: target.outputSize || target.store.outputSize || '800x600',
          model: target.model,
          prompt: target.prompt,
          resultRoot: storeRoot,
          writers: createResultCollection(storeRoot, allProductDescriptors, { storeFolderCode: target.store.folderCode }),
          items,
          itemsByProduct,
        };
      });

      const hasAnyQueued = storeRuns.some((sr) => [...sr.items.values()].some((item) => item.status === 'queued'));
      if (!hasAnyQueued) {
        return { ok: false, reason: 'all_processed' };
      }

      run = {
        id: (runSeq += 1),
        runUuid,
        mode: 'multi_store',
        imageBatchId: deps.newId(),
        config: Object.freeze({
          outputSize: storeRuns[0]?.outputSize || '800x600',
          onlyMissingImages,
          namingSource,
          storeNames: storeRuns.map((sr) => sr.store.name),
        }),
        externalNames: config?.externalNames ?? null,
        productIds: ready.map((product) => product.id),
        storeRuns,
        activeStoreIndex: 0,
        resultRoot,
        state: 'running',
        pause: null,
        startedAt: deps.now(),
        activeProductIds: new Set(),
      };
      startSegment(run);
      return { ok: true };
    }

    for (const product of ready) {
      for (const id of product.imageIds) {
        images.set(id, {
          ...images.get(id), status: 'queued', errorCode: null, errorMessage: null, suggestion: null, outputName: null, needsReview: false, rendered: false,
        });
      }
    }

    run = {
      id: (runSeq += 1),
      mode: 'single',
      imageBatchId: deps.newId(),
      config: Object.freeze({ ...config, renderOptions: Object.freeze({ ...config.renderOptions }) }),
      productIds: ready.map((product) => product.id),
      writers: createResultCollection(resultRoot, [...products.values()].map((product) => ({ ...product, folderName: getOutputFolderName(product) }))),
      resultRoot,
      state: 'running',
      pause: null,
      startedAt: deps.now(),
      activeProductIds: new Set(),
    };
    startSegment(run);
    return { ok: true };
  }

  /** "Dừng": no new image or batch; the file being written finishes first. */
  function stop() {
    if (run?.state !== 'running') return;
    run.stopRequested = true;
    run.state = 'stopping';
    run.controller.abort();
    emitNow();
  }

  /** "Tiếp tục phần còn lại": same configuration, only unfinished images. */
  function resume() {
    if (!run || isLocked() || picking || granting || renaming || disposed) return { ok: false, reason: 'busy' };
    if (run.pause?.until && run.pause.until > deps.now()) return { ok: false, reason: 'wait', until: run.pause.until };
    // Folders blocked by permission/drive problems are checked again by the loop.
    for (const id of run.productIds) {
      const product = products.get(id);
      if (product?.blocked) products.set(id, { ...product, blocked: null });
    }
    startSegment(run);
    return { ok: true };
  }

  /** "Thử lại ảnh lỗi": AI names already received are reused; files are rendered again from the originals. */
  function retryErrors() {
    if (!run || isLocked() || picking || granting || renaming || disposed) return { ok: false, reason: 'busy' };
    if (run.mode === 'multi_store') {
      for (const sr of run.storeRuns) {
        for (const [key, item] of sr.items) {
          if (item.status === 'error' && item.errorCode !== 'source_changed') {
            setStoreItem(sr, key, { status: 'queued', errorCode: null, errorMessage: null });
          }
        }
      }
      return resume();
    }
    for (const id of run.productIds) {
      const product = products.get(id);
      if (!product) continue;
      for (const image of imagesOf(product)) {
        if (image.status === 'error' && image.errorCode !== 'source_changed') {
          images.set(image.id, { ...image, status: 'queued', errorCode: null, errorMessage: null });
        }
      }
    }
    return resume();
  }

  function dismissNotice(id) {
    notices = notices.filter((notice) => notice.id !== id);
    emitNow();
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot() {
      snapshot ??= buildSnapshot();
      return snapshot;
    },
    setEngine(engine) {
      deps.engine = engine;
    },
    setCallbacks({ onSegmentEnd, onAccessRejected }) {
      deps.onSegmentEnd = onSegmentEnd;
      deps.onAccessRejected = onAccessRejected;
    },
    mount() {
      disposed = false;
    },
    /** Page left: abort, ignore late answers, write nothing new. */
    dispose() {
      disposed = true;
      run?.controller?.abort();
    },
    /** Resolves when the current loop has ended (tests, unmount). */
    idle: () => run?.loop ?? Promise.resolve(),
    setStores,
    setTargetStoreIds,
    selectMissingForStores,
    getResultRootForStore,
    getIndexData: () => indexData,
    readSavedImageFile,
    markProductStoreVerified,
    renameSavedFile,
    batchRenameSavedFiles,
    addProductFolder,
    addDroppedFolders,
    addParentFolder,
    setResultRoot,
    chooseResultRoot,
    requestResultPermission,
    removeProduct,
    clearProducts,
    setSelected,
    setAllSelected,
    selectUnprocessed,
    refreshResultStatus: () => syncResultStates(),
    requestPermission,
    requestAllPermissions,
    refreshPermissions,
    rescanProduct,
    applyFolderNames,
    start,
    stop,
    resume,
    retryErrors,
    dismissNotice,
  };
}

/**
 * React binding: one runner per page, snapshots through useSyncExternalStore.
 * @param {{ engine: object | null, onSegmentEnd?: Function, onAccessRejected?: Function }} options
 */
export function useWatermarkAutoProcessor({ engine, onSegmentEnd, onAccessRejected }) {
  const [runner] = useState(() => createAutoRunner());
  const callbacksRef = useRef({ onSegmentEnd, onAccessRejected });

  useEffect(() => {
    callbacksRef.current = { onSegmentEnd, onAccessRejected };
  }, [onSegmentEnd, onAccessRejected]);

  useEffect(() => {
    runner.setCallbacks({
      onSegmentEnd: (summary) => callbacksRef.current.onSegmentEnd?.(summary),
      onAccessRejected: (code) => callbacksRef.current.onAccessRejected?.(code),
    });
  }, [runner]);

  useEffect(() => {
    runner.setEngine(engine);
  }, [runner, engine]);

  useEffect(() => {
    runner.mount();
    return () => runner.dispose();
  }, [runner]);

  const snapshot = useSyncExternalStore(runner.subscribe, runner.getSnapshot, runner.getSnapshot);
  return { snapshot, runner };
}
