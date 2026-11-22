import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import {
  HaravanUploaderService,
  cleanFolderPath,
  formatHistoryExport,
  isHaravanLoginUrl,
  loadUploadHistory,
  normalizeHaravanFilesUrl,
  scanImagesRecursive,
} from '../server/haravanUploader.mjs';
import { HaravanSitesStore } from '../server/haravanSitesStore.mjs';
import { createHaravanUploadMiddleware } from '../server/haravanUploadMiddleware.mjs';

function createTempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'haravan-uploader-test-'));
}

function createFakeContext({ pageUrl = 'https://minhtriet-com-vn.myharavan.com/admin/settings/files', onSetInputFiles } = {}) {
  const pageEvents = new EventEmitter();
  let currentUrl = pageUrl;
  let closed = false;

  const page = {
    url: () => currentUrl,
    isClosed: () => closed,
    goto: async () => {},
    bringToFront: async () => {},
    on: (event, fn) => pageEvents.on(event, fn),
    off: (event, fn) => pageEvents.off(event, fn),
    locator: () => ({
      first: () => ({
        waitFor: async () => {},
        setInputFiles: async (filePaths) => {
          if (onSetInputFiles) {
            await onSetInputFiles(filePaths, pageEvents);
          } else {
            for (const filePath of filePaths) {
              const fileName = path.basename(filePath);
              queueMicrotask(() => {
                pageEvents.emit('response', {
                  url: () => 'https://minhtriet-com-vn.myharavan.com/admin/call/com_api/files/media/storage/upload',
                  request: () => ({ method: () => 'POST' }),
                  ok: () => true,
                  status: () => 200,
                  json: async () => ({
                    data: {
                      data: {
                        id: Math.floor(Math.random() * 1000000),
                        fileName,
                        url: `https://cdn.hstatic.net/files/1000033760/file/${encodeURIComponent(fileName)}`,
                        createdDate: '2026-11-22T03:07:07.639Z',
                      },
                      hasError: false,
                      errorMessage: null,
                    },
                  }),
                });
              });
            }
          }
        },
      }),
    }),
  };

  const contextEvents = new EventEmitter();
  return {
    pages: () => [page],
    newPage: async () => page,
    on: (event, fn) => contextEvents.on(event, fn),
    close: async () => {
      closed = true;
      contextEvents.emit('close');
    },
    setUrl: (url) => { currentUrl = url; },
  };
}

test('normalizes Haravan URLs and cleans quoted Windows folder paths', () => {
  assert.equal(
    normalizeHaravanFilesUrl('minhtriet-com-vn.myharavan.com'),
    'https://minhtriet-com-vn.myharavan.com/admin/settings/files',
  );
  assert.equal(
    normalizeHaravanFilesUrl('https://minhtriet-com-vn.myharavan.com/admin/settings/files/'),
    'https://minhtriet-com-vn.myharavan.com/admin/settings/files',
  );
  assert.equal(
    cleanFolderPath('"C:\\Users\\admin\\Desktop\\New folder (50)\\Result"'),
    'C:\\Users\\admin\\Desktop\\New folder (50)\\Result',
  );
  assert.equal(isHaravanLoginUrl('https://accounts.haravan.com/login'), true);
  assert.equal(isHaravanLoginUrl('https://minhtriet-com-vn.myharavan.com/admin/settings/files'), false);
});

test('scans subdirectories recursively with spaces and Vietnamese names and detects duplicates', () => {
  const tmpDir = createTempWorkspace();
  try {
    const nestedDir = path.join(tmpDir, 'New folder (50)', 'Result', 'Bộ khoan búa pin 18V Makita');
    const nestedDir2 = path.join(tmpDir, 'New folder (50)', 'Result', 'Máy cắt cầm tay');
    fs.mkdirSync(nestedDir, { recursive: true });
    fs.mkdirSync(nestedDir2, { recursive: true });

    fs.writeFileSync(path.join(nestedDir, 'anh-1.jpg'), 'fake-jpg');
    fs.writeFileSync(path.join(nestedDir, 'anh-2.PNG'), 'fake-png');
    fs.writeFileSync(path.join(nestedDir, 'note.txt'), 'ignore-me');
    fs.writeFileSync(path.join(nestedDir2, 'anh-1.jpg'), 'duplicate-name');
    fs.writeFileSync(path.join(nestedDir2, 'anh-3.webp'), 'fake-webp');

    const scanned = scanImagesRecursive(path.join(tmpDir, 'New folder (50)', 'Result'));
    assert.equal(scanned.files.length, 4);
    assert.equal(scanned.duplicateNames.length, 1);
    assert.equal(scanned.duplicateNames[0].fileName, 'anh-1.jpg');
    assert.equal(scanned.duplicateNames[0].count, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('uploads batch, persists CDN URLs to history, and skips uploaded files on re-run', async () => {
  const tmpDir = createTempWorkspace();
  try {
    const imgDir = path.join(tmpDir, 'Ảnh sản phẩm');
    fs.mkdirSync(imgDir, { recursive: true });
    for (let i = 1; i <= 5; i++) {
      fs.writeFileSync(path.join(imgDir, `san-pham-${i}.jpg`), `img-${i}`);
    }

    const historyPath = path.join(tmpDir, 'upload-history.json');
    const profileDir = path.join(tmpDir, '.haravan-profile');
    const service = new HaravanUploaderService({
      historyPath,
      profileDir,
      batchDelayMs: 0,
      launchContext: async () => createFakeContext(),
    });

    await service.startUpload({ folderPath: imgDir, batchSize: 3, skipUploaded: true, headless: true });
    await service.activeUploadPromise;

    const afterFirst = service.getSnapshot();
    assert.equal(afterFirst.status, 'completed');
    assert.equal(afterFirst.uploadedCount, 5);
    assert.equal(afterFirst.failedCount, 0);
    assert.equal(afterFirst.historyCount, 5);

    const savedHistory = loadUploadHistory(historyPath);
    assert.match(savedHistory['san-pham-1.jpg'].url, /^https:\/\/cdn\.hstatic\.net\/files\/1000033760\/file\//);

    // Re-run with skipUploaded: true -> all 5 skipped
    const secondRun = await service.startUpload({ folderPath: imgDir, batchSize: 3, skipUploaded: true, headless: true });
    assert.equal(secondRun.status, 'completed');
    assert.equal(secondRun.skippedCount, 5);
    assert.equal(secondRun.pendingTotal, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('stopUpload stops safely after current batch and preserves uploaded history', async () => {
  const tmpDir = createTempWorkspace();
  try {
    const imgDir = path.join(tmpDir, 'images');
    fs.mkdirSync(imgDir, { recursive: true });
    for (let i = 1; i <= 4; i++) {
      fs.writeFileSync(path.join(imgDir, `img-${i}.jpg`), `data-${i}`);
    }

    const historyPath = path.join(tmpDir, 'upload-history.json');
    let service;
    let batchCounter = 0;

    service = new HaravanUploaderService({
      historyPath,
      profileDir: path.join(tmpDir, '.haravan-profile'),
      batchDelayMs: 0,
      launchContext: async () => createFakeContext({
        onSetInputFiles: async (filePaths, pageEvents) => {
          batchCounter++;
          if (batchCounter === 1) {
            service.stopUpload();
          }
          for (const fp of filePaths) {
            const fileName = path.basename(fp);
            queueMicrotask(() => {
              pageEvents.emit('response', {
                url: () => 'https://minhtriet-com-vn.myharavan.com/admin/call/com_api/files/media/storage/upload',
                request: () => ({ method: () => 'POST' }),
                ok: () => true,
                status: () => 200,
                json: async () => ({
                  data: {
                    data: { id: 100 + batchCounter, fileName, url: `https://cdn.hstatic.net/files/1000033760/file/${fileName}` },
                    hasError: false,
                  },
                }),
              });
            });
          }
        },
      }),
    });

    await service.startUpload({ folderPath: imgDir, batchSize: 2, skipUploaded: true, headless: true });
    await service.activeUploadPromise;

    const snap = service.getSnapshot();
    assert.equal(snap.status, 'stopped');
    assert.equal(snap.uploadedCount, 2);
    assert.equal(Object.keys(loadUploadHistory(historyPath)).length, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('reports NEED_LOGIN when redirected to Haravan login in headless mode', async () => {
  const tmpDir = createTempWorkspace();
  try {
    const imgDir = path.join(tmpDir, 'images');
    fs.mkdirSync(imgDir, { recursive: true });
    fs.writeFileSync(path.join(imgDir, 'a.jpg'), 'data');

    const service = new HaravanUploaderService({
      historyPath: path.join(tmpDir, 'upload-history.json'),
      profileDir: path.join(tmpDir, '.haravan-profile'),
      batchDelayMs: 0,
      launchContext: async () => createFakeContext({ pageUrl: 'https://accounts.haravan.com/login' }),
    });

    await service.startUpload({ folderPath: imgDir, batchSize: 5, headless: true });
    await service.activeUploadPromise;

    const snap = service.getSnapshot();
    assert.equal(snap.status, 'error');
    assert.equal(snap.errorCode, 'NEED_LOGIN');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('exports history as JSON and CSV and serves HTTP middleware endpoints', async () => {
  const tmpDir = createTempWorkspace();
  try {
    const imgDir = path.join(tmpDir, 'imgs');
    fs.mkdirSync(imgDir, { recursive: true });
    fs.writeFileSync(path.join(imgDir, 'test,name.jpg'), 'x');

    const historyPath = path.join(tmpDir, 'upload-history.json');
    fs.writeFileSync(historyPath, JSON.stringify({
      'test,name.jpg': {
        id: 42,
        url: 'https://cdn.hstatic.net/files/1000033760/file/test,name.jpg',
        uploadedAt: '2026-11-22T03:07:07.639Z',
      },
    }));

    const csv = formatHistoryExport(loadUploadHistory(historyPath), 'csv');
    assert.ok(csv.body.startsWith('\uFEFFfileName,cdnUrl,id,uploadedAt'));
    assert.match(csv.body, /"test,name\.jpg"/);

    const service = new HaravanUploaderService({ historyPath, profileDir: path.join(tmpDir, '.haravan-profile') });
    const sitesStore = new HaravanSitesStore({ filePath: path.join(tmpDir, 'haravan-sites.json') });
    const middleware = createHaravanUploadMiddleware(service, {
      sitesStore,
      pickFolder: async (initialPath) => ({ cancelled: false, folderPath: initialPath || imgDir }),
    });
    const server = http.createServer((req, res) => middleware(req, res, () => {
      res.statusCode = 404;
      res.end();
    }));

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    try {
      const scanRes = await fetch(`http://127.0.0.1:${port}/api/haravan/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderPath: imgDir }),
      });
      const scanJson = await scanRes.json();
      assert.equal(scanRes.status, 200);
      assert.equal(scanJson.totalFiles, 1);
      assert.equal(scanJson.uploadedCount, 1);
      assert.equal(scanJson.pendingCount, 0);

      const exportRes = await fetch(`http://127.0.0.1:${port}/api/haravan/upload/export?format=json`);
      const exportJson = await exportRes.json();
      assert.equal(exportRes.status, 200);
      assert.equal(exportJson.length, 1);
      assert.equal(exportJson[0].fileName, 'test,name.jpg');

      const pickRes = await fetch(`http://127.0.0.1:${port}/api/haravan/pick-folder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initialPath: '' }),
      });
      const pickJson = await pickRes.json();
      assert.equal(pickRes.status, 200);
      assert.equal(pickJson.cancelled, false);
      assert.equal(pickJson.folderPath, imgDir);

      // Haravan sites CRUD
      const listRes = await fetch(`http://127.0.0.1:${port}/api/haravan/sites`);
      const listJson = await listRes.json();
      assert.equal(listRes.status, 200);
      assert.equal(listJson.sites.length, 1);

      const createRes = await fetch(`http://127.0.0.1:${port}/api/haravan/sites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Himarket', url: 'himarket.myharavan.com', isDefault: true }),
      });
      const createJson = await createRes.json();
      assert.equal(createRes.status, 201);
      assert.equal(createJson.site.url, 'https://himarket.myharavan.com/admin/settings/files');
      assert.equal(createJson.site.is_default, true);
      assert.equal(createJson.sites.length, 2);

      const updateRes = await fetch(`http://127.0.0.1:${port}/api/haravan/sites/${createJson.site.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Himarket VN' }),
      });
      const updateJson = await updateRes.json();
      assert.equal(updateRes.status, 200);
      assert.equal(updateJson.site.name, 'Himarket VN');

      const deleteRes = await fetch(`http://127.0.0.1:${port}/api/haravan/sites/${createJson.site.id}`, {
        method: 'DELETE',
      });
      const deleteJson = await deleteRes.json();
      assert.equal(deleteRes.status, 200);
      assert.equal(deleteJson.sites.length, 1);
      assert.equal(deleteJson.sites[0].is_default, true);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
