// /watermark/auto: folder scanning, "Named" writer and naming rules, on in-memory handles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JPEG, PNG, WEBP, makeTree } from './fixtures/fakeFileSystem.mjs';
import {
  classifyFileError,
  createNamedFolderWriter,
  createResultCollection,
  getDroppedDirectories,
  getFolderAccessSupport,
  getWritePermission,
  inspectResultFolder,
  isSameFolder,
  pickDirectory,
  readSourceFile,
  renameChildDirectory,
  scanParentFolder,
  scanProductFolder,
} from '../src/utils/productFolderAccess.js';
import {
  fallbackBaseName,
  nextAvailableFileName,
  normalizeProductName,
  outputBaseName,
  validateProductName,
} from '../src/utils/watermarkAutoNaming.js';

const blob = (text = 'jpeg') => new Blob([text], { type: 'image/jpeg' });

test('multi-folder drop captures all handles before the event expires and isolates failures', async () => {
  const folder2 = makeTree('Sản phẩm 2', {});
  const folder10 = makeTree('Sản phẩm 10', {});
  let active = true;
  let calls = 0;
  const item = (handle) => ({
    kind: 'file',
    getAsFileSystemHandle() {
      assert.equal(active, true, 'must capture during the drop event');
      calls += 1;
      return Promise.resolve(handle);
    },
  });
  const pending = getDroppedDirectories({ items: [
    item(folder10), item(folder2), item({ kind: 'file', name: 'a.jpg' }), item(null),
    { kind: 'file', getAsFileSystemHandle: () => Promise.reject(new Error('unreadable')) },
    { kind: 'file', getAsFileSystemHandle() { throw new Error('blocked'); } },
    { kind: 'string', getAsFileSystemHandle() { assert.fail('ignore text'); } },
  ] });
  active = false;
  assert.equal(calls, 4);
  assert.deepEqual(await pending, { handles: [folder2, folder10], ignoredFiles: 1, failed: 3 });
});

test('folder drop explains unavailable handle API without substituting read-only file entries', async () => {
  for (const data of [null, { items: [] }, { items: [{ kind: 'file' }] }]) {
    await assert.rejects(getDroppedDirectories(data), (error) => error.code === 'drop_unsupported');
  }
});

test('product scan: direct images only, natural order, Named and nested folders skipped, broken files counted', async () => {
  const root = makeTree('SanPham', {
    'Máy khoan': {
      'IMG_10.jpg': JPEG, 'IMG_2.JPG': JPEG, 'IMG_1.png': PNG, 'b.webp': WEBP,
      'fake.jpg': [1, 2, 3, 4], 'empty.png': [], 'notes.txt': [65], 'clip.heic': JPEG, 'Thumbs.db': [0], '.DS_Store': [0],
      named: { 'old.jpg': JPEG }, 'Phụ kiện': { 'IMG_99.jpg': JPEG },
    },
  });
  const scan = await scanProductFolder(root.file('Máy khoan').handle, { relativePath: 'SanPham/Máy khoan' });
  assert.deepEqual(scan.images.map((image) => image.name), ['b.webp', 'IMG_1.png', 'IMG_2.JPG', 'IMG_10.jpg']);
  assert.equal(scan.unsupported, 2, 'txt + heic');
  assert.equal(scan.invalid, 2, 'wrong signature + empty file');
  assert.equal(scan.nestedFolders, 1);
  assert.equal(scan.namedHandle?.name, 'named', 'existing lowercase result folder is reused, not read');
  assert.equal(scan.namedIsFile, false);
  assert.equal(scan.relativePath, 'SanPham/Máy khoan');
  assert.ok(scan.images.every((image) => image.size > 0 && Number.isFinite(image.lastModified)));
});

test('parent scan: every direct sub-folder is a product; root images and Named are skipped', async () => {
  const root = makeTree('SanPham', {
    'Máy mài 10': { 'a.jpg': JPEG }, 'Máy mài 2': { 'a.jpg': JPEG }, Named: { 'x.jpg': JPEG }, Trống: {},
    'root-1.jpg': JPEG, 'root-2.png': PNG, 'readme.txt': [65],
  });
  const result = await scanParentFolder(root);
  assert.deepEqual(result.products.map((product) => product.folderName), ['Máy mài 2', 'Máy mài 10', 'Trống']);
  assert.deepEqual(result.products.map((product) => product.relativePath), ['SanPham/Máy mài 2', 'SanPham/Máy mài 10', 'SanPham/Trống']);
  assert.equal(result.rootImages, 2);
  assert.equal(result.namedSkipped, 1);
  assert.equal(result.products[2].images.length, 0);
});

test('a file called "Named" is reported and blocks creating the result folder', async () => {
  const root = makeTree('P', { 'a.jpg': JPEG, Named: [1, 2] });
  const scan = await scanProductFolder(root);
  assert.equal(scan.namedIsFile, true);
  const writer = createNamedFolderWriter(root);
  await assert.rejects(writer.write('p-a', blob()), (error) => classifyFileError(error) === 'named_is_file');
});

test('writer: creates Named only on the first save, never overwrites, suffixes case-insensitively across batches', async () => {
  const root = makeTree('Máy khoan', { 'a.jpg': JPEG });
  const writer = createNamedFolderWriter(root);
  assert.equal(root.file('Named'), undefined, 'nothing created before a save');
  assert.equal(await writer.write('may-khoan-mat-truoc', blob('1')), 'may-khoan-mat-truoc.jpg');
  assert.equal(await writer.write('may-khoan-mat-truoc', blob('2')), 'may-khoan-mat-truoc-2.jpg');
  // Another program creates the next name between two saves: the writer re-checks right before creating.
  root.file('Named').handle.addFile('MAY-KHOAN-MAT-TRUOC-3.JPG', JPEG);
  assert.equal(await writer.write('may-khoan-mat-truoc', blob('3')), 'may-khoan-mat-truoc-4.jpg');
  const named = root.file('Named').handle;
  assert.deepEqual([...named.children.keys()].sort(), ['MAY-KHOAN-MAT-TRUOC-3.JPG', 'may-khoan-mat-truoc-2.jpg', 'may-khoan-mat-truoc-4.jpg', 'may-khoan-mat-truoc.jpg']);
  assert.equal(await named.file('may-khoan-mat-truoc.jpg').data.text(), '1', 'first file kept');
});

test('writer: reuses an existing "named" folder and avoids names already on disk', async () => {
  const root = makeTree('P', { 'a.jpg': JPEG, named: { 'p-toan-canh.jpg': JPEG, 'P-TOAN-CANH-2.jpg': JPEG } });
  const scan = await scanProductFolder(root);
  const writer = createNamedFolderWriter(root, { namedHandle: scan.namedHandle });
  assert.equal(await writer.write('p-toan-canh', blob()), 'p-toan-canh-3.jpg');
  assert.equal(root.children.size, 2, 'no second result folder');
  assert.equal(writer.folderName, 'named');
  // Even without the scanned handle the writer finds it.
  const late = createNamedFolderWriter(root);
  assert.equal(await late.write('p-toan-canh', blob()), 'p-toan-canh-4.jpg');
});

test('writer: a failed write removes only its own unfinished file and a retry may reuse the name', async () => {
  const root = makeTree('P', { 'a.jpg': JPEG, Named: { 'keep.jpg': JPEG } });
  const writer = createNamedFolderWriter(root);
  root.fs.failClose = (name) => (name === 'p-a.jpg' ? new DOMException('disk', 'QuotaExceededError') : null);
  const error = await writer.write('p-a', blob()).catch((caught) => caught);
  assert.equal(classifyFileError(error), 'disk_full');
  assert.equal(error.attemptedName, 'p-a.jpg');
  const named = root.file('Named').handle;
  assert.deepEqual([...named.children.keys()], ['keep.jpg'], 'unfinished file removed, existing file untouched');
  root.fs.failClose = null;
  assert.equal(await writer.write('p-a', blob(), { preferredName: error.attemptedName }), 'p-a.jpg');
  // A name this writer did not reserve is never forced.
  assert.equal(await writer.write('keep', blob(), { preferredName: 'keep.jpg' }), 'keep-2.jpg');
});

test('writer rejects unsafe names instead of writing outside Named', async () => {
  const root = makeTree('P', {});
  const writer = createNamedFolderWriter(root);
  for (const base of ['../evil', 'a/b', '..', 'Có Dấu']) {
    await assert.rejects(writer.write(base, blob()), /Tên file không hợp lệ/);
  }
  assert.equal(root.fs.writes.length, 0);
});

test('source snapshot: edited or deleted files are reported as changed', async () => {
  const root = makeTree('P', { 'a.jpg': JPEG });
  const [image] = (await scanProductFolder(root)).images;
  assert.equal((await readSourceFile(image)).name, 'a.jpg');
  root.addFile('a.jpg', [...JPEG, 1]);
  await assert.rejects(readSourceFile(image), (error) => error.code === 'source_changed');
  root.children.clear();
  await assert.rejects(readSourceFile(image), (error) => error.code === 'source_changed');
});

test('Result collection: original product names, distinct destinations and independent parallel writes', async () => {
  const root = makeTree('Output', { result: { 'Máy khoan': { 'may-anh.jpg': JPEG } } });
  const writers = createResultCollection(root, [
    { id: 'p1', folderName: 'Máy khoan' }, { id: 'p2', folderName: 'Máy khoan' }, { id: 'p3', folderName: 'Máy khoan (2)' },
  ]);
  assert.equal(root.file('result').handle.children.size, 1, 'creating writers does not create product folders');
  const names = await Promise.all([...writers.values()].map((writer, index) => writer.write('may-anh', blob(String(index)))));
  assert.deepEqual(names, ['may-anh-2.jpg', 'may-anh.jpg', 'may-anh.jpg']);
  const result = root.file('result').handle;
  assert.deepEqual([...result.children.keys()].sort(), ['Máy khoan', 'Máy khoan (2)', 'Máy khoan (3)']);
  assert.equal(await result.file('Máy khoan (3)').handle.file('may-anh.jpg').data.text(), '1');
  assert.equal(await result.file('Máy khoan (2)').handle.file('may-anh.jpg').data.text(), '2');
  assert.equal(result.file('Máy khoan').handle.file('Named'), undefined, 'images go directly inside Result/product');
  assert.equal(root.file('result').handle.file('Máy khoan').handle.file('may-anh.jpg').committed, true, 'old file retained');
});

test('Result collection: file conflicts fail clearly and a corrected destination can be retried', async () => {
  const root = makeTree('Output', { Result: [1, 2] });
  const writer = createResultCollection(root, [{ id: 'p1', folderName: 'Máy' }]).get('p1');
  await assert.rejects(writer.write('may-anh', blob()), (error) => error.code === 'result_is_file');
  assert.equal(root.file('Result').kind, 'file', 'conflicting file never replaced');
  await root.removeEntry('Result');
  const result = root.addDir('Result');
  result.addFile('Máy', [1]);
  await assert.rejects(writer.write('may-anh', blob()), (error) => error.code === 'result_is_file');
  await result.removeEntry('Máy');
  assert.equal(await writer.write('may-anh', blob()), 'may-anh.jpg');
});

test('scans skip both Named and Result so generated outputs cannot become input products', async () => {
  const root = makeTree('P', { Máy: { 'a.jpg': JPEG, Result: { 'copy.jpg': JPEG } }, RESULT: { Máy: { 'copy.jpg': JPEG } }, Named: { 'copy.jpg': JPEG } });
  const scan = await scanParentFolder(root);
  assert.deepEqual(scan.products.map((product) => product.folderName), ['Máy']);
  assert.equal(scan.namedSkipped, 2);
  assert.equal(scan.products[0].nestedFolders, 0);
  assert.deepEqual(scan.products[0].images.map((image) => image.name), ['a.jpg']);
});

test('permissions: query without prompting, request only when asked, errors count as denied', async () => {
  const root = makeTree('P', {});
  root.fs.permission = 'prompt';
  assert.equal(await getWritePermission(root), 'prompt');
  assert.deepEqual(root.fs.requests, []);
  root.fs.grantOnRequest = true;
  assert.equal(await getWritePermission(root, { request: true }), 'granted');
  assert.deepEqual(root.fs.requests, ['P']);
  assert.equal(await getWritePermission({ queryPermission: async () => { throw new Error('x'); } }), 'denied');
});

test('folder identity uses isSameEntry; equal names are different folders', async () => {
  const root = makeTree('R', { A: { Máy: {} }, B: { Máy: {} } });
  const a = root.file('A').handle.file('Máy').handle;
  const b = root.file('B').handle.file('Máy').handle;
  assert.equal(await isSameFolder(a, a), true);
  assert.equal(await isSameFolder(a, b), false);
});

test('support detection and picker cancel', async () => {
  assert.deepEqual(getFolderAccessSupport({ isSecureContext: false, showDirectoryPicker() {} }), { supported: false, reason: 'insecure' });
  assert.deepEqual(getFolderAccessSupport({ isSecureContext: true }), { supported: false, reason: 'no_picker' });
  assert.deepEqual(getFolderAccessSupport({ isSecureContext: true, showDirectoryPicker() {} }), { supported: true, reason: null });
  const calls = [];
  const win = { showDirectoryPicker: async (options) => { calls.push(options); throw new DOMException('closed', 'AbortError'); } };
  assert.equal(await pickDirectory(win), null);
  assert.equal(calls[0].mode, 'readwrite');
});

test('naming: folder names are sent as written, limits are explicit, files are Windows-safe slugs', () => {
  assert.equal(normalizeProductName('  Máy khoan\tBosch   GSB 13 RE  '), 'Máy khoan Bosch GSB 13 RE');
  assert.equal(normalizeProductName('Máy'), 'Máy', 'NFC');
  assert.equal(validateProductName('Máy khoan'), null);
  assert.match(validateProductName('x'.repeat(151)), /tối đa 150/);
  assert.match(validateProductName('!!!'), /chữ cái hoặc chữ số/);
  assert.equal(outputBaseName('may-khoan-bosch-goc-nhin-mat-truoc', 'Máy khoan Bosch', 1), 'may-khoan-bosch-goc-nhin-mat-truoc');
  assert.equal(outputBaseName('may-khoan-bosch-7', 'Máy khoan Bosch', 7), 'may-khoan-bosch-007', 'server fallback becomes padded');
  assert.equal(outputBaseName('', 'Máy khoan Bosch', 12), 'may-khoan-bosch-012');
  assert.equal(outputBaseName('con', 'Con', 1), 'con-anh');
  assert.equal(fallbackBaseName('!!!', 3), 'anh-san-pham-003');
  assert.equal(nextAvailableFileName('a', new Set(['a.jpg', 'a-2.jpg'])), 'a-3.jpg');
});

test('renameChildDirectory: copies all files and subfolders, removes old folder, handles case-only rename and rolls back on failure', async () => {
  const root = makeTree('SanPham', {
    'may khoan cu': { 'IMG_1.jpg': JPEG, 'notes.txt': [65, 66], Sub: { 'extra.png': PNG } },
    'Da ton tai': { 'a.jpg': JPEG },
  });
  await assert.rejects(
    () => renameChildDirectory(root, 'may khoan cu', 'da ton tai'),
    (error) => error.code === 'rename_conflict',
  );
  assert.ok(root.file('may khoan cu'), 'source untouched on conflict');

  const renamed = await renameChildDirectory(root, 'may khoan cu', 'Máy khoan Bosch');
  assert.equal(renamed.name, 'Máy khoan Bosch');
  assert.equal(root.file('may khoan cu'), undefined);
  assert.ok(root.file('Máy khoan Bosch').handle.file('IMG_1.jpg'));
  assert.ok(root.file('Máy khoan Bosch').handle.file('notes.txt'));
  assert.ok(root.file('Máy khoan Bosch').handle.file('Sub').handle.file('extra.png'));

  // Case-only rename updates spelling safely.
  const cased = await renameChildDirectory(root, 'Máy khoan Bosch', 'MÁY KHOAN BOSCH');
  assert.equal(cased.name, 'MÁY KHOAN BOSCH');
  assert.ok(root.file('MÁY KHOAN BOSCH').handle.file('IMG_1.jpg'));

  // Copy failure leaves original intact and cleans up partial destination.
  root.fs.failWrite = (name) => (name === 'notes.txt' ? new DOMException('full', 'QuotaExceededError') : null);
  await assert.rejects(() => renameChildDirectory(root, 'MÁY KHOAN BOSCH', 'Đổi thất bại'), /full/);
  root.fs.failWrite = null;
  assert.ok(root.file('MÁY KHOAN BOSCH').handle.file('IMG_1.jpg'), 'source preserved on copy failure');
  assert.equal(root.file('Đổi thất bại'), undefined, 'partial target cleaned up');
});

test('inspectResultFolder counts supported images per Result subfolder case-insensitively', async () => {
  const root = makeTree('SanPham', {
    result: {
      'Máy khoan': { 'a.jpg': JPEG, 'b.png': PNG, 'readme.txt': [65], 'Thumbs.db': [0] },
      'Trống': {},
      'file-in-result.jpg': JPEG,
    },
  });
  const map = await inspectResultFolder(root);
  assert.deepEqual(map.get('máy khoan'), { folderName: 'Máy khoan', imageCount: 2 });
  assert.deepEqual(map.get('trống'), { folderName: 'Trống', imageCount: 0 });
  assert.equal(map.has('file-in-result.jpg'), false);
});

test('renameChildDirectory moves files without copying when file.move is available, rolls back moves on failure, and falls back on NotSupportedError', async () => {
  const attachMove = (dir, { failOn = null, notSupportedOn = null, movedLog = null } = {}) => {
    for (const entry of dir.children.values()) {
      if (entry.kind === 'directory') {
        attachMove(entry.handle, { failOn, notSupportedOn, movedLog });
        continue;
      }
      entry.handle.move = async (dstDir, nextName = entry.handle.name) => {
        if (notSupportedOn?.(entry.handle.name)) throw new DOMException('unsupported', 'NotSupportedError');
        if (failOn) {
          const failure = failOn(entry.handle.name, dstDir);
          if (failure) throw failure;
        }
        const current = entry.handle.parent.children.get(entry.handle.name);
        entry.handle.parent.children.delete(entry.handle.name);
        entry.handle.parent = dstDir;
        entry.handle.name = nextName;
        dstDir.children.set(nextName, current);
        movedLog?.push(`${dstDir.name}/${nextName}`);
      };
    }
  };

  const root = makeTree('SanPham', {
    'SP Cu': { 'a.jpg': JPEG, 'b.jpg': JPEG, Sub: { 'c.png': PNG } },
    'SP Fallback': { 'a.jpg': JPEG, 'b.jpg': JPEG },
  });

  const movedLog = [];
  attachMove(root.file('SP Cu').handle, { movedLog });
  const renamed = await renameChildDirectory(root, 'SP Cu', 'SP Moi');
  assert.equal(renamed.name, 'SP Moi');
  assert.equal(root.file('SP Cu'), undefined);
  assert.equal(root.fs.writes.length, 0, 'no file bytes copied when file.move succeeds');
  assert.equal(movedLog.length, 3);
  assert.ok(renamed.file('a.jpg') && renamed.file('b.jpg') && renamed.file('Sub').handle.file('c.png'));

  // Rollback moved files back to source if a later file fails to move.
  attachMove(renamed, {
    failOn: (name, dstDir) => (dstDir.name === 'SP Loi' && name === 'b.jpg' ? new DOMException('locked', 'NoModificationAllowedError') : null),
  });
  await assert.rejects(() => renameChildDirectory(root, 'SP Moi', 'SP Loi'), /locked/);
  assert.equal(root.file('SP Loi'), undefined, 'partial destination removed after rollback');
  assert.ok(renamed.file('a.jpg') && renamed.file('b.jpg'), 'previously moved files returned to source');
  assert.ok(renamed.file('Sub').handle.file('c.png'), 'nested file remains intact');

  // Fallback to copy when file.move throws NotSupportedError for a file.
  const fallbackMoved = [];
  attachMove(root.file('SP Fallback').handle, {
    notSupportedOn: (name) => name === 'a.jpg',
    movedLog: fallbackMoved,
  });
  const fallbackRenamed = await renameChildDirectory(root, 'SP Fallback', 'SP Sau Fallback');
  assert.deepEqual(fallbackMoved, ['SP Sau Fallback/b.jpg']);
  assert.equal(root.fs.writes.length, 1, 'only unsupported file used copy fallback');
  assert.ok(fallbackRenamed.file('a.jpg') && fallbackRenamed.file('b.jpg'));
});

test('scanProductFolder with knownImageNames skips redundant header reads while refreshing file handles', async () => {
  const root = makeTree('SanPham', {
    'May Khoan': { 'a.jpg': JPEG, 'b.png': PNG, 'broken.jpg': [] },
  });
  const folder = root.file('May Khoan').handle;
  const scan = await scanProductFolder(folder, {
    relativePath: 'SanPham/May Khoan',
    knownImageNames: new Set(['a.jpg', 'b.png']),
  });
  assert.deepEqual(scan.images.map((image) => image.name), ['a.jpg', 'b.png']);
  assert.equal(scan.invalid, 1, 'zero-byte file still rejected');
});
