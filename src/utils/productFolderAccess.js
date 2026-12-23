/**
 * Folder access for /watermark/auto (File System Access API, Chrome/Edge desktop).
 * Every handle comes from a picker or folders the user dropped; nothing here
 * walks the disk on its own. Product folders are read one level deep, results
 * go to "<chosen root>/Result/<product>". Source files are only read, never renamed or written.
 */
import { OUTPUT_EXTENSION, nextAvailableFileName } from './watermarkAutoNaming.js';
import {
  RESULT_INDEX_FILE,
  createEmptyResultIndex,
  parseResultIndex,
  serializeResultIndex,
} from './watermarkAutoStores.js';

export const RESULT_FOLDER_NAME = 'Named';
export const COLLECTION_FOLDER_NAME = 'Result';
export const SUPPORTED_IMAGE_TYPES = Object.freeze({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' });
const PICKER_ID = 'watermark-auto';
const SYSTEM_FILES = new Set(['thumbs.db', 'desktop.ini', 'ehthumbs.db']);
const collator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });

/** Natural order ("IMG_2" before "IMG_10"), stable for equal names. */
export const naturalCompare = (a, b) => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

export const isResultFolderName = (name) => [RESULT_FOLDER_NAME, COLLECTION_FOLDER_NAME].some((folder) => String(name ?? '').trim().toLowerCase() === folder.toLowerCase());

const isSystemFile = (name) => name.startsWith('.') || SYSTEM_FILES.has(name.toLowerCase());

function extensionOf(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export const isSupportedImageName = (name) => Boolean(SUPPORTED_IMAGE_TYPES[extensionOf(name)]);

/** Error with a stable code the UI can explain. */
export class FolderAccessError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'FolderAccessError';
    this.code = code;
  }
}

/**
 * Whether direct saving into the chosen folders is possible here. Feature
 * detection, not browser sniffing.
 * @returns {{ supported: boolean, reason: null | 'insecure' | 'no_picker' }}
 */
export function getFolderAccessSupport(win = globalThis.window) {
  if (!win?.isSecureContext) return { supported: false, reason: 'insecure' };
  if (typeof win.showDirectoryPicker !== 'function') return { supported: false, reason: 'no_picker' };
  return { supported: true, reason: null };
}

/** Must be called straight from a click. Resolves null when the user closes the dialog. */
export async function pickDirectory(win = globalThis.window) {
  try {
    return await win.showDirectoryPicker({ mode: 'readwrite', id: PICKER_ID });
  } catch (error) {
    if (error?.name === 'AbortError') return null;
    if (error?.name === 'SecurityError' || error?.name === 'NotAllowedError') {
      throw new FolderAccessError('picker_blocked', 'Trình duyệt không cho mở thư mục này (thư mục hệ thống hoặc bị chặn). Hãy chọn thư mục khác.');
    }
    throw error;
  }
}

/** Capture every handle during the drop event, before its data store expires. */
export async function getDroppedDirectories(dataTransfer) {
  const items = Array.from(dataTransfer?.items ?? []).filter((item) => item.kind === 'file');
  if (!items.length || items.some((item) => typeof item.getAsFileSystemHandle !== 'function')) {
    throw new FolderAccessError('drop_unsupported', 'Không đọc được thư mục kéo thả trên trình duyệt này. Hãy dùng “Chọn thư mục cha” hoặc “Thêm thư mục sản phẩm”.');
  }
  const pending = items.map((item) => {
    try {
      return item.getAsFileSystemHandle();
    } catch (error) {
      return Promise.reject(error);
    }
  });
  const results = await Promise.allSettled(pending);
  const handles = [];
  let ignoredFiles = 0;
  let failed = 0;
  for (const result of results) {
    if (result.status === 'rejected' || !result.value) failed += 1;
    else if (result.value.kind === 'directory') handles.push(result.value);
    else ignoredFiles += 1;
  }
  handles.sort((a, b) => naturalCompare(a.name, b.name));
  return { handles, ignoredFiles, failed };
}

/**
 * 'granted' | 'prompt' | 'denied'. `request: true` may show the browser's
 * permission prompt, so it is only used from a button the user pressed.
 */
export async function getWritePermission(handle, { request = false } = {}) {
  const descriptor = { mode: 'readwrite' };
  try {
    // Without the permission API (older engines), a readwrite picker grant is all there is.
    if (typeof handle?.queryPermission !== 'function') return 'granted';
    const state = await handle.queryPermission(descriptor);
    if (state === 'granted' || !request) return state;
    if (typeof handle.requestPermission !== 'function') return state;
    return await handle.requestPermission(descriptor);
  } catch {
    return 'denied';
  }
}

/** Request directly during the click, so a batch starts before user activation expires. */
export async function requestWritePermission(handle) {
  try {
    if (typeof handle?.requestPermission === 'function') {
      return await handle.requestPermission({ mode: 'readwrite' });
    }
    return await getWritePermission(handle);
  } catch {
    return 'denied';
  }
}

export async function isSameFolder(a, b) {
  if (a === b) return true;
  try {
    return typeof a?.isSameEntry === 'function' ? await a.isSameEntry(b) : false;
  } catch {
    return false;
  }
}

/** Checks the first bytes: a broken or mislabelled file is not sent to the queue. */
async function hasImageSignature(file) {
  try {
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const isPng = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value);
    const ascii = (from, to) => String.fromCharCode(...bytes.slice(from, to));
    const isWebp = ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
    return isJpeg || isPng || isWebp;
  } catch {
    return false;
  }
}

async function runPool(items, concurrency, worker) {
  if (!items.length) return;
  let index = 0;
  let aborted = false;
  let firstError = null;
  const count = Math.min(Math.max(1, concurrency), items.length);
  const runners = Array.from({ length: count }, async () => {
    while (!aborted) {
      const current = index;
      index += 1;
      if (current >= items.length) return;
      try {
        await worker(items[current], current);
      } catch (error) {
        if (!aborted) {
          aborted = true;
          firstError = error;
        }
        return;
      }
    }
  });
  await Promise.allSettled(runners);
  if (firstError) throw firstError;
}

/**
 * Reads the images directly inside one product folder.
 * @returns {Promise<{
 *   handle: FileSystemDirectoryHandle, folderName: string, relativePath: string,
 *   images: Array<{ handle: FileSystemFileHandle, name: string, size: number, lastModified: number, type: string }>,
 *   unsupported: number, invalid: number, nestedFolders: number,
 *   namedHandle: FileSystemDirectoryHandle | null, namedIsFile: boolean,
 * }>}
 */
export async function scanProductFolder(handle, { relativePath = handle.name, knownImageNames = null } = {}) {
  const images = [];
  const candidates = [];
  let unsupported = 0;
  let invalid = 0;
  let nestedFolders = 0;
  let namedHandle = null;
  let namedIsFile = false;

  for await (const entry of handle.values()) {
    if (entry.name.toLowerCase() === RESULT_FOLDER_NAME.toLowerCase()) {
      // An existing "Named"/"named" folder is reused as is and never read as input.
      if (entry.kind === 'directory') namedHandle ??= entry;
      else namedIsFile = true;
      continue;
    }
    if (isResultFolderName(entry.name)) continue;
    if (entry.kind === 'directory') {
      nestedFolders += 1;
      continue;
    }
    if (isSystemFile(entry.name)) continue;
    if (!isSupportedImageName(entry.name)) {
      unsupported += 1;
      continue;
    }
    candidates.push(entry);
  }

  await runPool(candidates, 8, async (entry) => {
    let file;
    try {
      file = await entry.getFile();
    } catch {
      invalid += 1;
      return;
    }
    const skipSignature = Boolean(knownImageNames?.has(entry.name.toLowerCase()));
    if (!file.size || (!skipSignature && !(await hasImageSignature(file)))) {
      invalid += 1;
      return;
    }
    images.push({
      handle: entry,
      name: entry.name,
      size: file.size,
      lastModified: file.lastModified,
      type: file.type || SUPPORTED_IMAGE_TYPES[extensionOf(entry.name)],
    });
  });

  images.sort((a, b) => naturalCompare(a.name, b.name));
  return { handle, folderName: handle.name, relativePath, images, unsupported, invalid, nestedFolders, namedHandle, namedIsFile };
}

/**
 * Every direct sub-folder of a parent becomes a product; images at the
 * parent's root and folders called "Named" or "Result" are skipped and counted.
 */
export async function scanParentFolder(parentHandle) {
  const folders = [];
  let rootImages = 0;
  let namedSkipped = 0;

  for await (const entry of parentHandle.values()) {
    if (entry.kind === 'directory') {
      if (isResultFolderName(entry.name)) namedSkipped += 1;
      else folders.push(entry);
    } else if (!isSystemFile(entry.name) && isSupportedImageName(entry.name)) {
      rootImages += 1;
    }
  }

  folders.sort((a, b) => naturalCompare(a.name, b.name));
  const products = [];
  for (const folder of folders) {
    const scan = await scanProductFolder(folder, { relativePath: `${parentHandle.name}/${folder.name}` });
    products.push({ ...scan, parentHandle });
  }
  return { products, rootImages, namedSkipped };
}

/**
 * Inspects "<resultRoot>/Result" (if present) and counts supported image files
 * directly inside each product subfolder. Returns a Map keyed by lowercase
 * folder name: { folderName, imageCount }.
 */
export async function inspectResultFolder(resultRoot, { excludeNames = null } = {}) {
  const summary = new Map();
  if (!resultRoot) return summary;
  let resultDir = null;
  try {
    for await (const entry of resultRoot.values()) {
      if (entry.kind === 'directory' && entry.name.toLowerCase() === COLLECTION_FOLDER_NAME.toLowerCase()) {
        resultDir = entry;
        break;
      }
    }
  } catch {
    return summary;
  }
  if (!resultDir) return summary;
  try {
    const productDirs = [];
    for await (const productEntry of resultDir.values()) {
      if (productEntry.kind !== 'directory') continue;
      if (excludeNames?.has(productEntry.name.toLowerCase())) continue;
      productDirs.push(productEntry);
    }
    await runPool(productDirs, 6, async (productEntry) => {
      let imageCount = 0;
      try {
        for await (const fileEntry of productEntry.values()) {
          if (fileEntry.kind === 'file' && !isSystemFile(fileEntry.name) && isSupportedImageName(fileEntry.name)) {
            imageCount += 1;
          }
        }
      } catch {
        // Ignore unreadable subfolder; treat as 0 images.
      }
      summary.set(productEntry.name.toLowerCase(), { folderName: productEntry.name, imageCount });
    });
  } catch {
    return summary;
  }
  return summary;
}

/** Returns a Map<lowercaseName, { name, kind }> of direct entries in a parent directory. */
export async function listParentEntries(parentHandle) {
  const entries = new Map();
  for await (const entry of parentHandle.values()) {
    entries.set(entry.name.toLowerCase(), { name: entry.name, kind: entry.kind, handle: entry });
  }
  return entries;
}

async function copyFileEntry(entry, dstDir) {
  const file = await entry.getFile();
  const dstFile = await dstDir.getFileHandle(entry.name, { create: true });
  let writable = null;
  try {
    writable = await dstFile.createWritable();
    await writable.write(file);
    await writable.close();
  } catch (error) {
    await writable?.abort?.().catch(() => {});
    throw error;
  }
}

async function moveOrCopyDirectoryContents(srcDir, dstDir, movedFiles) {
  const files = [];
  const subDirs = [];
  for await (const entry of srcDir.values()) {
    if (entry.kind === 'file') files.push(entry);
    else if (entry.kind === 'directory') subDirs.push(entry);
  }

  await runPool(files, 6, async (entry) => {
    if (typeof entry.move === 'function') {
      try {
        await entry.move(dstDir, entry.name);
        movedFiles.push({ handle: entry, srcDir, name: entry.name });
        return;
      } catch (error) {
        if (error?.name !== 'NotSupportedError' && error?.name !== 'TypeError') {
          throw error;
        }
      }
    }
    await copyFileEntry(entry, dstDir);
  });

  for (const subDir of subDirs) {
    const subDst = await dstDir.getDirectoryHandle(subDir.name, { create: true });
    await moveOrCopyDirectoryContents(subDir, subDst, movedFiles);
  }
}

/**
 * Safely renames a direct child directory `oldName` → `newName` inside `parentHandle`.
 * Uses native directory `move()` if supported, otherwise moves individual files via
 * `FileSystemFileHandle.move()` (falling back to copy-then-remove per file when
 * unsupported) and rolls back any moved files on failure.
 */
export async function renameChildDirectory(parentHandle, oldName, newName, { skipConflictCheck = false } = {}) {
  if (!parentHandle) throw new FolderAccessError('rename_no_parent', 'Không có quyền truy cập thư mục cha để đổi tên thư mục gốc.');
  if (oldName === newName) return parentHandle.getDirectoryHandle(oldName);

  const oldHandle = await parentHandle.getDirectoryHandle(oldName);
  const caseOnly = oldName.toLowerCase() === newName.toLowerCase();

  // Check if another entry already occupies `newName` (case-insensitive) unless it's a case-only rename.
  if (!caseOnly && !skipConflictCheck) {
    const existing = await listParentEntries(parentHandle);
    if (existing.has(newName.toLowerCase())) {
      throw new FolderAccessError('rename_conflict', `Thư mục “${newName}” đã tồn tại trên máy.`);
    }
  }

  // Try native DirectoryHandle.move() if the browser supports it.
  if (typeof oldHandle.move === 'function') {
    try {
      await oldHandle.move(parentHandle, newName);
      return await parentHandle.getDirectoryHandle(newName);
    } catch (error) {
      if (error?.name !== 'NotSupportedError' && error?.name !== 'TypeError') {
        throw error;
      }
    }
  }

  // Case-only rename on case-insensitive filesystems (Windows/macOS) needs a temp hop.
  if (caseOnly) {
    const existing = await listParentEntries(parentHandle);
    let tempName = `.wma-rename-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    while (existing.has(tempName.toLowerCase())) {
      tempName = `.wma-rename-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }
    const tempDir = await renameChildDirectory(parentHandle, oldName, tempName, { skipConflictCheck: true });
    try {
      return await renameChildDirectory(parentHandle, tempDir.name, newName, { skipConflictCheck: true });
    } catch (error) {
      // Best-effort rollback to original name if the second hop fails.
      await renameChildDirectory(parentHandle, tempDir.name, oldName, { skipConflictCheck: true }).catch(() => {});
      throw error;
    }
  }

  const movedFiles = [];
  let newDir = null;
  try {
    newDir = await parentHandle.getDirectoryHandle(newName, { create: true });
    await moveOrCopyDirectoryContents(oldHandle, newDir, movedFiles);
  } catch (error) {
    let rollbackFailed = false;
    for (let index = movedFiles.length - 1; index >= 0; index -= 1) {
      const moved = movedFiles[index];
      try {
        await moved.handle.move(moved.srcDir, moved.name);
      } catch {
        rollbackFailed = true;
      }
    }
    if (newDir && !rollbackFailed) {
      await parentHandle.removeEntry(newName, { recursive: true }).catch(() => {});
    }
    throw error;
  }

  await parentHandle.removeEntry(oldName, { recursive: true });
  return newDir;
}

/**
 * The current File behind a scanned image, or a 'source_changed' error when it
 * was edited, replaced or removed since the scan (a cached AI name would then
 * describe other content).
 */
export async function readSourceFile(image) {
  let file;
  try {
    file = await image.handle.getFile();
  } catch (error) {
    if (error?.name === 'NotFoundError') throw new FolderAccessError('source_changed', 'Ảnh nguồn đã bị xóa hoặc di chuyển.');
    if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') throw new FolderAccessError('permission', 'Mất quyền đọc thư mục.');
    throw new FolderAccessError('read_failed', 'Không đọc được ảnh nguồn.');
  }
  if (file.size !== image.size || file.lastModified !== image.lastModified) {
    throw new FolderAccessError('source_changed', 'Ảnh nguồn đã thay đổi sau khi quét.');
  }
  return file;
}

/**
 * Maps a browser file-system error to a code:
 * 'disk_full' stops the whole run, 'permission' / 'not_found' / 'named_is_file'
 * block one product, anything else fails one image.
 */
export function classifyFileError(error) {
  if (error instanceof FolderAccessError) return error.code;
  switch (error?.name) {
    case 'QuotaExceededError': return 'disk_full';
    case 'NotAllowedError':
    case 'SecurityError': return 'permission';
    case 'NotFoundError': return 'not_found';
    case 'TypeMismatchError': return 'named_is_file';
    case 'NoModificationAllowedError': return 'locked';
    default: return 'write_failed';
  }
}

async function findResultFolder(productHandle) {
  for await (const entry of productHandle.values()) {
    if (entry.name.toLowerCase() === RESULT_FOLDER_NAME.toLowerCase()) return entry;
  }
  return null;
}

async function entryExists(directory, name) {
  try {
    await directory.getFileHandle(name);
    return true;
  } catch (error) {
    if (error?.name === 'NotFoundError') return false;
    // A folder with that name: also taken.
    if (error?.name === 'TypeMismatchError') return true;
    throw error;
  }
}

const SAFE_FILE_NAME = /^[a-z0-9][a-z0-9-]*\.(?:jpg|webp)$/;

/**
 * One writer per product folder and run: the only place that creates files in
 * "<product>/Named". Names are handed out one at a time, checked against what
 * is on disk (case-insensitive) right before the file is created, and a file
 * that existed before is never opened for writing.
 *
 * File System Access cannot lock a folder against other programs; this keeps
 * the app's own writes from colliding and re-checks at the last moment.
 */
export function createNamedFolderWriter(productHandle, { namedHandle = null, resolveDirectory = null } = {}) {
  let directory = namedHandle;
  let used = null;
  // Names this writer created but could not finish; a retry may reuse them.
  const unfinished = new Set();

  async function ensureDirectory() {
    if (directory) return directory;
    if (resolveDirectory) {
      directory = await resolveDirectory();
      return directory;
    }
    const existing = await findResultFolder(productHandle);
    if (existing && existing.kind !== 'directory') {
      throw new FolderAccessError('named_is_file', `Trong thư mục đã có một file tên “${existing.name}”, nên không tạo được thư mục ${RESULT_FOLDER_NAME}.`);
    }
    directory = existing || await productHandle.getDirectoryHandle(RESULT_FOLDER_NAME, { create: true });
    return directory;
  }

  async function usedNames() {
    if (used) return used;
    const target = await ensureDirectory();
    used = new Set();
    for await (const name of target.keys()) used.add(name.toLowerCase());
    return used;
  }

  return {
    get folderName() {
      return directory?.name ?? RESULT_FOLDER_NAME;
    },

    /**
     * Writes `blob` as "<baseName>.<ext>" (or "-2", "-3"… when taken) and
     * resolves with the final name once close() succeeded.
     * @param {string} baseName slug without extension
     * @param {Blob} blob
     * @param {{ preferredName?: string | null, extension?: 'jpg' | 'webp' }} [options] the name a failed earlier attempt reserved
     */
    async write(baseName, blob, { preferredName = null, extension = OUTPUT_EXTENSION } = {}) {
      const target = await ensureDirectory();
      const names = await usedNames();
      const ext = extension === 'webp' ? 'webp' : OUTPUT_EXTENSION;
      let preferred = preferredName && preferredName.toLowerCase().endsWith(`.${ext}`) && unfinished.has(preferredName.toLowerCase()) ? preferredName : null;

      for (let attempt = 0; attempt < 10000; attempt += 1) {
        const name = preferred || nextAvailableFileName(baseName, names, ext);
        preferred = null;
        if (!SAFE_FILE_NAME.test(name)) throw new FolderAccessError('write_failed', 'Tên file không hợp lệ.');
        if (await entryExists(target, name)) {
          // Created by someone else since the listing: take the next suffix.
          names.add(name.toLowerCase());
          unfinished.delete(name.toLowerCase());
          continue;
        }

        names.add(name.toLowerCase());
        unfinished.add(name.toLowerCase());
        const fileHandle = await target.getFileHandle(name, { create: true });
        let writable = null;
        try {
          writable = await fileHandle.createWritable();
          await writable.write(blob);
          await writable.close();
        } catch (error) {
          await writable?.abort?.().catch(() => {});
          // The empty file was created by this attempt and never completed.
          await target.removeEntry(name).catch(() => {});
          error.attemptedName = name;
          throw error;
        }
        unfinished.delete(name.toLowerCase());
        return name;
      }
      throw new FolderAccessError('write_failed', 'Không tìm được tên file còn trống.');
    },
  };
}

/** Find existing folders case-insensitively, preserving their spelling. */
async function ensureChildDirectory(parent, name) {
  if (!name || name === '.' || name === '..' || /[\\/\0]/.test(name)) {
    throw new FolderAccessError('result_is_file', 'Tên thư mục kết quả không hợp lệ.');
  }
  for await (const entry of parent.values()) {
    if (entry.name.toLowerCase() !== name.toLowerCase()) continue;
    if (entry.kind !== 'directory') {
      throw new FolderAccessError('result_is_file', `Đã có file tên “${entry.name}”, không tạo được thư mục kết quả. Hãy đổi tên file đó.`);
    }
    return entry;
  }
  return parent.getDirectoryHandle(name, { create: true });
}

/** Find existing child directory case-insensitively without creating it. */
async function findChildDirectory(parent, name) {
  if (!parent || !name) return null;
  const target = String(name).toLowerCase();
  try {
    for await (const entry of parent.values()) {
      if (entry.kind === 'directory' && entry.name.toLowerCase() === target) {
        return entry;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** Reads "<root>/Result/.zeplao-index.json" if present; returns an empty index otherwise. */
export async function readResultIndex(resultRoot) {
  if (!resultRoot) return createEmptyResultIndex();
  const resultDir = await findChildDirectory(resultRoot, COLLECTION_FOLDER_NAME);
  if (!resultDir) return createEmptyResultIndex();
  try {
    const fileHandle = await resultDir.getFileHandle(RESULT_INDEX_FILE);
    const file = await fileHandle.getFile();
    return parseResultIndex(await file.text());
  } catch {
    return createEmptyResultIndex();
  }
}

/** Writes "<root>/Result/.zeplao-index.json" (creates Result if needed). Best-effort atomic overwrite. */
export async function writeResultIndex(resultRoot, indexData) {
  if (!resultRoot) return false;
  const resultDir = await ensureChildDirectory(resultRoot, COLLECTION_FOLDER_NAME);
  const fileHandle = await resultDir.getFileHandle(RESULT_INDEX_FILE, { create: true });
  let writable = null;
  try {
    writable = await fileHandle.createWritable();
    await writable.write(new Blob([serializeResultIndex(indexData)], { type: 'application/json' }));
    await writable.close();
    return true;
  } catch (error) {
    await writable?.abort?.().catch(() => {});
    throw error;
  }
}

async function inspectProductSubfolders(containerDir) {
  const summary = new Map();
  if (!containerDir) return summary;
  try {
    const productDirs = [];
    for await (const productEntry of containerDir.values()) {
      if (productEntry.kind === 'directory') productDirs.push(productEntry);
    }
    await runPool(productDirs, 6, async (productEntry) => {
      let imageCount = 0;
      const fileNames = new Set();
      const actualNames = new Map();
      try {
        for await (const fileEntry of productEntry.values()) {
          if (fileEntry.kind === 'file' && !isSystemFile(fileEntry.name) && isSupportedImageName(fileEntry.name)) {
            imageCount += 1;
            const lower = fileEntry.name.toLowerCase();
            fileNames.add(lower);
            actualNames.set(lower, fileEntry.name);
          }
        }
      } catch {
        // Ignore unreadable subfolder; treat as 0 images.
      }
      summary.set(productEntry.name.toLowerCase(), {
        folderName: productEntry.name,
        imageCount,
        fileNames,
        actualNames,
      });
    });
  } catch {
    return summary;
  }
  return summary;
}

/**
 * Inspects multi-store output folders "<root>/Result/<store.folderCode>/<product>"
 * for every store (using each store's custom root when configured, otherwise `defaultResultRoot`).
 * Also reads `.zeplao-index.json` per unique root and detects legacy flat `Result/<product>` folders.
 */
export async function inspectStoreResultFolders(defaultResultRoot, stores = [], customRootsByStoreId = new Map()) {
  const storeScanMap = new Map();
  const rootHandles = new Set();
  if (defaultResultRoot) rootHandles.add(defaultResultRoot);
  for (const store of stores) {
    const custom = customRootsByStoreId?.get?.(store.id);
    if (custom) rootHandles.add(custom);
  }

  // Read index from each distinct root in parallel and merge in root order.
  const indexByRoot = new Map();
  const mergedIndex = createEmptyResultIndex();
  const rootList = [...rootHandles];
  const rootIndexes = await Promise.all(rootList.map(async (root) => [root, await readResultIndex(root)]));
  for (const [root, idx] of rootIndexes) {
    indexByRoot.set(root, idx);
    Object.assign(mergedIndex.aiCache, idx.aiCache);
    for (const [storeKey, storeRecord] of Object.entries(idx.records ?? {})) {
      mergedIndex.records[storeKey] = storeRecord;
    }
    if (idx.updatedAt && (!mergedIndex.updatedAt || idx.updatedAt > mergedIndex.updatedAt)) {
      mergedIndex.updatedAt = idx.updatedAt;
    }
  }

  await Promise.all(stores.map(async (store) => {
    const root = customRootsByStoreId?.get?.(store.id) || defaultResultRoot;
    if (!root) {
      storeScanMap.set(store.id, new Map());
      return;
    }
    const resultDir = await findChildDirectory(root, COLLECTION_FOLDER_NAME);
    const storeDir = resultDir ? await findChildDirectory(resultDir, store.folderCode) : null;
    const productMap = await inspectProductSubfolders(storeDir);
    storeScanMap.set(store.id, productMap);
  }));

  // Legacy flat Result/<product> scan (excluding store folder codes so they aren't double-counted).
  let legacyResultMap = new Map();
  if (defaultResultRoot) {
    const storeCodes = new Set(stores.map((store) => store.folderCode.toLowerCase()));
    legacyResultMap = await inspectResultFolder(defaultResultRoot, { excludeNames: storeCodes });
  }

  return { storeScanMap, legacyResultMap, indexData: mergedIndex, indexByRoot };
}

/** Reads a saved image File from "<root>/Result/[<storeFolderCode>/]<productFolderName>/<fileName>". */
export async function readOutputImageFile(resultRoot, storeFolderCode, productFolderName, fileName) {
  if (!resultRoot || !productFolderName || !fileName) return null;
  const resultDir = await findChildDirectory(resultRoot, COLLECTION_FOLDER_NAME);
  if (!resultDir) return null;
  const container = storeFolderCode ? await findChildDirectory(resultDir, storeFolderCode) : resultDir;
  if (!container) return null;
  const productDir = await findChildDirectory(container, productFolderName);
  if (!productDir) return null;
  const fileHandle = await productDir.getFileHandle(fileName);
  return fileHandle.getFile();
}

/**
 * Safely renames a saved JPG file inside "<root>/Result/[<storeFolderCode>/]<productFolderName>/".
 * Checks safe slug syntax, rejects collisions (case-insensitive), and uses copy+remove fallback if move() is unavailable.
 */
export async function renameOutputImageFile(resultRoot, storeFolderCode, productFolderName, oldFileName, newBaseName) {
  if (!resultRoot) throw new FolderAccessError('not_found', 'Chưa chọn nơi lưu Result.');
  const ext = /\.webp$/i.test(String(oldFileName ?? '')) ? 'webp' : OUTPUT_EXTENSION;
  const cleanBase = String(newBaseName ?? '').trim().replace(/\.(?:jpg|webp)$/i, '');
  const targetName = `${cleanBase}.${ext}`;
  if (!SAFE_FILE_NAME.test(targetName)) {
    throw new FolderAccessError('write_failed', 'Tên file chỉ dùng chữ thường không dấu, số và dấu gạch ngang (ví dụ: may-khoan-mat-truoc).');
  }

  const resultDir = await findChildDirectory(resultRoot, COLLECTION_FOLDER_NAME);
  const container = resultDir && storeFolderCode ? await findChildDirectory(resultDir, storeFolderCode) : resultDir;
  const productDir = container ? await findChildDirectory(container, productFolderName) : null;
  if (!productDir) {
    throw new FolderAccessError('not_found', 'Không tìm thấy thư mục ảnh kết quả trên máy.');
  }
  if (oldFileName.toLowerCase() === targetName.toLowerCase()) {
    return oldFileName;
  }

  if (await entryExists(productDir, targetName)) {
    throw new FolderAccessError('rename_conflict', `File “${targetName}” đã tồn tại trong thư mục này.`);
  }

  const oldHandle = await productDir.getFileHandle(oldFileName);
  if (typeof oldHandle.move === 'function') {
    try {
      await oldHandle.move(productDir, targetName);
      return targetName;
    } catch (error) {
      if (error?.name !== 'NotSupportedError' && error?.name !== 'TypeError') {
        throw error;
      }
    }
  }

  const file = await oldHandle.getFile();
  const newHandle = await productDir.getFileHandle(targetName, { create: true });
  let writable = null;
  try {
    writable = await newHandle.createWritable();
    await writable.write(file);
    await writable.close();
  } catch (error) {
    await writable?.abort?.().catch(() => {});
    await productDir.removeEntry(targetName).catch(() => {});
    throw error;
  }
  await productDir.removeEntry(oldFileName);
  return targetName;
}

/**
 * Output: <chosen root>/Result/[<storeFolderCode>/]<source folder name>/*.jpg.
 * Assign distinct product folders before workers start, even for equal names.
 * Directories are created only when the first output is actually written.
 */
export function createResultCollection(rootHandle, products, { storeFolderCode = null } = {}) {
  let resultTask = null;
  let storeTask = null;
  let resultFolderName = COLLECTION_FOLDER_NAME;
  let actualStoreFolderName = storeFolderCode || null;
  const used = new Set();
  const sourceNames = new Set(products.map((product) => product.folderName.toLowerCase()));
  const writers = new Map();
  for (const product of products) {
    const base = product.folderName;
    let folderName = base;
    for (let suffix = 2; used.has(folderName.toLowerCase()) || (folderName !== base && sourceNames.has(folderName.toLowerCase())); suffix += 1) {
      folderName = `${base} (${suffix})`;
    }
    used.add(folderName.toLowerCase());
    let actualFolderName = folderName;
    const writer = createNamedFolderWriter(null, { resolveDirectory: async () => {
      // Share the creation task so parallel products cannot race to create Result or Result/<Store>.
      resultTask ??= ensureChildDirectory(rootHandle, COLLECTION_FOLDER_NAME).catch((error) => {
        resultTask = null;
        throw error;
      });
      const result = await resultTask;
      resultFolderName = result.name;
      let container = result;
      if (storeFolderCode) {
        storeTask ??= ensureChildDirectory(result, storeFolderCode).catch((error) => {
          storeTask = null;
          throw error;
        });
        container = await storeTask;
        actualStoreFolderName = container.name;
      }
      const directory = await ensureChildDirectory(container, folderName);
      actualFolderName = directory.name;
      return directory;
    } });
    writers.set(product.id, {
      write: (...args) => writer.write(...args),
      get folderPath() {
        return actualStoreFolderName
          ? `${rootHandle.name}/${resultFolderName}/${actualStoreFolderName}/${actualFolderName}`
          : `${rootHandle.name}/${resultFolderName}/${actualFolderName}`;
      },
    });
  }
  return writers;
}
