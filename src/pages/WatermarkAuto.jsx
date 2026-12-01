import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import LogoUploader from '../components/watermark/LogoUploader';
import WatermarkControls from '../components/watermark/WatermarkControls';
import WatermarkLivePreview from '../components/watermark/WatermarkLivePreview';
import ImageLightbox from '../components/watermark/ImageLightbox';
import ProductFolderPicker from '../components/watermark/auto/ProductFolderPicker.jsx';
import FolderNamingDialog from '../components/watermark/auto/FolderNamingDialog.jsx';
import AutoProcessingProgress from '../components/watermark/auto/AutoProcessingProgress.jsx';
import StoreManagerPanel from '../components/watermark/auto/StoreManagerPanel.jsx';
import SavedProductsInspector from '../components/watermark/auto/SavedProductsInspector.jsx';
import AgentNamingPanel from '../components/watermark/auto/AgentNamingPanel.jsx';
import { useAuth } from '../hooks/useAuth.js';
import { useAiNamingAccess } from '../hooks/useAiNamingAccess.js';
import { useWatermarkAutoProcessor } from '../hooks/useWatermarkAutoProcessor.js';
import {
  clearStoreResultRoot,
  loadStoreResultRoot,
  loadWatermarkOptions,
  saveStoreResultRoot,
  saveWatermarkOptions,
} from '../hooks/useIndexedDB.js';
import { createWatermarkEngine } from '../utils/watermarkEngine.js';
import { DEFAULT_OPTIONS, mergeWatermarkOptions } from '../utils/watermarkOptions.js';
import {
  DEFAULT_IMAGE_NAME_MODEL,
  DEFAULT_IMAGE_NAME_PROMPT,
  IMAGE_NAME_LIMITS,
  IMAGE_NAME_MODELS,
  loadSavedImageNamePrompt,
  saveImageNamePrompt,
} from '../utils/aiImageNaming.js';
import { describeAiNamingAccess } from '../utils/aiNamingAccess.js';
import { AI_NAMING_ERRORS } from '../services/imageNameService.js';
import {
  REPORT_CSV_HEADER,
  buildReportRows,
  describeRunSummary,
  reportRowsToCsvRows,
  reportToText,
} from '../utils/watermarkAutoNaming.js';
import {
  MULTI_STORE_CSV_HEADER,
  multiStoreItemsToCsvRows,
  multiStoreItemsToText,
} from '../utils/watermarkAutoStores.js';
import {
  prepareSavedBatchRenames,
  resolveImportedImageNames,
} from '../utils/watermarkAutoAgentNaming.js';
import { createThumbnailBlob } from '../utils/imageThumbnail.js';
import {
  deleteWatermarkStore,
  listWatermarkStores,
  resolveStoreLogoObjectUrl,
  saveWatermarkStore,
} from '../services/watermarkStoreService.js';
import { getWritePermission, isResultFolderName, pickDirectory } from '../utils/productFolderAccess.js';
import { downloadCsv } from '../utils/csv.js';
import { getUserDisplayName } from '../utils/userProfile.js';
import { getOrCreateWatermarkVisitorId } from '../utils/watermarkVisitor.js';
import { createWatermarkImageCount } from '../services/watermarkImageCountService.js';
import { trackUsageEvent, trackUsageEvents } from '../services/usageTelemetryService.js';
import { buildApplyEvents, buildCreateEvent, buildDownloadEvent, createSubject } from '../utils/usageEvents.js';
import '../styles/Watermark.css';
import '../styles/WatermarkAuto.css';

const SOURCE_PAGE = 'watermark/auto';
const OUTPUT_SIZE_KEY = 'watermark_auto_output_size';
const SELECTED_STORES_KEY = 'watermark_auto_selected_stores';
const OUTPUT_SIZES = [
  { id: '800x600', label: '800 × 600 px' },
  { id: 'original', label: 'Kích thước gốc' },
];
const AI_PAUSE_CODES_WITH_ACCESS_CHECK = new Set([AI_NAMING_ERRORS.accessDenied, AI_NAMING_ERRORS.modelDenied, AI_NAMING_ERRORS.accessCheckFailed]);

const SUPPORT_MESSAGES = {
  insecure: 'Trang cần mở qua HTTPS (hoặc localhost) thì trình duyệt mới cho lưu thẳng vào thư mục.',
  no_picker: 'Trình duyệt này chưa hỗ trợ chọn và ghi thư mục trực tiếp. Hãy mở trang bằng Chrome hoặc Edge trên máy tính.',
};

const START_ERRORS = {
  busy: 'Đang có thao tác khác, vui lòng đợi.',
  engine: 'Bộ xử lý ảnh chưa sẵn sàng. Hãy thử lại sau giây lát.',
  no_images: 'Chưa chọn sản phẩm nào có ảnh hợp lệ.',
  result_root: 'Chọn nơi lưu Result trước khi bắt đầu.',
  result_permission: 'Cần cấp quyền ghi vào nơi lưu Result.',
  store_logo: 'Một cửa hàng đang chọn chưa có logo. Quản trị viên hãy tải logo cho cửa hàng đó trước khi chạy.',
  all_processed: 'Mọi ảnh của các sản phẩm & cửa hàng đang chọn đã được lưu sẵn. Tắt “Bỏ qua ảnh đã có sẵn” nếu bạn muốn xuất lại.',
  auth: 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại rồi chọn lại thư mục.',
};

function loadOutputSize() {
  try {
    const saved = localStorage.getItem(OUTPUT_SIZE_KEY);
    if (OUTPUT_SIZES.some((size) => size.id === saved)) return saved;
  } catch {
    // Default below.
  }
  return '800x600';
}

function loadSavedStoreSelection() {
  try {
    const raw = localStorage.getItem(SELECTED_STORES_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) return parsed.filter((id) => typeof id === 'string');
  } catch {
    // Ignore storage issues.
  }
  return [];
}

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function useTicker(active) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

export default function WatermarkAuto() {
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const aiAccess = useAiNamingAccess();
  const isAdmin = profile?.role === 'admin' && profile?.status !== 'suspended';

  const [engine, setEngine] = useState(null);
  const [logoUrl, setLogoUrl] = useState(null);
  const [logoName, setLogoName] = useState(null);
  const [logoState, setLogoState] = useState({ version: 0, ready: false });
  const [zoomLogo, setZoomLogo] = useState(null);
  const [options, setOptions] = useState(DEFAULT_OPTIONS);
  const [optionsHydrated, setOptionsHydrated] = useState(false);
  const [outputSize, setOutputSize] = useState(loadOutputSize);
  const [model, setModel] = useState(DEFAULT_IMAGE_NAME_MODEL);
  const [prompt, setPrompt] = useState(loadSavedImageNamePrompt);
  const [previewProductId, setPreviewProductId] = useState(null);
  const [startError, setStartError] = useState(null);
  const [starting, setStarting] = useState(false);
  const [folderExcelBusy, setFolderExcelBusy] = useState(false);
  const [folderExcelMessage, setFolderExcelMessage] = useState(null);
  const [folderNamingOpen, setFolderNamingOpen] = useState(false);
  const [folderNamingStatus, setFolderNamingStatus] = useState(null);
  const [namingScope, setNamingScope] = useState('selected');
  const folderNamingTrigger = useRef(null);
  const [visitorId] = useState(() => getOrCreateWatermarkVisitorId());
  const userId = user?.id ?? null;
  const namingStatus = folderNamingStatus?.userId === userId ? folderNamingStatus : null;
  const folderNamingBusy = Boolean(namingStatus?.busy);

  // Team stores state
  const [stores, setStores] = useState([]);
  const [storesLoading, setStoresLoading] = useState(true);
  const [storesError, setStoresError] = useState(null);
  const [storesSchemaMissing, setStoresSchemaMissing] = useState(false);
  const [manualOverride, setManualOverride] = useState(false);
  const [selectedStoreIds, setSelectedStoreIds] = useState(loadSavedStoreSelection);
  const [previewStoreId, setPreviewStoreId] = useState(null);
  const [onlyMissingImages, setOnlyMissingImages] = useState(true);
  const [customRoots, setCustomRoots] = useState(() => new Map());
  const storeLogoUrlsRef = useRef(new Map());

  // External Agent / Excel naming mode (0 API calls) & Saved batch Excel rename
  const [namingSource, setNamingSource] = useState('api');
  const [importedRows, setImportedRows] = useState(null);
  const [importedSourceLabel, setImportedSourceLabel] = useState('');
  const [allowFallbackForMissing, setAllowFallbackForMissing] = useState(false);
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentZipProgress, setAgentZipProgress] = useState(null);
  const [agentError, setAgentError] = useState(null);
  const [savedBatchBusy, setSavedBatchBusy] = useState(false);
  const [savedBatchError, setSavedBatchError] = useState(null);

  // Fixed when a run starts, so its events stay with that account.
  const runContextRef = useRef(null);

  const activeStores = useMemo(() => stores.filter((store) => store.isActive !== false), [stores]);
  const useStoreMode = activeStores.length > 0 && !manualOverride;

  // Clean up cached store logo object URLs on unmount.
  useEffect(() => () => {
    for (const entry of storeLogoUrlsRef.current.values()) {
      if (entry?.revoke && entry.url) URL.revokeObjectURL(entry.url);
    }
    storeLogoUrlsRef.current.clear();
  }, []);

  const fetchStores = useCallback(async () => {
    setStoresLoading(true);
    setStoresError(null);
    const result = await listWatermarkStores();
    setStores(result.data);
    setStoresError(result.error);
    setStoresSchemaMissing(Boolean(result.schemaMissing));
    setStoresLoading(false);
  }, []);

  useEffect(() => {
    void fetchStores();
  }, [fetchStores]);

  // Restore any per-store custom output root handles saved in IndexedDB.
  useEffect(() => {
    if (!activeStores.length) return undefined;
    let active = true;
    Promise.all(activeStores.map(async (store) => [store.id, await loadStoreResultRoot(store.id).catch(() => null)]))
      .then((entries) => {
        if (!active) return;
        const map = new Map();
        for (const [id, handle] of entries) {
          if (handle) map.set(id, handle);
        }
        if (map.size) setCustomRoots(map);
      });
    return () => { active = false; };
  }, [activeStores]);

  // Keep selectedStoreIds and previewStoreId valid when stores load/change.
  useEffect(() => {
    if (!activeStores.length) return;
    const validIds = new Set(activeStores.map((store) => store.id));
    setSelectedStoreIds((current) => {
      const kept = current.filter((id) => validIds.has(id));
      return kept.length ? kept : [activeStores[0].id];
    });
    setPreviewStoreId((current) => (current && validIds.has(current) ? current : activeStores[0].id));
  }, [activeStores]);

  useEffect(() => {
    try {
      localStorage.setItem(SELECTED_STORES_KEY, JSON.stringify(selectedStoreIds));
    } catch {
      // Ignore storage failures.
    }
  }, [selectedStoreIds]);

  const selectedStores = useMemo(
    () => activeStores.filter((store) => selectedStoreIds.includes(store.id)),
    [activeStores, selectedStoreIds],
  );
  const previewStore = useMemo(
    () => activeStores.find((store) => store.id === previewStoreId) ?? selectedStores[0] ?? activeStores[0] ?? null,
    [activeStores, previewStoreId, selectedStores],
  );

  // Statistics per finished segment (start / resume / retry), same semantics as /watermark:
  // "created" = rendered for the first time, "download" = written to Result with close() done.
  const handleSegmentEnd = useCallback(({ imageBatchId, config, segment }) => {
    const context = runContextRef.current;
    if (!context) return;
    const { subject } = context;
    const { create, write } = segment;

    if (create.requested > 0) {
      trackUsageEvent(buildCreateEvent({
        subject,
        imageBatchId,
        requested: create.requested,
        succeeded: create.succeeded,
        failed: create.failed,
        skipped: 0,
        cancelled: create.requested - create.succeeded - create.failed,
        aborted: segment.aborted,
        durationMs: segment.durationMs,
        sourcePage: SOURCE_PAGE,
      }));
    }
    if (write.requested > 0) {
      const notDelivered = write.written < write.requested;
      trackUsageEvent(buildDownloadEvent({
        subject,
        imageBatchId,
        method: 'direct',
        imageSize: config.outputSize === '800x600' ? '800x600' : 'original',
        requested: write.requested,
        outcome: {
          prepared: write.attempted,
          delivered: write.written,
          outputFiles: write.written,
          delivery: 'file_written',
          cancelled: segment.aborted,
          error: !segment.aborted && notDelivered ? { stage: write.failed ? 'write' : 'prepare' } : null,
          stage: write.failed ? 'write' : 'prepare',
        },
        durationMs: segment.durationMs,
        sourcePage: SOURCE_PAGE,
      }));
    }
    if (segment.applied.size) {
      trackUsageEvents(buildApplyEvents({
        subject,
        imageBatchId,
        sourcePage: SOURCE_PAGE,
        groups: [...segment.applied].map(([aiRunId, count]) => ({ aiRunId, applied: count, aiUnchanged: count, edited: 0 })),
      }));
    }
    if (create.succeeded > 0 && context.visitorId) {
      void createWatermarkImageCount({
        userId: context.userId,
        visitorId: context.visitorId,
        displayName: context.displayName,
        userColor: context.accentColor,
        imageCount: create.succeeded,
        sourcePage: SOURCE_PAGE,
      }).catch(() => {});
    }
  }, []);

  const { snapshot, runner } = useWatermarkAutoProcessor({
    engine,
    onSegmentEnd: handleSegmentEnd,
    onAccessRejected: aiAccess.reportRejection,
  });
  const {
    products,
    run,
    notices,
    picking,
    granting,
    renaming,
    support,
    resultRootName,
    resultPermission,
    customRootNames,
    legacyResultCount,
    savedItems,
  } = snapshot;
  const locked = run?.state === 'running' || run?.state === 'stopping';
  const now = useTicker(Boolean(run?.pause?.until));

  // Sync active stores & custom roots into runner so matrix + Result detection stay live.
  useEffect(() => {
    runner.setStores(useStoreMode ? activeStores : [], customRoots);
  }, [runner, useStoreMode, activeStores, customRoots]);

  useEffect(() => {
    if (useStoreMode) runner.setTargetStoreIds(selectedStoreIds);
  }, [runner, useStoreMode, selectedStoreIds]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const nextEngine = createWatermarkEngine();
    setEngine(nextEngine);
    return () => nextEngine.dispose();
  }, []);

  const resolveCachedStoreLogo = useCallback(async (store) => {
    if (!store?.logoUrl && !store?.logoPath) return null;
    const key = `${store.id}:${store.logoPath || store.logoUrl}`;
    const existing = storeLogoUrlsRef.current.get(key);
    if (existing?.url) return existing.url;
    const resolved = await resolveStoreLogoObjectUrl(store);
    if (resolved?.url) {
      storeLogoUrlsRef.current.set(key, resolved);
      return resolved.url;
    }
    return null;
  }, []);

  // Load logo into engine for live preview (either active preview store or manual logo).
  useEffect(() => {
    if (!engine || locked) return undefined;
    let active = true;
    if (useStoreMode) {
      if (!previewStore || (!previewStore.logoUrl && !previewStore.logoPath)) {
        engine.setLogo(null).catch(() => {});
        setLogoState((state) => ({ version: state.version + 1, ready: false }));
        return undefined;
      }
      resolveCachedStoreLogo(previewStore)
        .then((resolvedUrl) => engine.setLogo(resolvedUrl).then(() => resolvedUrl))
        .then((resolvedUrl) => {
          if (active) setLogoState((state) => ({ version: state.version + 1, ready: Boolean(resolvedUrl) }));
        })
        .catch(() => {
          if (active) setLogoState((state) => ({ version: state.version + 1, ready: false }));
        });
      return () => { active = false; };
    }

    engine.setLogo(logoUrl)
      .then(() => { if (active) setLogoState((state) => ({ version: state.version + 1, ready: Boolean(logoUrl) })); })
      .catch(() => {
        if (!active) return;
        setLogoState((state) => ({ version: state.version + 1, ready: false }));
        toast.error('Không thể đọc logo. Hãy chọn một file ảnh hợp lệ.');
      });
    return () => { active = false; };
  }, [engine, locked, useStoreMode, previewStore, logoUrl, resolveCachedStoreLogo]);

  const handleLogoChange = useCallback((url, name) => {
    setLogoUrl(url);
    setLogoName(name);
  }, []);

  useEffect(() => {
    document.body.classList.add('wm-watermark-theme');
    return () => document.body.classList.remove('wm-watermark-theme');
  }, []);

  // The same saved watermark settings as /watermark.
  useEffect(() => {
    let isActive = true;
    loadWatermarkOptions()
      .then((saved) => { if (isActive && saved) setOptions(mergeWatermarkOptions(saved)); })
      .catch(() => {})
      .finally(() => { if (isActive) setOptionsHydrated(true); });
    return () => { isActive = false; };
  }, []);

  useEffect(() => {
    if (!optionsHydrated) return undefined;
    const timer = window.setTimeout(() => {
      saveWatermarkOptions(options).catch(() => {});
    }, 350);
    return () => window.clearTimeout(timer);
  }, [options, optionsHydrated]);

  useEffect(() => { saveImageNamePrompt(prompt); }, [prompt]);

  useEffect(() => {
    try {
      localStorage.setItem(OUTPUT_SIZE_KEY, outputSize);
    } catch {
      // Not remembered; the run still uses the chosen size.
    }
  }, [outputSize]);

  // Leaving with a run in progress: the browser asks first.
  useEffect(() => {
    if (!locked) return undefined;
    const warn = (event) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [locked]);

  const availableModels = IMAGE_NAME_MODELS.filter(({ id }) => aiAccess.models.includes(id));
  const selectedModel = availableModels.some(({ id }) => id === model) ? model : availableModels[0]?.id ?? '';
  const selectedProducts = products.filter((product) => product.selected);
  const namingProducts = useMemo(
    () => (namingScope === 'selected' && selectedProducts.length > 0 ? selectedProducts : products),
    [namingScope, selectedProducts, products],
  );
  const selectedImageCount = selectedProducts.reduce((sum, product) => sum + product.imageIds.length, 0);
  const missingPermission = selectedProducts.filter((product) => product.permission !== 'granted');
  const runProducts = run ? products.filter((product) => run.productIds.includes(product.id)) : [];

  const previewCandidates = products.filter((product) => product.images.length > 0);
  const previewProduct = previewCandidates.find((product) => product.id === previewProductId) ?? previewCandidates[0] ?? null;
  const previewImages = useMemo(() => (previewProduct?.images ?? []).map((image) => ({
    id: image.id,
    name: image.sourceName,
    getFile: () => image.handle.getFile(),
  })), [previewProduct?.images]);

  const accessCopy = aiAccess.status === 'allowed' ? null : describeAiNamingAccess(aiAccess.status, aiAccess.error);

  const importedResult = useMemo(() => {
    if (!importedRows) return null;
    try {
      return {
        ...resolveImportedImageNames({
          rows: importedRows,
          products,
          stores: useStoreMode ? selectedStores : [],
        }),
        sourceLabel: importedSourceLabel,
      };
    } catch {
      return null;
    }
  }, [importedRows, importedSourceLabel, products, useStoreMode, selectedStores]);

  const storesMissingLogo = useStoreMode ? selectedStores.filter((store) => !store.logoUrl && !store.logoPath) : [];
  const storesMissingRoot = useStoreMode
    ? selectedStores.filter((store) => !customRoots.get(store.id) && !resultRootName)
    : [];

  const blockers = [];
  if (!support.supported) blockers.push('Trình duyệt chưa hỗ trợ lưu trực tiếp vào thư mục.');
  if (useStoreMode && !selectedStores.length) blockers.push('Chọn ít nhất một cửa hàng để xử lý.');
  if (storesMissingLogo.length) blockers.push(`Cửa hàng chưa có logo: ${storesMissingLogo.map((s) => s.name).join(', ')}.`);
  if (!selectedImageCount) blockers.push('Chọn ít nhất một sản phẩm có ảnh hợp lệ.');
  if (useStoreMode) {
    if (storesMissingRoot.length) blockers.push('Chọn nơi lưu Result chung (hoặc thư mục riêng cho từng cửa hàng đang chọn).');
    else if (resultRootName && resultPermission && resultPermission !== 'granted' && selectedStores.some((s) => !customRoots.get(s.id))) {
      blockers.push('Cần cấp quyền ghi vào nơi lưu Result.');
    }
  } else {
    if (!resultRootName) blockers.push('Chọn nơi lưu Result để gom ảnh theo sản phẩm.');
    else if (resultPermission && resultPermission !== 'granted') blockers.push('Cần cấp quyền ghi vào nơi lưu Result.');
    if (!logoState.ready) blockers.push('Chọn logo (bắt buộc với watermark tự động).');
  }
  if (missingPermission.length) blockers.push(`Cần cấp quyền ghi cho: ${missingPermission.map((product) => product.name).join(', ')}.`);

  if (namingSource === 'excel') {
    if (!importedResult || importedResult.matchedCount === 0) {
      blockers.push('Nhập file Excel tên ảnh (hoặc dán kết quả từ Agent) trước khi bắt đầu.');
    } else if (importedResult.missingEntries.length > 0 && !allowFallbackForMissing) {
      blockers.push(`Còn ${importedResult.missingEntries.length} ảnh đang chọn chưa có tên trong Excel (hãy bổ sung hoặc bật dùng tên dự phòng).`);
    }
  } else {
    if (aiAccess.status === 'loading') blockers.push('Đang kiểm tra quyền Đặt tên AI…');
    else if (aiAccess.status !== 'allowed') blockers.push(accessCopy?.message || 'Tài khoản chưa được dùng Đặt tên AI.');
    else if (!selectedModel) blockers.push('Chưa có model AI được cấp quyền.');
    if (prompt.length > IMAGE_NAME_LIMITS.maxPromptLength) blockers.push(`Prompt tối đa ${IMAGE_NAME_LIMITS.maxPromptLength} ký tự.`);
  }

  if (!engine || !optionsHydrated) blockers.push('Đang chuẩn bị bộ xử lý ảnh…');
  if (folderNamingBusy && !folderNamingOpen) blockers.push('Đang xử lý bản nháp tên folder. Mở hộp thoại để xem tiến độ hoặc tạm dừng.');
  const canStart = blockers.length === 0 && !locked && !picking && !granting && !renaming && !starting && !folderExcelBusy && !folderNamingOpen && !agentBusy && !savedBatchBusy;

  const handleSaveStore = async (normalized, meta) => {
    const result = await saveWatermarkStore(normalized, meta);
    if (result.error) return result;
    toast.success(meta.editingId ? `Đã cập nhật cửa hàng “${result.data.name}”.` : `Đã thêm cửa hàng “${result.data.name}”.`);
    setStores((current) => {
      const exists = current.some((item) => item.id === result.data.id);
      if (exists) return current.map((item) => (item.id === result.data.id ? result.data : item));
      return [...current, result.data];
    });
    if (!meta.editingId) {
      setSelectedStoreIds((current) => (current.includes(result.data.id) ? current : [...current, result.data.id]));
      setPreviewStoreId(result.data.id);
    }
    return result;
  };

  const handleDeleteStore = async (store) => {
    const result = await deleteWatermarkStore(store);
    if (result.error) {
      toast.error(result.error);
      return;
    }
    toast.success(`Đã xóa cửa hàng “${store.name}”.`);
    setStores((current) => current.filter((item) => item.id !== store.id));
    setSelectedStoreIds((current) => current.filter((id) => id !== store.id));
    setCustomRoots((current) => {
      const next = new Map(current);
      next.delete(store.id);
      return next;
    });
    void clearStoreResultRoot(store.id).catch(() => {});
  };

  const handleChooseCustomRoot = async (storeId) => {
    try {
      const handle = await pickDirectory();
      if (!handle) return;
      if (isResultFolderName(handle.name)) {
        toast.error('Hãy chọn thư mục chứa Result; công cụ sẽ tự tạo Result bên trong thư mục đó.');
        return;
      }
      const perm = await getWritePermission(handle, { request: true });
      if (perm !== 'granted') {
        toast.warning('Chưa được cấp quyền ghi vào thư mục vừa chọn.');
        return;
      }
      setCustomRoots((current) => {
        const next = new Map(current);
        next.set(storeId, handle);
        return next;
      });
      void saveStoreResultRoot(storeId, handle).catch(() => {});
      toast.success(`Đã đặt thư mục lưu riêng: ${handle.name}`);
    } catch (error) {
      toast.error(error?.message || 'Không chọn được thư mục.');
    }
  };

  const handleClearCustomRoot = (storeId) => {
    setCustomRoots((current) => {
      const next = new Map(current);
      next.delete(storeId);
      return next;
    });
    void clearStoreResultRoot(storeId).catch(() => {});
  };

  const handleExportFolderNames = async () => {
    setFolderExcelBusy(true);
    setFolderExcelMessage(null);
    try {
      const { exportFolderNamesToExcel } = await import('../utils/watermarkAutoFolderExcel.js');
      exportFolderNamesToExcel(namingProducts);
    } catch (error) {
      setFolderExcelMessage(error.message || 'Không thể xuất Excel. Hãy thử lại.');
    } finally {
      setFolderExcelBusy(false);
    }
  };

  const applyFolderNames = async (rows) => {
    const result = await runner.applyFolderNames(rows);
    if (!result.changed) toast.info('Tên folder không có thay đổi.');
    setStartError(null);
    return result;
  };

  const handleImportFolderNames = async (file) => {
    setFolderExcelBusy(true);
    setFolderExcelMessage(null);
    try {
      const { parseFolderNameFile } = await import('../utils/watermarkAutoFolderExcel.js');
      await applyFolderNames(await parseFolderNameFile(file));
    } catch (error) {
      setFolderExcelMessage(error.message || 'Không thể nhập Excel. Hãy kiểm tra file và thử lại.');
    } finally {
      setFolderExcelBusy(false);
    }
  };

  const buildStoreTargets = useCallback(async (storesToRun) => {
    const targets = [];
    for (const store of storesToRun) {
      const resolvedLogoUrl = await resolveCachedStoreLogo(store);
      targets.push({
        store,
        logoUrl: resolvedLogoUrl,
        renderOptions: store.watermarkOptions,
        outputSize: store.outputSize || '800x600',
        model: selectedModel,
        prompt: (store.customPrompt && store.customPrompt.trim()) ? store.customPrompt : prompt,
        resultRoot: customRoots.get(store.id) || null,
      });
    }
    return targets;
  }, [resolveCachedStoreLogo, selectedModel, prompt, customRoots]);

  const handleStart = async () => {
    if (!canStart) return;
    setStartError(null);
    setStarting(true);
    runContextRef.current = {
      subject: createSubject(userId, visitorId),
      userId,
      visitorId,
      displayName: user ? getUserDisplayName(user, null) : null,
      accentColor: options.accentColor,
    };
    try {
      const externalNames = namingSource === 'excel' && importedResult
        ? { shared: importedResult.shared, byStore: importedResult.byStore }
        : null;
      let result;
      if (useStoreMode) {
        const storeTargets = await buildStoreTargets(selectedStores);
        result = await runner.start({
          storeTargets,
          onlyMissingImages,
          namingSource,
          externalNames,
        });
      } else {
        result = await runner.start({
          renderOptions: {
            size: options.size,
            opacity: options.opacity,
            margin: options.margin,
            tiled: options.tiled,
            logoPosition: options.logoPosition,
          },
          outputSize,
          model: selectedModel,
          prompt,
          namingSource,
          externalNames,
        });
      }
      if (!result.ok) {
        if (result.reason === 'permission') setStartError(`Chưa có quyền ghi cho: ${result.products.join(', ')}. Bấm “Cấp quyền” ở từng thư mục.`);
        else if (result.reason === 'product_name') setStartError(`Tên thư mục cần sửa trên máy rồi chọn lại: ${result.products.join(', ')}.`);
        else if (result.reason === 'store_logo' && result.storeName) setStartError(`Cửa hàng “${result.storeName}” chưa có logo hợp lệ.`);
        else if (result.reason === 'result_permission' && result.storeName) setStartError(`Cần cấp quyền ghi vào thư mục Result của cửa hàng “${result.storeName}”.`);
        else setStartError(START_ERRORS[result.reason] || 'Chưa bắt đầu được. Vui lòng thử lại.');
      }
    } finally {
      setStarting(false);
    }
  };

  const canRerunItem = useCallback((item) => {
    if (!item?.productId || !item?.sourceFingerprint) return false;
    const product = products.find((p) => p.id === item.productId);
    const store = activeStores.find((s) => s.id === item.storeId);
    return Boolean(product && store && (store.logoUrl || store.logoPath));
  }, [products, activeStores]);

  const handleRerunImage = async (item) => {
    const product = products.find((p) => p.id === item.productId);
    const store = activeStores.find((s) => s.id === item.storeId);
    if (!product || !store) return;
    const sourceImage = product.images.find((img) => `${img.sourceName.toLowerCase()}|${img.size}|${img.lastModified}` === item.sourceFingerprint);
    if (!sourceImage) {
      toast.warning('Không tìm thấy ảnh nguồn tương ứng trong danh sách hiện tại.');
      return;
    }
    setStarting(true);
    try {
      const storeTargets = await buildStoreTargets([store]);
      const result = await runner.start({
        storeTargets,
        onlyMissingImages: false,
        onlyProductIds: [product.id],
        onlyImageIds: [sourceImage.id],
      });
      if (!result.ok) {
        toast.error(START_ERRORS[result.reason] || 'Chưa chạy lại được ảnh này.');
      } else {
        toast.info(`Đang chạy lại ${item.sourceName} cho ${store.name}…`);
      }
    } finally {
      setStarting(false);
    }
  };

  const handleToggleVerify = async (payload) => {
    const result = await runner.markProductStoreVerified(payload);
    if (!result.ok) {
      toast.error(result.error || 'Không cập nhật được trạng thái duyệt.');
    } else {
      toast.success(payload.verified ? `Đã đánh dấu duyệt: ${payload.productName} (${payload.store.name})` : `Đã bỏ duyệt: ${payload.productName}`);
    }
  };

  const handleRenameSavedFile = async (item, newBaseName) => {
    const result = await runner.renameSavedFile({
      storeId: item.storeId,
      storeFolderCode: item.storeFolderCode,
      productFolderName: item.productFolderName,
      sourceFingerprint: item.sourceFingerprint,
      oldFileName: item.outputName,
      newBaseName,
    });
    if (result.ok) {
      toast.success(`Đã đổi tên thành ${result.fileName}`);
    }
  };

  // External Agent export/import handlers
  const handleExportAgentExcel = async ({ entries, multiStoreColumns }) => {
    setAgentBusy(true);
    setAgentError(null);
    try {
      const { exportAgentImageExcel } = await import('../utils/watermarkAutoAgentExcel.js');
      exportAgentImageExcel({
        entries,
        stores: useStoreMode ? selectedStores : [],
        multiStoreColumns,
      });
      toast.success(`Đã xuất Excel mẫu cho ${entries.length} ảnh.`);
    } catch (error) {
      setAgentError(error?.message || 'Không xuất được file Excel mẫu.');
    } finally {
      setAgentBusy(false);
    }
  };

  const handleExportAgentZip = async ({ entries, multiStoreColumns }) => {
    setAgentBusy(true);
    setAgentError(null);
    setAgentZipProgress({ current: 0, total: entries.length });
    try {
      const { exportAgentPackageZip } = await import('../utils/watermarkAutoAgentExcel.js');
      const result = await exportAgentPackageZip({
        products: selectedProducts,
        stores: useStoreMode ? selectedStores : [],
        indexData: runner.getIndexData(),
        userPrompt: prompt,
        multiStoreColumns,
        onlyMissingImages: useStoreMode ? onlyMissingImages : false,
        createPreviewBlob: async (file) => createThumbnailBlob(file, 512, 0.8),
        onProgress: (progress) => setAgentZipProgress(progress),
      });
      toast.success(`Đã tạo gói ZIP gửi Agent (${result.total} ảnh + Excel + Prompt).`);
    } catch (error) {
      setAgentError(error?.message || 'Không tạo được gói ZIP gửi Agent.');
    } finally {
      setAgentBusy(false);
      setAgentZipProgress(null);
    }
  };

  const handleCopyAgentPrompt = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Đã sao chép Prompt hướng dẫn gửi Agent.');
    } catch {
      toast.error('Không sao chép được Prompt. Hãy dùng gói ZIP (có sẵn file PROMPT_CHO_AGENT.md).');
    }
  };

  const handleImportAgentRows = (rows, sourceLabel) => {
    setAgentError(null);
    try {
      const resolved = resolveImportedImageNames({
        rows,
        products,
        stores: useStoreMode ? selectedStores : [],
      });
      setImportedRows(rows);
      setImportedSourceLabel(sourceLabel);
      setStartError(null);
      if (resolved.matchedCount === 0) {
        setAgentError('Không khớp được ảnh nào với danh sách hiện tại. Hãy kiểm tra lại file Excel đã xuất từ đúng bộ thư mục này.');
      } else {
        toast.success(`Đã nạp tên cho ${resolved.selectedCovered}/${resolved.selectedTotal} ảnh đang chọn.`);
      }
    } catch (error) {
      setAgentError(error?.message || 'Không nạp được danh sách tên ảnh.');
    }
  };

  const handleExportSavedRenameExcel = async (itemsToExport) => {
    setSavedBatchBusy(true);
    setSavedBatchError(null);
    try {
      const { exportSavedRenameExcel } = await import('../utils/watermarkAutoAgentExcel.js');
      exportSavedRenameExcel(itemsToExport);
      toast.success(`Đã xuất Excel đổi tên hàng loạt (${itemsToExport.length} ảnh đã lưu).`);
    } catch (error) {
      setSavedBatchError(error?.message || 'Không xuất được file Excel.');
    } finally {
      setSavedBatchBusy(false);
    }
  };

  const handleImportSavedRenameExcel = async (file) => {
    setSavedBatchBusy(true);
    setSavedBatchError(null);
    try {
      const { parseSavedRenameExcelFile } = await import('../utils/watermarkAutoAgentExcel.js');
      const rows = await parseSavedRenameExcelFile(file);
      const changes = prepareSavedBatchRenames(rows, savedItems);
      if (!changes.length) {
        toast.info('Không có tên file nào thay đổi trong Excel.');
        return;
      }
      const { renamed } = await runner.batchRenameSavedFiles(changes);
      toast.success(`Đã đổi tên hàng loạt ${renamed} ảnh trong Result.`);
    } catch (error) {
      setSavedBatchError(error?.message || 'Không nhập được Excel đổi tên hàng loạt.');
    } finally {
      setSavedBatchBusy(false);
    }
  };

  const rootNameByStoreId = useMemo(() => {
    const map = new Map();
    for (const [id, name] of Object.entries(customRootNames || {})) {
      map.set(id, name);
    }
    return map;
  }, [customRootNames]);

  const reportRows = () => buildReportRows(runProducts);
  const summaryText = () => {
    if (!run) return '';
    if (run.mode === 'multi_store') {
      return `Đã lưu ${run.saved}/${run.total} ảnh qua ${run.totalStores} cửa hàng; tái sử dụng AI ${run.reusedAi} ảnh; ${run.errors} lỗi; ${run.review} cần kiểm tra.`;
    }
    return describeRunSummary(run);
  };

  const multiRunReportRows = () => {
    if (run?.mode !== 'multi_store') return [];
    return (run.storeProgress ?? []).flatMap((sp) => sp.products.flatMap((product) => product.images.map((image) => ({
      store: sp.storeName,
      product: product.name,
      folder: product.relativePath,
      source: image.sourceName,
      output: (image.status === 'saved' || image.status === 'skipped_existing') && image.outputName
        ? `${product.outputFolderPath}/${image.outputName}`
        : '',
      status: image.status,
      reusedAi: Boolean(image.reusedAi),
      needsReview: image.status === 'saved' && image.needsReview,
      error: image.status === 'error' ? image.errorMessage || '' : '',
    }))));
  };

  const formatMultiRunReportText = () => {
    const rows = multiRunReportRows();
    const lines = [summaryText(), ''];
    for (const row of rows) {
      const target = row.output || row.error || row.status;
      const flags = [
        row.reusedAi ? 'tái sử dụng AI' : null,
        row.needsReview ? 'cần kiểm tra' : null,
      ].filter(Boolean).join(', ');
      lines.push(`[${row.store}] ${row.folder}/${row.source} → ${target}${flags ? ` (${flags})` : ''}`);
    }
    return lines.join('\n');
  };

  const handleCopyReport = async () => {
    try {
      const content = run?.mode === 'multi_store'
        ? formatMultiRunReportText()
        : reportToText(reportRows(), summaryText());
      await navigator.clipboard.writeText(content);
      toast.success('Đã sao chép báo cáo.');
    } catch {
      toast.error('Không sao chép được. Hãy dùng “Tải CSV”.');
    }
  };

  const handleDownloadJson = () => {
    const report = run?.mode === 'multi_store'
      ? { createdAt: new Date().toISOString(), summary: summaryText(), images: multiRunReportRows() }
      : { createdAt: new Date().toISOString(), summary: summaryText(), outputSize: run?.config.outputSize, images: reportRows() };
    downloadBlob(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), `watermark-auto-${Date.now()}.json`);
  };

  const handleDownloadCsv = () => {
    if (run?.mode === 'multi_store') {
      const rows = multiRunReportRows();
      downloadCsv(
        ['Cửa hàng', ...REPORT_CSV_HEADER],
        rows.map((row) => [row.store, row.product, row.folder, row.source, row.output, row.status, row.needsReview ? 'Có' : '', row.error]),
        `watermark-auto-stores-${Date.now()}.csv`,
        { neutralizeFormulas: true },
      );
      return;
    }
    downloadCsv(REPORT_CSV_HEADER, reportRowsToCsvRows(reportRows()), `watermark-auto-${Date.now()}.csv`, { neutralizeFormulas: true });
  };

  const handleCopyMultiReport = async (itemsToExport) => {
    try {
      await navigator.clipboard.writeText(multiStoreItemsToText(itemsToExport, rootNameByStoreId, resultRootName));
      toast.success('Đã sao chép danh sách ảnh đa cửa hàng.');
    } catch {
      toast.error('Không sao chép được. Hãy dùng “Tải CSV đa cửa hàng”.');
    }
  };

  const handleDownloadMultiCsv = (itemsToExport) => {
    downloadCsv(
      MULTI_STORE_CSV_HEADER,
      multiStoreItemsToCsvRows(itemsToExport, rootNameByStoreId, resultRootName),
      `watermark-auto-kiem-tra-${Date.now()}.csv`,
      { neutralizeFormulas: true },
    );
  };

  const handleDownloadMultiJson = (itemsToExport) => {
    const payload = { createdAt: new Date().toISOString(), total: itemsToExport.length, items: itemsToExport };
    downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `watermark-auto-kiem-tra-${Date.now()}.json`);
  };

  const handleRequestLogin = () => navigate('/auth', { state: { from: '/tools/watermark/auto' } });

  const pauseCode = run?.pause?.code;
  const pauseActions = run?.state === 'paused' && (
    pauseCode === AI_NAMING_ERRORS.authRequired ? (
      <button type="button" className="wm-btn-outline wm-btn-small" onClick={handleRequestLogin}>Đăng nhập lại</button>
    ) : AI_PAUSE_CODES_WITH_ACCESS_CHECK.has(pauseCode) ? (
      <button type="button" className="wm-btn-outline wm-btn-small" onClick={aiAccess.refresh}>Kiểm tra lại quyền</button>
    ) : null
  );

  const previewWatermarkOptions = useStoreMode && previewStore
    ? { ...options, ...previewStore.watermarkOptions }
    : options;
  const previewOutputSize = useStoreMode && previewStore
    ? (previewStore.outputSize || '800x600')
    : outputSize;

  return (
    <>
      <Helmet>
        <title>Watermark tự động - Đóng logo và đặt tên ảnh theo thư mục</title>
      </Helmet>
      <div className="wm-page wma-page">
        <div className="wm-container">
          <nav className="wma-breadcrumb" aria-label="Điều hướng">
            <Link to="/tools/watermark">← Quay lại Watermark</Link>
          </nav>
          <header className="wm-workspace-heading">
            <h1>Watermark tự động</h1>
            <p>
              {useStoreMode
                ? 'Chọn cửa hàng & thư mục sản phẩm. Công cụ tự chèn đúng logo từng cửa hàng, đặt tên AI chống trùng lặp và lưu vào Result/<Cửa hàng>/<Tên sản phẩm>.'
                : 'Chọn thư mục sản phẩm. Công cụ tự chèn logo, đặt tên AI và lưu vào Result/Tên sản phẩm.'}
            </p>
          </header>

          {!support.supported && (
            <div className="wma-notice wma-notice--error wma-support" role="alert">
              <span>
                <strong>Chưa lưu trực tiếp được trên trình duyệt này.</strong> {SUPPORT_MESSAGES[support.reason]}
                {' '}Trang không tạo file ZIP thay thế, vì ZIP không tạo được thư mục Result trên máy.
              </span>
            </div>
          )}

          <div className="wma-steps">
            {(isAdmin || activeStores.length > 0 || storesSchemaMissing || storesError) && (
              <StoreManagerPanel
                stores={activeStores}
                loading={storesLoading}
                error={storesError}
                schemaMissing={storesSchemaMissing}
                isAdmin={isAdmin}
                locked={locked || starting || renaming || folderExcelBusy}
                supported={support.supported}
                useStoreMode={useStoreMode}
                selectedStoreIds={selectedStoreIds}
                previewStoreId={previewStore?.id ?? null}
                customRootNames={customRootNames}
                resultRootName={resultRootName}
                onToggleStoreMode={(enabled) => setManualOverride(!enabled)}
                onToggleStoreTarget={(storeId, checked) => {
                  setSelectedStoreIds((current) => (
                    checked
                      ? (current.includes(storeId) ? current : [...current, storeId])
                      : current.filter((id) => id !== storeId)
                  ));
                }}
                onSelectAllStores={(all) => setSelectedStoreIds(all ? activeStores.map((s) => s.id) : [])}
                onPreviewStore={(storeId) => setPreviewStoreId(storeId)}
                onChooseCustomRoot={handleChooseCustomRoot}
                onClearCustomRoot={handleClearCustomRoot}
                onSaveStore={handleSaveStore}
                onDeleteStore={handleDeleteStore}
                onRefreshStores={fetchStores}
              />
            )}

            <ProductFolderPicker
              products={products}
              stores={useStoreMode ? activeStores : []}
              selectedStoreIds={useStoreMode ? selectedStoreIds : []}
              onlyMissingImages={onlyMissingImages}
              onOnlyMissingImagesChange={setOnlyMissingImages}
              legacyResultCount={legacyResultCount}
              notices={notices}
              picking={picking}
              granting={granting}
              renaming={renaming}
              locked={locked || starting || folderExcelBusy || folderNamingOpen}
              excelBusy={folderExcelBusy}
              excelError={folderExcelMessage}
              namingStatus={namingStatus}
              namingScope={namingScope}
              onNamingScopeChange={setNamingScope}
              onExportFolderNames={handleExportFolderNames}
              onImportFolderNames={handleImportFolderNames}
              onSuggestFolderNames={(event) => {
                folderNamingTrigger.current = event.currentTarget;
                setFolderExcelMessage(null);
                setFolderNamingOpen(true);
              }}
              supported={support.supported}
              onAddProduct={() => runner.addProductFolder()}
              onDropFolders={(dataTransfer) => runner.addDroppedFolders(dataTransfer)}
              onAddParent={() => runner.addParentFolder()}
              onClear={() => runner.clearProducts()}
              onRemove={(id) => runner.removeProduct(id)}
              onToggle={(id, selected) => runner.setSelected(id, selected)}
              onToggleAll={(selected) => runner.setAllSelected(selected)}
              onSelectUnprocessed={() => (useStoreMode ? runner.selectMissingForStores(selectedStoreIds) : runner.selectUnprocessed())}
              onRequestPermission={(id) => runner.requestPermission(id)}
              onRequestAllPermissions={() => runner.requestAllPermissions()}
              onRescan={(id) => runner.rescanProduct(id)}
              onDismissNotice={(id) => runner.dismissNotice(id)}
            />

            <section className="wm-card wma-step" aria-labelledby="wma-step-config">
              <header className="wma-step-head">
                <span className="wma-step-num" aria-hidden="true">2</span>
                <div>
                  <h2 id="wma-step-config">{useStoreMode ? 'Cấu hình AI & Nơi lưu Result' : 'Cấu hình chung'}</h2>
                  <p>
                    {useStoreMode
                      ? `Logo, vị trí watermark và kích thước ảnh tự áp dụng theo từng hồ sơ cửa hàng đã chọn.${locked ? ' Đang chạy: cấu hình đã được khóa.' : ''}`
                      : `Áp dụng cho mọi sản phẩm của lượt chạy.${locked ? ' Đang chạy: cấu hình đã được khóa.' : ''}`}
                  </p>
                </div>
              </header>

              <div className={`wma-config${useStoreMode ? ' is-store-mode' : ''}`} inert={locked || renaming || folderExcelBusy || undefined}>
                {!useStoreMode && (
                  <div className="wma-config-col">
                    <LogoUploader logoUrl={logoUrl} logoName={logoName} onLogoChange={handleLogoChange} onImagePreview={setZoomLogo} />
                    <div inert={!optionsHydrated || undefined}>
                      <WatermarkControls options={options} onChange={setOptions} showFileName={false} />
                    </div>
                  </div>
                )}

                <div className="wma-config-col">
                  {!useStoreMode && (
                    <label className="wma-field">
                      <span className="wm-section-label">Kích thước ảnh xuất</span>
                      <select className="wm-input" value={outputSize} onChange={(event) => setOutputSize(event.target.value)}>
                        {OUTPUT_SIZES.map((size) => <option key={size.id} value={size.id}>{size.label}</option>)}
                      </select>
                      <small className="wm-muted-text">Ảnh xuất dạng JPG. 800 × 600 giữ tỷ lệ và thêm nền trắng khi cần.</small>
                    </label>
                  )}

                  <AgentNamingPanel
                    namingSource={namingSource}
                    onNamingSourceChange={(next) => {
                      setNamingSource(next);
                      setStartError(null);
                    }}
                    products={products}
                    stores={useStoreMode ? selectedStores : []}
                    indexData={runner.getIndexData()}
                    onlyMissingImages={useStoreMode ? onlyMissingImages : false}
                    userPrompt={prompt}
                    locked={locked || renaming || folderExcelBusy}
                    importedResult={importedResult}
                    allowFallbackForMissing={allowFallbackForMissing}
                    onAllowFallbackChange={setAllowFallbackForMissing}
                    onImportRows={handleImportAgentRows}
                    onClearImported={() => {
                      setImportedRows(null);
                      setImportedSourceLabel('');
                      setAgentError(null);
                    }}
                    onExportExcel={handleExportAgentExcel}
                    onExportZip={handleExportAgentZip}
                    onCopyPrompt={handleCopyAgentPrompt}
                    busy={agentBusy}
                    zipProgress={agentZipProgress}
                    error={agentError}
                  />

                  {namingSource === 'api' && (
                    <>
                      <label className="wma-field">
                        <span className="wm-section-label">Model AI</span>
                        <select
                          className="wm-input"
                          value={selectedModel}
                          onChange={(event) => setModel(event.target.value)}
                          disabled={aiAccess.status !== 'allowed'}
                        >
                          {!availableModels.length && <option value="">Chưa có model được cấp quyền</option>}
                          {availableModels.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                        </select>
                      </label>

                      {accessCopy && aiAccess.status !== 'loading' && (
                        <div className="wma-notice wma-notice--warning" role="status">
                          <span>{accessCopy.message}</span>
                          {aiAccess.status === 'signed_out' && (
                            <button type="button" className="wm-btn-outline wm-btn-small" onClick={handleRequestLogin}>Đăng nhập</button>
                          )}
                          {aiAccess.status !== 'signed_out' && (
                            <button type="button" className="wm-btn-outline wm-btn-small" onClick={aiAccess.refresh}>Kiểm tra lại</button>
                          )}
                        </div>
                      )}
                    </>
                  )}

                  <details className="wma-advanced">
                    <summary>Nâng cao: prompt đặt tên{useStoreMode ? ' mặc định' : ''}{namingSource === 'excel' ? ' (kèm vào gói gửi Agent)' : ''}</summary>
                    <label className="wma-field">
                      <span className="wma-field-row">
                        <span className="wm-section-label">Nội dung prompt</span>
                        <small aria-hidden="true">{prompt.length}/{IMAGE_NAME_LIMITS.maxPromptLength}</small>
                      </span>
                      <textarea
                        className="wm-input wma-prompt"
                        value={prompt}
                        onChange={(event) => setPrompt(event.target.value)}
                        maxLength={IMAGE_NAME_LIMITS.maxPromptLength}
                        rows={8}
                      />
                    </label>
                    <div className="wma-field-row">
                      <small className="wm-muted-text">
                        {'{{productName}}'} được thay bằng tên thư mục sản phẩm. Dùng chung prompt đã lưu với trang Watermark.
                      </small>
                      <button
                        type="button"
                        className="wm-btn-outline wm-btn-small"
                        onClick={() => setPrompt(DEFAULT_IMAGE_NAME_PROMPT)}
                        disabled={prompt === DEFAULT_IMAGE_NAME_PROMPT}
                      >
                        Khôi phục mặc định
                      </button>
                    </div>
                  </details>

                  <p className="wma-privacy">
                    <span aria-hidden="true">ⓘ</span> Ảnh được xử lý trên máy. Bản ảnh nhỏ được gửi tới dịch vụ AI để đặt tên.
                  </p>
                  <p className="wma-hint">
                    Nơi lưu mặc định:{' '}
                    <code>
                      {useStoreMode
                        ? `${resultRootName || '<nơi lưu>'}/Result/<Cửa hàng>/<Tên sản phẩm>`
                        : (resultRootName ? `${resultRootName}/Result/<Tên sản phẩm>` : '<nơi lưu>/Result/<Tên sản phẩm>')}
                    </code>.
                    {' '}Ảnh gốc được giữ nguyên. Không chỉnh Result bằng ứng dụng khác trong lúc chạy.
                  </p>
                  <div className="wma-picker-actions">
                    <button type="button" className="wm-btn-outline" onClick={() => runner.chooseResultRoot()} disabled={locked || picking || granting || !support.supported}>
                      {resultRootName ? 'Đổi nơi lưu Result' : 'Chọn nơi lưu Result'}
                    </button>
                    {resultRootName && resultPermission !== 'granted' && (
                      <button type="button" className="wm-btn-outline" onClick={() => runner.requestResultPermission()} disabled={locked || picking || granting}>
                        Cấp quyền lưu Result
                      </button>
                    )}
                  </div>
                  <small className="wma-hint">Chọn thư mục cha sẽ tự dùng thư mục đó làm nơi chứa Result. Khi chọn riêng hoặc kéo thả sản phẩm, hãy chọn nơi lưu Result một lần.</small>
                </div>
              </div>

              {previewProduct && (
                <div className="wma-preview">
                  <div className="wma-preview-controls">
                    {previewCandidates.length > 1 && (
                      <label className="wma-field wma-preview-product">
                        <span className="wm-section-label">Xem trước sản phẩm</span>
                        <select className="wm-input" value={previewProduct.id} onChange={(event) => setPreviewProductId(event.target.value)}>
                          {previewCandidates.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
                        </select>
                      </label>
                    )}
                    {useStoreMode && previewStore && (
                      <label className="wma-field wma-preview-product">
                        <span className="wm-section-label">Xem trước theo cửa hàng</span>
                        <select className="wm-input" value={previewStore.id} onChange={(event) => setPreviewStoreId(event.target.value)}>
                          {activeStores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
                        </select>
                      </label>
                    )}
                  </div>
                  <WatermarkLivePreview
                    images={previewImages}
                    engine={engine}
                    options={previewWatermarkOptions}
                    logoVersion={logoState.version}
                    paused={locked}
                    outputSize={previewOutputSize}
                  />
                </div>
              )}
            </section>

            <AutoProcessingProgress
              run={run}
              busy={picking || granting || renaming || folderExcelBusy || folderNamingOpen || folderNamingBusy}
              runProducts={runProducts}
              canStart={canStart}
              blockers={blockers}
              now={now}
              pauseActions={pauseActions}
              onStart={handleStart}
              onStop={() => runner.stop()}
              onResume={() => runner.resume()}
              onRetry={() => runner.retryErrors()}
              onCopyReport={handleCopyReport}
              onDownloadJson={handleDownloadJson}
              onDownloadCsv={handleDownloadCsv}
            />
            {startError && <p className="wma-row-error wma-start-error" role="alert">{startError}</p>}

            {useStoreMode && (
              <SavedProductsInspector
                items={savedItems}
                stores={activeStores}
                locked={locked || starting || renaming}
                hasCurrentRunItems={savedItems.some((item) => item.isCurrentRun)}
                readSavedImageFile={(item) => runner.readSavedImageFile(item)}
                onZoom={setZoomLogo}
                onToggleVerify={handleToggleVerify}
                onRenameFile={handleRenameSavedFile}
                onRerunImage={handleRerunImage}
                canRerunItem={canRerunItem}
                onCopyMultiReport={handleCopyMultiReport}
                onDownloadMultiCsv={handleDownloadMultiCsv}
                onDownloadMultiJson={handleDownloadMultiJson}
                onExportSavedRenameExcel={handleExportSavedRenameExcel}
                onImportSavedRenameExcel={handleImportSavedRenameExcel}
                batchRenameBusy={savedBatchBusy}
                batchRenameError={savedBatchError}
              />
            )}
          </div>
        </div>
        <FolderNamingDialog
          key={userId ?? 'anonymous'}
          open={folderNamingOpen}
          userId={userId}
          products={namingProducts}
          models={availableModels}
          model={selectedModel}
          accessMessage={accessCopy?.message}
          onStatusChange={setFolderNamingStatus}
          onAccessRejected={aiAccess.reportRejection}
          onApply={applyFolderNames}
          onClose={() => {
            setFolderNamingOpen(false);
            window.requestAnimationFrame(() => folderNamingTrigger.current?.focus());
          }}
        />
      </div>

      {zoomLogo && <ImageLightbox items={[zoomLogo]} initialIndex={0} onClose={() => setZoomLogo(null)} />}
    </>
  );
}
