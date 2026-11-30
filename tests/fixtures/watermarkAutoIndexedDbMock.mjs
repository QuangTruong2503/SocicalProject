// globalThis.__autoLogo: { url, name, blob } restored as the saved logo (null = none).
export async function loadWatermarkOptions() { return globalThis.__autoOptions ?? null; }
export async function saveWatermarkOptions(options) { globalThis.__autoSavedOptions = options; }
export async function loadLogo() { return globalThis.__autoLogo ?? null; }
export async function saveLogo() {}
export async function clearLogo() {}
export async function clearWatermarkOptions() {}
export async function saveFolderNamingDraft(userId, value) { (globalThis.__folderNamingDrafts ??= new Map()).set(userId, value); }
export async function loadFolderNamingDraft(userId) { return globalThis.__folderNamingDrafts?.get(userId) ?? null; }
export async function saveStoreLogoCache(cacheKey, blob) { (globalThis.__storeLogoCache ??= new Map()).set(cacheKey, blob); }
export async function loadStoreLogoCache(cacheKey) {
  const cached = globalThis.__storeLogoCache?.get(cacheKey);
  return cached ? { url: `blob:store-${cacheKey}`, name: cached.name || 'logo.png', blob: cached } : null;
}
export async function saveStoreResultRoot(storeId, handle) { (globalThis.__storeResultRoots ??= new Map()).set(storeId, handle); }
export async function loadStoreResultRoot(storeId) { return globalThis.__storeResultRoots?.get(storeId) ?? null; }
export async function clearStoreResultRoot(storeId) { globalThis.__storeResultRoots?.delete(storeId); }
