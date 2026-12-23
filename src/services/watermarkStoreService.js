/**
 * Supabase service for team watermark store profiles & logos (/tools/watermark/auto).
 * Admins create/edit/delete team stores; active Pro/Enterprise/Admin users read and run them.
 */
import { supabase } from '../lib/supabase.js';
import { loadStoreLogoCache, saveStoreLogoCache } from '../hooks/useIndexedDB.js';
import { normalizeStoreRow } from '../utils/watermarkAutoStores.js';

export const STORE_LOGO_BUCKET = 'watermark-store-logos';
const MAX_LOGO_BYTES = 5 * 1024 * 1024;
const ALLOWED_LOGO_TYPES = {
  'image/png': 'png',
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/svg+xml': 'svg',
};

function isMissingSchemaError(error) {
  const code = String(error?.code ?? '');
  const message = String(error?.message ?? '');
  return code === '42P01'
    || code === 'PGRST205'
    || /watermark_stores/i.test(message) && /does not exist|could not find|schema cache/i.test(message);
}

function friendlyStoreError(error, fallback) {
  const code = String(error?.code ?? '');
  const message = String(error?.message ?? '');
  if (code === '23505') {
    if (/folder_code/i.test(message)) return 'Mã thư mục đã được cửa hàng khác sử dụng.';
    if (/name/i.test(message)) return 'Tên cửa hàng đã tồn tại.';
    return 'Cửa hàng bị trùng tên hoặc mã thư mục.';
  }
  if (code === '23514' && /watermark_stores_output_size_check/i.test(message)) {
    return 'Cơ sở dữ liệu chưa cập nhật kích thước ảnh đề xuất (1200 px JPG/WebP). Quản trị viên hãy chạy migration 20261222120000_watermark_stores_output_size_presets.sql trên Supabase.';
  }
  if (code === '42501' || /row-level security|permission denied/i.test(message)) {
    return 'Chỉ quản trị viên mới được thêm hoặc chỉnh sửa cửa hàng.';
  }
  return message || fallback;
}

export function getStoreLogoPublicUrl(logoPath) {
  if (!logoPath) return null;
  if (/^(https?:|blob:|data:)/i.test(logoPath)) return logoPath;
  const storage = supabase.storage?.from?.(STORE_LOGO_BUCKET);
  const publicUrl = storage?.getPublicUrl?.(logoPath)?.data?.publicUrl;
  return publicUrl || null;
}

function generateUuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const rand = (Math.random() * 16) | 0;
    const value = char === 'x' ? rand : (rand & 0x3) | 0x8;
    return value.toString(16);
  });
}

function extensionForLogoFile(file) {
  const byMime = ALLOWED_LOGO_TYPES[String(file?.type ?? '').toLowerCase()];
  if (byMime) return byMime;
  const ext = String(file?.name ?? '').split('.').pop()?.toLowerCase();
  if (ext === 'png' || ext === 'webp' || ext === 'jpg' || ext === 'jpeg' || ext === 'svg') {
    return ext === 'jpeg' ? 'jpg' : ext;
  }
  return null;
}

/** Lists team stores ordered by sort_order, created_at. Gracefully handles unmigrated schema. */
export async function listWatermarkStores() {
  try {
    const query = supabase.from('watermark_stores');
    if (typeof query?.select !== 'function') {
      return { data: [], error: null, schemaMissing: false };
    }
    const { data, error } = await query
      .select('*')
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (error) {
      if (isMissingSchemaError(error)) {
        return { data: [], error: null, schemaMissing: true };
      }
      return { data: [], error: friendlyStoreError(error, 'Không tải được danh sách cửa hàng.'), schemaMissing: false };
    }

    const stores = (data ?? []).map((row) => normalizeStoreRow(row, getStoreLogoPublicUrl));
    return { data: stores, error: null, schemaMissing: false };
  } catch (error) {
    if (isMissingSchemaError(error)) return { data: [], error: null, schemaMissing: true };
    return { data: [], error: friendlyStoreError(error, 'Không tải được danh sách cửa hàng.'), schemaMissing: false };
  }
}

/** Uploads a store logo to Supabase Storage and returns { path, name, error }. */
export async function uploadStoreLogo(file) {
  if (!file) return { path: null, name: null, error: 'Chưa chọn file logo.' };
  if (file.size > MAX_LOGO_BYTES) return { path: null, name: null, error: 'Logo vượt quá giới hạn 5 MB.' };
  const ext = extensionForLogoFile(file);
  if (!ext) return { path: null, name: null, error: 'Logo chỉ hỗ trợ PNG, WebP, JPG hoặc SVG.' };

  const path = `logos/${generateUuid()}.${ext}`;
  const { error } = await supabase.storage
    .from(STORE_LOGO_BUCKET)
    .upload(path, file, { contentType: file.type || undefined, upsert: false });

  if (error) {
    return { path: null, name: null, error: friendlyStoreError(error, 'Không tải được logo lên máy chủ.') };
  }
  return { path, name: file.name || `logo.${ext}`, error: null };
}

/** Creates or updates a team store profile (admin-only via RLS). */
export async function saveWatermarkStore(normalizedDraft, { editingId = null, existingStore = null, logoFile = null, removeLogo = false } = {}) {
  let uploadedPath = null;
  let nextLogoPath = removeLogo ? null : (existingStore?.logoPath ?? null);
  let nextLogoName = removeLogo ? null : (existingStore?.logoName ?? null);

  if (logoFile) {
    const upload = await uploadStoreLogo(logoFile);
    if (upload.error) return { data: null, error: upload.error };
    uploadedPath = upload.path;
    nextLogoPath = upload.path;
    nextLogoName = upload.name;
  }

  const payload = {
    name: normalizedDraft.name,
    folder_code: normalizedDraft.folderCode,
    color: normalizedDraft.color,
    logo_path: nextLogoPath,
    logo_name: nextLogoName,
    watermark_options: normalizedDraft.watermarkOptions,
    output_size: normalizedDraft.outputSize,
    naming_mode: normalizedDraft.namingMode,
    name_prefix: normalizedDraft.namePrefix,
    name_suffix: normalizedDraft.nameSuffix,
    custom_prompt: normalizedDraft.customPrompt,
    sort_order: normalizedDraft.sortOrder ?? existingStore?.sortOrder ?? 0,
    is_active: normalizedDraft.isActive !== false,
  };

  try {
    const table = supabase.from('watermark_stores');
    const request = editingId
      ? table.update(payload).eq('id', editingId).select('*').single()
      : table.insert(payload).select('*').single();

    const { data, error } = await request;
    if (error) {
      // Clean up orphan upload if DB write failed.
      if (uploadedPath) {
        void supabase.storage?.from?.(STORE_LOGO_BUCKET)?.remove?.([uploadedPath]).catch?.(() => {});
      }
      return { data: null, error: friendlyStoreError(error, 'Không lưu được cấu hình cửa hàng.') };
    }

    // Best-effort cleanup of replaced/removed old logo.
    const oldLogoPath = existingStore?.logoPath;
    if (oldLogoPath && oldLogoPath !== nextLogoPath) {
      void supabase.storage?.from?.(STORE_LOGO_BUCKET)?.remove?.([oldLogoPath]).catch?.(() => {});
    }

    const saved = normalizeStoreRow(data, getStoreLogoPublicUrl);
    if (logoFile && saved.logoPath) {
      void saveStoreLogoCache(`${saved.id}:${saved.logoPath}`, logoFile).catch(() => {});
    }
    return { data: saved, error: null };
  } catch (error) {
    if (uploadedPath) {
      void supabase.storage?.from?.(STORE_LOGO_BUCKET)?.remove?.([uploadedPath]).catch?.(() => {});
    }
    return { data: null, error: friendlyStoreError(error, 'Không lưu được cấu hình cửa hàng.') };
  }
}

/** Deletes a team store profile (admin-only via RLS) and cleans up its logo. */
export async function deleteWatermarkStore(store) {
  if (!store?.id) return { ok: false, error: 'Thiếu mã cửa hàng.' };
  try {
    const { error } = await supabase.from('watermark_stores').delete().eq('id', store.id);
    if (error) return { ok: false, error: friendlyStoreError(error, 'Không xóa được cửa hàng.') };
    if (store.logoPath) {
      void supabase.storage?.from?.(STORE_LOGO_BUCKET)?.remove?.([store.logoPath]).catch?.(() => {});
    }
    return { ok: true, error: null };
  } catch (error) {
    return { ok: false, error: friendlyStoreError(error, 'Không xóa được cửa hàng.') };
  }
}

/**
 * Resolves a fast local object URL for a store's logo using IndexedDB cache first,
 * falling back to fetching the public URL and caching it locally.
 */
export async function resolveStoreLogoObjectUrl(store) {
  if (!store?.logoUrl && !store?.logoPath) return null;
  if (store.logoUrl && /^(blob:|data:)/i.test(store.logoUrl)) return { url: store.logoUrl, revoke: false };

  const cacheKey = `${store.id}:${store.logoPath || store.logoUrl}`;
  try {
    const cached = await loadStoreLogoCache(cacheKey);
    if (cached?.url) return { url: cached.url, revoke: true };
  } catch {
    // Ignore IndexedDB errors; fall back to network URL.
  }

  const remoteUrl = store.logoUrl || getStoreLogoPublicUrl(store.logoPath);
  if (!remoteUrl) return null;

  try {
    const response = await fetch(remoteUrl);
    if (!response.ok) return { url: remoteUrl, revoke: false };
    const blob = await response.blob();
    const namedBlob = Object.assign(blob, { name: store.logoName || 'logo.png' });
    void saveStoreLogoCache(cacheKey, namedBlob).catch(() => {});
    return { url: URL.createObjectURL(blob), revoke: true };
  } catch {
    return { url: remoteUrl, revoke: false };
  }
}
