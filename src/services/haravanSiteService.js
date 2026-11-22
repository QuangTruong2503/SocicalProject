import { supabase } from '../lib/supabase.js';

const TABLE = 'haravan_upload_sites';
const SELECT_FIELDS = 'id, name, url, is_default, created_at, updated_at';

export const FALLBACK_HARAVAN_SITE = {
  id: 'default-minhtriet',
  name: 'Minh Triết',
  url: 'https://minhtriet-com-vn.myharavan.com/admin/settings/files',
  is_default: true,
};

export function normalizeClientHaravanUrl(input) {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw) throw new Error('Vui lòng nhập URL trang Haravan.');
  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  let parsed;
  try {
    parsed = new URL(withProtocol);
  } catch {
    throw new Error('URL Haravan không hợp lệ. Ví dụ: https://minhtriet-com-vn.myharavan.com/admin/settings/files');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('URL Haravan phải dùng giao thức http hoặc https.');
  }
  if (!parsed.pathname || parsed.pathname === '/' || !parsed.pathname.includes('/admin/settings/files')) {
    return `${parsed.origin}/admin/settings/files`;
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

function isMissingTableError(error) {
  return ['PGRST205', '42P01', '42703'].includes(error?.code)
    || /haravan_upload_sites/i.test(error?.message || '') && /does not exist|schema cache/i.test(error?.message || '');
}

async function fetchLocalSitesApi(path, options = {}) {
  const response = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('Không kết nối được Local API (/api/haravan/sites).');
  }
  const payload = await response.json();
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error || `Lỗi máy chủ (HTTP ${response.status})`);
  }
  return payload;
}

export async function listHaravanSites() {
  try {
    const { data, error } = await supabase
      .from(TABLE)
      .select(SELECT_FIELDS)
      .order('is_default', { ascending: false })
      .order('created_at', { ascending: true });

    if (!error && Array.isArray(data)) {
      return {
        sites: data.length ? data : [FALLBACK_HARAVAN_SITE],
        source: 'supabase',
        error: null,
      };
    }

    if (error && !isMissingTableError(error)) {
      console.warn('[haravanSiteService] Supabase list failed, falling back to local store:', error.message);
    }
  } catch {
    // Fall back to local store below
  }

  try {
    const payload = await fetchLocalSitesApi('/api/haravan/sites');
    return {
      sites: Array.isArray(payload.sites) && payload.sites.length ? payload.sites : [FALLBACK_HARAVAN_SITE],
      source: 'local',
      error: null,
    };
  } catch (err) {
    return {
      sites: [FALLBACK_HARAVAN_SITE],
      source: 'local',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function createHaravanSite({ name, url, isDefault = false }, source = 'local') {
  const cleanName = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').slice(0, 80) : '';
  if (!cleanName) throw new Error('Vui lòng nhập tên trang Haravan.');
  const normalizedUrl = normalizeClientHaravanUrl(url);

  if (source === 'supabase') {
    if (isDefault) {
      await supabase.from(TABLE).update({ is_default: false }).eq('is_default', true);
    }
    const { data, error } = await supabase
      .from(TABLE)
      .insert({ name: cleanName, url: normalizedUrl, is_default: Boolean(isDefault) })
      .select(SELECT_FIELDS)
      .single();

    if (error) {
      if (error.code === '23505') throw new Error('URL trang Haravan này đã tồn tại trong danh sách.');
      if (error.code === '42501') throw new Error('Chỉ quản trị viên mới có quyền thêm trang Haravan.');
      throw new Error(error.message || 'Không thể thêm trang Haravan.');
    }
    const listed = await listHaravanSites();
    return { site: data, sites: listed.sites };
  }

  const payload = await fetchLocalSitesApi('/api/haravan/sites', {
    method: 'POST',
    body: JSON.stringify({ name: cleanName, url: normalizedUrl, isDefault: Boolean(isDefault) }),
  });
  return { site: payload.site, sites: payload.sites };
}

export async function updateHaravanSite(id, { name, url, isDefault }, source = 'local') {
  const patch = {};
  if (name !== undefined) {
    const cleanName = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').slice(0, 80) : '';
    if (!cleanName) throw new Error('Vui lòng nhập tên trang Haravan.');
    patch.name = cleanName;
  }
  if (url !== undefined) {
    patch.url = normalizeClientHaravanUrl(url);
  }
  if (isDefault !== undefined) {
    patch.is_default = Boolean(isDefault);
  }

  if (source === 'supabase') {
    if (patch.is_default === true) {
      await supabase.from(TABLE).update({ is_default: false }).eq('is_default', true).neq('id', id);
    }
    const { data, error } = await supabase
      .from(TABLE)
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select(SELECT_FIELDS)
      .single();

    if (error) {
      if (error.code === '23505') throw new Error('URL trang Haravan này đã tồn tại trong danh sách.');
      if (error.code === '42501') throw new Error('Chỉ quản trị viên mới có quyền sửa trang Haravan.');
      throw new Error(error.message || 'Không thể cập nhật trang Haravan.');
    }
    const listed = await listHaravanSites();
    return { site: data, sites: listed.sites };
  }

  const payload = await fetchLocalSitesApi(`/api/haravan/sites/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify({
      name: patch.name,
      url: patch.url,
      isDefault: patch.is_default,
    }),
  });
  return { site: payload.site, sites: payload.sites };
}

export async function deleteHaravanSite(id, source = 'local') {
  if (source === 'supabase') {
    const { error } = await supabase.from(TABLE).delete().eq('id', id);
    if (error) {
      if (error.code === '42501') throw new Error('Chỉ quản trị viên mới có quyền xóa trang Haravan.');
      throw new Error(error.message || 'Không thể xóa trang Haravan.');
    }
    const listed = await listHaravanSites();
    return { sites: listed.sites };
  }

  const payload = await fetchLocalSitesApi(`/api/haravan/sites/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return { sites: payload.sites };
}
