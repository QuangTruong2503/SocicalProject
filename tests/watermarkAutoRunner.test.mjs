// /watermark/auto queue on in-memory folders, a fake engine and a fake AI endpoint.
// Run with: node --import ./tests/aiRenameLoader.mjs --test tests/watermarkAutoRunner.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JPEG, imagesSpec, makeTree } from './fixtures/fakeFileSystem.mjs';

const { createAutoRunner, MAX_FAILED_BATCHES_IN_A_ROW, MAX_PARALLEL_PRODUCTS } = await import('../src/hooks/useWatermarkAutoProcessor.js');
const { slugifyFileName } = await import('../src/utils/aiImageNaming.js');

const CONFIG = {
  renderOptions: { size: 60, opacity: 60, margin: 2, tiled: false, logoPosition: 'center' },
  outputSize: '800x600',
  model: 'gpt-6-luna',
  prompt: 'Prompt {{productName}}',
};

const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};

async function waitFor(predicate) {
  const deadline = Date.now() + 2000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, 'queue reached the expected state');
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

/** Default AI: one name per image, "<product>-mo-ta-<position>". */
const describeAll = ({ productName, images }) => ({
  data: { items: images.map((image) => ({ imageId: image.id, suggestedName: `${slugifyFileName(productName)}-mo-ta-${image.position}`, needsReview: false })), failed: [] },
  error: null,
  code: null,
});

function setup({ picks = [], ai = describeAll, now } = {}) {
  const log = { ai: [], renders: [], resizes: [], dataUrlSources: [], segments: [], rejections: [] };
  const clock = { value: 1_000_000 };
  const engine = {
    async render(file, options, overrides) {
      const text = await file.text();
      log.renders.push({ name: file.name, text, options, overrides });
      if (file.name.includes('broken')) throw new Error('Không thể đọc ảnh. Hãy chọn một ảnh hợp lệ.');
      if (file.name.includes('huge')) throw new Error('Thiết bị không đủ bộ nhớ để xử lý ảnh này.');
      return { blob: new Blob([`wm(${file.name})`], { type: 'image/jpeg' }), thumbBlob: new Blob(['t']) };
    },
    async resize(blob, width, height) {
      log.resizes.push({ width, height });
      return new Blob([await blob.text(), `@${width}x${height}`], { type: 'image/jpeg' });
    },
  };
  const runner = createAutoRunner({
    engine,
    pickDirectory: async () => picks.shift() ?? null,
    requestNames: async (input) => {
      log.ai.push(input);
      return ai(input, log.ai.length);
    },
    createAiImageDataUrl: async (source) => {
      log.dataUrlSources.push(source);
      return 'data:image/jpeg;base64,AAAA';
    },
    checkSession: async () => true,
    schedule: (callback) => callback(),
    now: now ?? (() => clock.value),
    getSupport: () => ({ supported: true, reason: null }),
    onSegmentEnd: (summary) => log.segments.push(summary),
    onAccessRejected: (code) => log.rejections.push(code),
  });
  const resultRoot = makeTree('Output', {});
  runner.setResultRoot(resultRoot);
  return { runner, log, clock, resultRoot, snap: () => runner.getSnapshot() };
}

const resultDir = (root, name) => root.file('Result')?.handle.file(name)?.handle;

test('Excel IDs survive rescans, reject stale sessions and duplicates, and rename source folders outside Result', async () => {
  const parent = makeTree('Cha', { 'Máy khoan': imagesSpec(1), 'Máy mài': imagesSpec(1), 'Tồn tại sẵn': imagesSpec(1) });
  const { runner, snap, log, resultRoot } = setup({ picks: [parent] });
  await runner.addParentFolder();
  const original = snap().products;
  assert.equal(new Set(original.map((product) => product.excelId)).size, 3);

  // Duplicate target names in the same batch are rejected without modifying anything.
  await assert.rejects(
    () => runner.applyFolderNames(original.slice(0, 2).map((product, idx) => ({ id: product.excelId, name: 'Cùng tên mới', rowNumber: idx + 2 }))),
    /bị trùng/,
  );
  assert.ok(parent.file('Máy khoan'));
  assert.ok(parent.file('Máy mài'));

  // Renaming onto an existing folder in the same parent is also rejected.
  await assert.rejects(
    () => runner.applyFolderNames([{ id: original[0].excelId, name: 'Tồn tại sẵn', rowNumber: 2 }]),
    /bị trùng|đã có sẵn/,
  );

  // Valid distinct renames rename both the source folders on disk and Result targets.
  await runner.applyFolderNames([
    { id: original[0].excelId, name: 'Khoan Bosch mới', rowNumber: 2 },
    { id: original[1].excelId, name: 'Mài Makita mới', rowNumber: 3 },
  ]);
  assert.deepEqual(snap().products.slice(0, 2).map((product) => product.name), ['Khoan Bosch mới', 'Mài Makita mới']);
  assert.deepEqual(snap().products.slice(0, 2).map((product) => product.relativePath), ['Cha/Khoan Bosch mới', 'Cha/Mài Makita mới']);
  assert.deepEqual(snap().products.slice(0, 2).map((product) => product.folderName), ['Khoan Bosch mới', 'Mài Makita mới']);
  assert.equal(parent.file('Máy khoan'), undefined);
  assert.equal(parent.file('Máy mài'), undefined);
  assert.ok(parent.file('Khoan Bosch mới').handle.file('IMG_1.jpg'));
  assert.ok(parent.file('Mài Makita mới').handle.file('IMG_1.jpg'));

  await runner.rescanProduct(original[0].id);
  assert.equal(snap().products[0].excelId, original[0].excelId);
  assert.equal(snap().products[0].name, 'Khoan Bosch mới');
  assert.equal((await runner.start(CONFIG)).ok, true);
  await runner.idle();
  assert.ok(log.ai.some((call) => call.productName === 'Khoan Bosch mới'));
  assert.ok(log.ai.some((call) => call.productName === 'Mài Makita mới'));
  assert.equal(resultDir(resultRoot, 'Khoan Bosch mới').children.size, 1);
  assert.equal(resultDir(resultRoot, 'Mài Makita mới').children.size, 1);

  const before = snap().products.map((product) => product.name);
  await assert.rejects(() => runner.applyFolderNames([
    { id: original[0].excelId, name: 'Hợp lệ', rowNumber: 2 },
    { id: 'unknown', name: 'Sai', rowNumber: 3 },
  ]), /ID folder/);
  assert.deepEqual(snap().products.map((product) => product.name), before);
  assert.equal(snap().run.state, 'finished');
  await runner.applyFolderNames([{ id: original[0].excelId, name: 'Tên lần hai', rowNumber: 2 }]);
  assert.equal(snap().run, null);
  assert.equal(runner.resume().ok, false);
  assert.ok(snap().products.every((product) => product.images.every((image) => image.suggestion === null && image.outputName === null)));
  assert.equal(parent.file('Khoan Bosch mới'), undefined);
  assert.ok(parent.file('Tên lần hai').handle.file('IMG_1.jpg'));
  await runner.start(CONFIG);
  await runner.idle();
  assert.ok(log.ai.some((call) => call.productName === 'Tên lần hai'));
  assert.equal(resultDir(resultRoot, 'Tên lần hai').children.size, 1);

  const other = setup({ picks: [parent] });
  await other.runner.addParentFolder();
  await assert.rejects(() => other.runner.applyFolderNames([{ id: original[0].excelId, name: 'Sai phiên', rowNumber: 2 }]), /ID folder/);
});

test('import cannot change a running queue or cached writers', async () => {
  const pending = deferred();
  const { runner, snap } = setup({ picks: [makeTree('Máy khoan', imagesSpec(1))], ai: async (input) => { await pending.promise; return describeAll(input); } });
  await runner.addProductFolder();
  const product = snap().products[0];
  await runner.start(CONFIG);
  await assert.rejects(() => runner.applyFolderNames([{ id: product.excelId, name: 'Tên mới', rowNumber: 2 }]), /Đang xử lý/);
  assert.equal(snap().products[0].name, 'Máy khoan');
  pending.resolve();
  await runner.idle();
});

test('smart Result detection: marks processed, partial, and new folders and auto-unchecks processed ones', async () => {
  const parent = makeTree('SanPham', {
    'Đã xong': imagesSpec(2),
    'Chạy dở': imagesSpec(3),
    'Sản phẩm mới': imagesSpec(2),
    Result: {
      'đã xong': { 'a.jpg': JPEG, 'b.jpg': JPEG },
      'Chạy dở': { 'a.jpg': JPEG },
    },
  });
  const { runner, snap } = setup({ picks: [parent] });
  runner.setResultRoot(null);
  await runner.addParentFolder();
  const byName = Object.fromEntries(snap().products.map((product) => [product.folderName, product]));
  assert.equal(byName['Đã xong'].resultState, 'processed');
  assert.equal(byName['Đã xong'].resultImageCount, 2);
  assert.equal(byName['Đã xong'].selected, false, 'already processed folder is auto-unselected');
  assert.equal(byName['Chạy dở'].resultState, 'partial');
  assert.equal(byName['Chạy dở'].resultImageCount, 1);
  assert.equal(byName['Chạy dở'].selected, true, 'partial folder stays selected');
  assert.equal(byName['Sản phẩm mới'].resultState, 'new');
  assert.equal(byName['Sản phẩm mới'].resultImageCount, 0);
  assert.equal(byName['Sản phẩm mới'].selected, true, 'new folder is selected');

  // Selecting all then clicking selectUnprocessed re-excludes processed folders.
  runner.setAllSelected(true);
  assert.equal(snap().products.every((product) => product.selected), true);
  runner.selectUnprocessed();
  const after = Object.fromEntries(snap().products.map((product) => [product.folderName, product]));
  assert.equal(after['Đã xong'].selected, false);
  assert.equal(after['Chạy dở'].selected, true);
  assert.equal(after['Sản phẩm mới'].selected, true);
});

test('swapped and case-only source folder renames succeed without collision', async () => {
  const parent = makeTree('Cha', {
    'Folder A': imagesSpec(1),
    'Folder B': imagesSpec(1),
    'may khoan': imagesSpec(1),
  });
  const { runner, snap } = setup({ picks: [parent] });
  await runner.addParentFolder();
  const byName = Object.fromEntries(snap().products.map((product) => [product.folderName, product]));
  await runner.applyFolderNames([
    { id: byName['Folder A'].excelId, name: 'Folder B', rowNumber: 2 },
    { id: byName['Folder B'].excelId, name: 'Folder A', rowNumber: 3 },
    { id: byName['may khoan'].excelId, name: 'May Khoan', rowNumber: 4 },
  ]);
  assert.ok(parent.file('Folder A').handle.file('IMG_1.jpg'));
  assert.ok(parent.file('Folder B').handle.file('IMG_1.jpg'));
  assert.equal(parent.file('May Khoan').handle.name, 'May Khoan');
});

test('applyFolderNames reports renameProgress and lists each parent directory only once', async () => {
  const parent = makeTree('Cha', {
    'SP 1': imagesSpec(2),
    'SP 2': imagesSpec(2),
    'SP 3': imagesSpec(2),
  });
  let listCalls = 0;
  const origValues = parent.values.bind(parent);
  parent.values = async function* countValues() {
    listCalls += 1;
    yield* origValues();
  };
  const { runner, snap } = setup({ picks: [parent] });
  await runner.addParentFolder();
  listCalls = 0;

  const progressSnapshots = [];
  const unsubscribe = runner.subscribe(() => {
    const s = runner.getSnapshot();
    if (s.renaming && s.renameProgress) {
      progressSnapshots.push({ ...s.renameProgress });
    }
  });

  const original = snap().products;
  await runner.applyFolderNames(original.map((product, index) => ({
    id: product.excelId,
    name: `San Pham Moi ${index + 1}`,
    rowNumber: index + 2,
  })));
  unsubscribe();

  assert.equal(listCalls, 1, 'parent directory listed once for conflict validation, not per folder');
  assert.ok(progressSnapshots.some((p) => p.completed === 0 && p.total === 3));
  assert.ok(progressSnapshots.some((p) => p.completed === 3 && p.total === 3));
  assert.equal(snap().renaming, false);
  assert.equal(snap().renameProgress, null);
});
const namesIn = (root, name) => [...(resultDir(root, name)?.children.keys() ?? [])].sort();
const product = (snap, name) => snap().products.find((item) => item.name === name);

test('parent folder: one product per request, ≤12 images, >60 images go through', async () => {
  const root = makeTree('SanPham', {
    'Máy khoan Bosch GSB 13 RE': imagesSpec(70),
    'Máy mài Makita 9553B': { 'IMG_003.webp': [...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBP'].map((c) => c.charCodeAt(0))) },
    'IMG_root.jpg': JPEG,
  });
  const { runner, log, snap, resultRoot } = setup({ picks: [root] });
  await runner.addParentFolder();
  assert.deepEqual(snap().products.map((item) => item.name), ['Máy khoan Bosch GSB 13 RE', 'Máy mài Makita 9553B']);
  assert.match(snap().notices.map((notice) => notice.text).join(' '), /Bỏ qua 1 ảnh nằm ngay trong thư mục cha/);

  assert.deepEqual(await runner.start(CONFIG), { ok: true });
  await runner.idle();

  assert.equal(log.ai.length, 7, '70 images → 6 batches (≤12 each), + 1 for the second product');
  assert.ok(log.ai.every((request) => request.images.length <= 12));
  assert.equal(log.ai.filter((request) => request.productName === 'Máy khoan Bosch GSB 13 RE').length, 6);
  assert.equal(log.ai.filter((request) => request.productName === 'Máy mài Makita 9553B').length, 1);
  assert.ok(log.ai.every((request) => request.images.every((image) => image.id.startsWith(request.productName === 'Máy khoan Bosch GSB 13 RE' ? 'p1-' : 'p2-'))));
  assert.equal(new Set(log.ai.map((request) => request.requestId)).size, 7, 'new requestId per batch');
  assert.equal(new Set(log.ai.map((request) => request.aiRunId)).size, 1, 'one aiRunId per click');
  assert.equal(log.ai[0].prompt, CONFIG.prompt);
  assert.equal(log.ai[0].model, 'gpt-6-luna');
  assert.equal(log.ai[0].serviceTier, 'flex');

  const drill = root.file('Máy khoan Bosch GSB 13 RE').handle;
  assert.equal(namesIn(resultRoot, drill.name).length, 70);
  assert.ok(namesIn(resultRoot, drill.name).includes('may-khoan-bosch-gsb-13-re-mo-ta-70.jpg'));
  assert.deepEqual(namesIn(resultRoot, 'Máy mài Makita 9553B'), ['may-mai-makita-9553b-mo-ta-1.jpg']);
  assert.equal(drill.file('IMG_1.jpg').committed, true, 'sources untouched');
  assert.ok(log.renders.every((call) => call.overrides.maxDimension === 4096));
  assert.ok(log.resizes.every((call) => call.width === 800 && call.height === 600));
  assert.ok(log.dataUrlSources.every((source) => !source.blob && source.sourceFile instanceof File), 'AI gets the original, never the logo copy');

  const run = snap().run;
  assert.equal(run.state, 'finished');
  assert.deepEqual([run.saved, run.total, run.errors, run.review, run.productsWithSaved], [71, 71, 0, 0, 2]);
  const written = await resultDir(resultRoot, 'Máy mài Makita 9553B').file('may-mai-makita-9553b-mo-ta-1.jpg').data.text();
  assert.equal(written, 'wm(IMG_003.webp)@800x600', 'logo first, then letterbox');
});

test('two products overlap, a free slot takes the next folder, batches within each folder stay ordered', async (t) => {
  const root = makeTree('P', { A: imagesSpec(25), B: imagesSpec(1), C: imagesSpec(1), D: imagesSpec(1) });
  const gateA = deferred();
  const gateB = deferred();
  t.after(() => { gateA.resolve(); gateB.resolve(); });
  let active = 0;
  let maximum = 0;
  const activeNames = new Set();
  const { runner, log, snap } = setup({ picks: [root], ai: async (input) => {
    assert.ok(!activeNames.has(input.productName), 'one request per product at a time');
    activeNames.add(input.productName);
    maximum = Math.max(maximum, ++active);
    if (input.productName === 'A') await gateA.promise;
    if (input.productName === 'B') await gateB.promise;
    activeNames.delete(input.productName);
    active -= 1;
    return describeAll(input);
  } });
  await runner.addParentFolder();
  await runner.start(CONFIG);
  await waitFor(() => log.ai.length === 2);
  assert.equal(maximum, MAX_PARALLEL_PRODUCTS);
  assert.deepEqual(snap().run.activeProducts.map((item) => item.name), ['A', 'B']);
  assert.ok(snap().run.activeProducts.every((item) => item.stage === 'naming'));
  assert.deepEqual(log.ai.map((input) => input.productName).sort(), ['A', 'B']);

  gateB.resolve();
  await waitFor(() => product(snap, 'D').status === 'done');
  assert.equal(product(snap, 'A').counts.saved, 0, 'slow folder does not hold the other slot');
  assert.equal(log.segments.length, 0, 'telemetry waits for every worker');
  gateA.resolve();
  await runner.idle();
  assert.equal(maximum, 2);
  assert.deepEqual(log.ai.filter((input) => input.productName === 'A').map((input) => input.images.map((image) => image.position)), [
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    [13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24],
    [25],
  ]);
  assert.equal(snap().run.saved, 28);
  assert.deepEqual(snap().run.activeProducts, []);
  assert.equal(log.segments.length, 1);
  assert.equal(log.segments[0].segment.write.written, 28);
});

test('stop waits for both concurrent requests, ignores late answers and resumes every unfinished product', async (t) => {
  const root = makeTree('P', { A: imagesSpec(2), B: imagesSpec(2), C: imagesSpec(1) });
  const gates = { A: deferred(), B: deferred() };
  t.after(() => Object.values(gates).forEach((gate) => gate.resolve()));
  const { runner, log, snap } = setup({ picks: [root], ai: async (input) => {
    await gates[input.productName]?.promise;
    return describeAll(input);
  } });
  await runner.addParentFolder();
  await runner.start(CONFIG);
  await waitFor(() => log.ai.length === 2);
  runner.stop();
  assert.ok(log.ai.every((input) => input.signal.aborted));
  gates.A.resolve();
  await waitFor(() => snap().run.activeProducts.length === 1);
  assert.equal(snap().run.state, 'stopping');
  assert.equal(runner.resume().reason, 'busy');
  assert.equal(log.segments.length, 0);
  gates.B.resolve();
  await runner.idle();
  assert.deepEqual([snap().run.state, snap().run.pending, snap().run.errors], ['paused', 5, 0]);
  assert.equal(root.fs.writes.length, 0);
  assert.equal(log.ai.length, 2, 'third product was never dispatched');
  runner.resume();
  await runner.idle();
  assert.equal(snap().run.saved, 5);
  assert.equal(log.segments.length, 2);
});

test('a parallel rate-limit pause preserves successful names, waits for workers and honors cooldown', async (t) => {
  const root = makeTree('P', { A: imagesSpec(1), B: imagesSpec(1), C: imagesSpec(1) });
  const gates = { A: deferred(), B: deferred() };
  t.after(() => Object.values(gates).forEach((gate) => gate.resolve()));
  let limited = true;
  const { runner, log, snap, clock } = setup({ picks: [root], ai: async (input) => {
    await gates[input.productName]?.promise;
    return input.productName === 'A' && limited
      ? { data: null, error: 'Quá tải', code: 'rate_limited', retryAfterSeconds: 120 }
      : describeAll(input);
  } });
  await runner.addParentFolder();
  await runner.start(CONFIG);
  await waitFor(() => log.ai.length === 2);
  gates.A.resolve();
  await waitFor(() => snap().run.pause?.code === 'rate_limited');
  assert.equal(runner.resume().reason, 'busy', 'other worker is still running');
  assert.equal(log.segments.length, 0);
  gates.B.resolve();
  await runner.idle();
  assert.equal(root.fs.writes.length, 0);
  assert.equal(product(snap, 'B').images[0].suggestion.name, 'b-mo-ta-1');
  assert.deepEqual([snap().run.pending, snap().run.errors], [3, 0]);
  assert.equal(runner.resume().reason, 'wait');
  clock.value += 121_000;
  limited = false;
  runner.resume();
  await runner.idle();
  assert.equal(snap().run.saved, 3);
  assert.deepEqual(log.ai.map((input) => input.productName).sort(), ['A', 'A', 'B', 'C'], 'B reuses the successful answer received during pause');
  assert.equal(log.segments.length, 2);
});

test('concurrent pause errors retain the first cause and extend its cooldown', async (t) => {
  const root = makeTree('P', { A: imagesSpec(1), B: imagesSpec(1), C: imagesSpec(1) });
  const gates = { A: deferred(), B: deferred() };
  t.after(() => Object.values(gates).forEach((gate) => gate.resolve()));
  const { runner, log, snap, clock } = setup({ picks: [root], ai: async (input) => {
    await gates[input.productName].promise;
    return { data: null, error: input.productName, code: 'rate_limited', retryAfterSeconds: input.productName === 'A' ? 5 : 120 };
  } });
  await runner.addParentFolder();
  await runner.start(CONFIG);
  await waitFor(() => log.ai.length === 2);
  gates.A.resolve();
  await waitFor(() => snap().run.pause?.message === 'A');
  gates.B.resolve();
  await runner.idle();
  assert.equal(snap().run.pause.message, 'A');
  assert.equal(snap().run.pause.until, clock.value + 120_000);
  assert.equal(snap().run.pending, 3);
  assert.equal(log.ai.length, 2);
});

test('unexpected failure pauses dispatch but waits for the other product before completing', async (t) => {
  const root = makeTree('P', { A: imagesSpec(1), B: imagesSpec(1), C: imagesSpec(1) });
  const gates = { A: deferred(), B: deferred() };
  t.after(() => Object.values(gates).forEach((gate) => gate.resolve()));
  const { runner, log, snap } = setup({ picks: [root], ai: async (input) => {
    await gates[input.productName].promise;
    if (input.productName === 'A') throw new Error('Unexpected failure');
    return describeAll(input);
  } });
  await runner.addParentFolder();
  await runner.start(CONFIG);
  await waitFor(() => log.ai.length === 2);
  gates.A.resolve();
  await waitFor(() => snap().run.pause?.kind === 'unexpected');
  assert.equal(log.segments.length, 0);
  assert.equal(runner.resume().reason, 'busy');
  gates.B.resolve();
  await runner.idle();
  assert.equal(snap().run.state, 'paused');
  assert.deepEqual([snap().run.saved, snap().run.pending, snap().run.errors], [0, 3, 0]);
  assert.equal(log.ai.length, 2);
  assert.equal(log.segments.length, 1);
});

test('the same folder twice is one product; equal names in different places are two', async () => {
  const root = makeTree('R', { A: { 'Máy': { 'a.jpg': JPEG } }, B: { 'Máy': { 'a.jpg': JPEG } } });
  const a = root.file('A').handle;
  const { runner, snap } = setup({ picks: [a.file('Máy').handle, a, a.file('Máy').handle, root.file('B').handle] });
  await runner.addProductFolder();
  await runner.addParentFolder();
  assert.match(snap().notices.map((notice) => notice.text).join(' '), /1 thư mục đã có trong danh sách/);
  await runner.addProductFolder();
  assert.match(snap().notices[0].text, /đã có trong danh sách/);
  await runner.addParentFolder();
  const products = snap().products;
  assert.equal(products.length, 2);
  assert.deepEqual(products.map((item) => item.relativePath), ['Máy', 'B/Máy']);
  assert.notEqual(products[0].id, products[1].id);
});

test('reordered, missing, duplicate and unknown IDs never move a name to another image', async () => {
  const root = makeTree('P', { 'Máy': imagesSpec(4) });
  const { runner, log, snap } = setup({
    picks: [root.file('Máy').handle],
    ai: ({ images }) => ({
      data: {
        items: [
          { imageId: images[2].id, suggestedName: 'may-ba', needsReview: false },
          { imageId: images[0].id, suggestedName: 'may-mot', needsReview: true },
          { imageId: images[0].id, suggestedName: 'may-trung', needsReview: false },
          { imageId: 'img-unknown', suggestedName: 'may-la', needsReview: false },
          { imageId: images[3].id, suggestedName: '', needsReview: false },
        ],
        failed: [],
      },
      error: null,
      code: null,
    }),
  });
  await runner.addProductFolder();
  await runner.start(CONFIG);
  await runner.idle();
  const images = product(snap, 'Máy').images;
  assert.deepEqual(images.map((image) => [image.sourceName, image.status, image.outputName]), [
    ['IMG_1.jpg', 'saved', 'may-mot.jpg'],
    ['IMG_2.jpg', 'error', null],
    ['IMG_3.jpg', 'saved', 'may-ba.jpg'],
    ['IMG_4.jpg', 'error', null],
  ]);
  assert.equal(images[0].needsReview, true);
  assert.equal(images[1].errorCode, 'ai_missing');
  assert.equal(log.ai.length, 1);
  const run = snap().run;
  assert.deepEqual([run.saved, run.errors, run.review], [2, 2, 1]);
  assert.equal(run.state, 'finished');
});

test('unclear images keep the padded fallback name and are flagged; review is part of saved', async () => {
  const root = makeTree('P', { 'Máy khoan': imagesSpec(2) });
  const { runner, snap, resultRoot } = setup({
    picks: [root.file('Máy khoan').handle],
    ai: ({ images }) => ({ data: { items: images.map((image) => ({ imageId: image.id, suggestedName: `may-khoan-${image.position}`, needsReview: true })), failed: [] }, error: null, code: null }),
  });
  await runner.addProductFolder();
  await runner.start(CONFIG);
  await runner.idle();
  assert.deepEqual(namesIn(resultRoot, 'Máy khoan'), ['may-khoan-001.jpg', 'may-khoan-002.jpg']);
  assert.deepEqual([snap().run.saved, snap().run.review], [2, 2]);
});

test('names stay unique per Result product across batches and against files already there', async () => {
  const root = makeTree('P', { 'Máy': { ...imagesSpec(14), Named: { 'may-giong.jpg': JPEG, 'MAY-GIONG-2.JPG': JPEG } } });
  const { runner, log, resultRoot } = setup({
    picks: [root.file('Máy').handle],
    ai: ({ images }) => ({ data: { items: images.map((image) => ({ imageId: image.id, suggestedName: 'may-giong', needsReview: false })), failed: [] }, error: null, code: null }),
  });
  const existing = resultRoot.addDir('Result').addDir('Máy');
  existing.addFile('may-giong.jpg', JPEG);
  existing.addFile('MAY-GIONG-2.JPG', JPEG);
  await runner.addProductFolder();
  await runner.start(CONFIG);
  await runner.idle();
  assert.equal(log.ai.length, 2);
  const names = namesIn(resultRoot, 'Máy');
  assert.equal(names.length, 16);
  assert.ok(names.includes('may-giong-16.jpg') && names.includes('may-giong-3.jpg'));
  assert.equal(new Set(names.map((name) => name.toLowerCase())).size, 16);
  // IMG_1 got the first free suffix: order follows the folder, not the answers.
  const image1 = [...resultRoot.fs.writes].find((write) => write.path.endsWith('may-giong-3.jpg'));
  assert.equal(await image1.data.text(), 'wm(IMG_1.jpg)@800x600');
});

test('stop: a late answer is not written, saved files stay, resume only does the rest', async () => {
  const root = makeTree('P', { 'Máy': imagesSpec(24) });
  const gate = deferred();
  const { runner, log, snap, resultRoot } = setup({
    picks: [root.file('Máy').handle],
    ai: async (input, call) => {
      if (call === 2) await gate.promise; // ignores the abort signal on purpose
      return describeAll(input);
    },
  });
  await runner.addProductFolder();
  await runner.start(CONFIG);
  while (log.ai.length < 2) await new Promise((resolve) => setTimeout(resolve, 1));
  runner.stop();
  assert.equal(snap().run.state, 'stopping');
  assert.equal(log.ai[1].signal.aborted, true, 'request aborted');
  gate.resolve();
  await runner.idle();
  assert.equal(snap().run.state, 'paused');
  assert.equal(snap().run.pause.kind, 'stopped');
  assert.equal(namesIn(resultRoot, 'Máy').length, 12, 'only the first batch');
  assert.deepEqual([snap().run.saved, snap().run.errors, snap().run.pending], [12, 0, 12], 'not counted as AI errors');

  const rendersBefore = log.renders.length;
  assert.deepEqual(runner.resume(), { ok: true });
  await runner.idle();
  assert.equal(snap().run.state, 'finished');
  assert.equal(namesIn(resultRoot, 'Máy').length, 24);
  assert.deepEqual(log.renders.slice(rendersBefore).map((call) => call.name), Array.from({ length: 12 }, (_, i) => `IMG_${i + 13}.jpg`));
  assert.equal(log.ai[2].requestId !== log.ai[1].requestId, true);
});

test('a failed write is retried without a second AI call, rendered again from the original', async () => {
  const root = makeTree('P', { 'Máy': imagesSpec(3) });
  const { runner, log, snap, resultRoot } = setup({ picks: [root.file('Máy').handle] });
  let failOnce = true;
  resultRoot.fs.failClose = (name) => {
    if (name === 'may-mo-ta-2.jpg' && failOnce) {
      failOnce = false;
      return new Error('I/O');
    }
    return null;
  };
  await runner.addProductFolder();
  await runner.start(CONFIG);
  await runner.idle();
  const failed = product(snap, 'Máy').images[1];
  assert.deepEqual([failed.status, failed.errorCode], ['error', 'write_failed']);
  assert.equal(snap().run.retryableErrors, 1);
  assert.equal(log.ai.length, 1);
  const created = log.segments[0].segment.create.succeeded;
  assert.equal(created, 3);

  assert.deepEqual(runner.retryErrors(), { ok: true });
  await runner.idle();
  assert.equal(log.ai.length, 1, 'cached AI name reused');
  assert.equal(product(snap, 'Máy').images[1].outputName, 'may-mo-ta-2.jpg', 'same reserved name');
  const lastRender = log.renders.at(-1);
  assert.equal(lastRender.name, 'IMG_2.jpg');
  assert.ok(!lastRender.text.startsWith('wm('), 'never re-stamps the exported file');
  assert.deepEqual(namesIn(resultRoot, 'Máy'), ['may-mo-ta-1.jpg', 'may-mo-ta-2.jpg', 'may-mo-ta-3.jpg']);
  assert.equal(log.segments[1].segment.create.requested, 0, 'a re-written image is not created twice');
  assert.equal(log.segments[1].segment.write.written, 1);
});

test('outputs are saved only under Result/product and never written into the source folder', async () => {
  const source = makeTree('P', { Máy: imagesSpec(2) });
  const { runner, log, snap, resultRoot } = setup({ picks: [source] });
  await runner.addParentFolder();
  await runner.start(CONFIG);
  await runner.idle();
  assert.equal(log.ai.length, 1);
  assert.equal(source.fs.writes.length, 0);
  assert.equal(source.file('Máy').handle.file('Named'), undefined);
  assert.deepEqual([snap().run.saved, snap().run.errors], [2, 0]);
  const collected = resultRoot.file('Result').handle.file('Máy').handle;
  for (const image of product(snap, 'Máy').images) {
    assert.equal(await collected.file(image.outputName).data.text(), `wm(${image.sourceName})@800x600`);
  }
  assert.equal(log.segments[0].segment.write.written, 2);
});

test('Result access is checked before AI and a lost destination grant pauses every product', async () => {
  const source = makeTree('P', { A: imagesSpec(1), B: imagesSpec(1), C: imagesSpec(1) });
  let revoke = true;
  const { runner, log, snap, resultRoot } = setup({ picks: [source], ai: (input) => {
    if (revoke) resultRoot.fs.permission = 'prompt';
    return describeAll(input);
  } });
  await runner.addParentFolder();
  resultRoot.fs.permission = 'prompt';
  assert.deepEqual(await runner.start(CONFIG), { ok: false, reason: 'result_permission' });
  assert.equal(log.ai.length, 0);
  assert.equal(resultRoot.fs.requests.length, 0);
  resultRoot.fs.permission = 'granted';
  await runner.start(CONFIG);
  await runner.idle();
  assert.equal(snap().run.pause.kind, 'result');
  assert.equal(snap().run.pause.code, 'permission');
  assert.equal(log.ai.length, 2, 'third product was not dispatched');
  assert.equal(log.segments.length, 1);
  assert.equal(snap().run.errors, 0);
  revoke = false;
  resultRoot.fs.grantOnRequest = true;
  await runner.requestResultPermission();
  runner.resume();
  await runner.idle();
  assert.equal(snap().run.saved, 3);
  assert.equal(source.fs.writes.length, 0);
  assert.equal(resultRoot.fs.writes.length, 3);
  assert.equal(log.ai.length, 3, 'successful in-flight names are reused');
});

test('stop during a Result close counts the completed file and does not write it again on resume', async () => {
  const source = makeTree('Máy', imagesSpec(1));
  const { runner, log, snap, resultRoot } = setup({ picks: [source] });
  await runner.addProductFolder();
  let stopOnce = true;
  resultRoot.fs.failClose = () => {
    if (stopOnce) { stopOnce = false; runner.stop(); }
    return null;
  };
  await runner.start(CONFIG);
  await runner.idle();
  assert.equal(source.fs.writes.length, 0);
  assert.equal(resultRoot.fs.writes.length, 1);
  assert.deepEqual([snap().run.saved, snap().run.pending], [1, 0]);
  runner.resume();
  await runner.idle();
  assert.equal(snap().run.saved, 1);
  assert.equal(source.fs.writes.length, 0);
  assert.equal(resultRoot.fs.writes.length, 1);
  assert.equal(log.ai.length, 1);
});

test('selecting a parent uses its Result folder by default; output folders are skipped on the next scan', async () => {
  const source = makeTree('P', { A: imagesSpec(1), B: imagesSpec(1) });
  const { runner, snap, resultRoot } = setup({ picks: [source, source] });
  runner.setResultRoot(null);
  await runner.addParentFolder();
  assert.equal(snap().resultRootName, 'P');
  await runner.start(CONFIG);
  await runner.idle();
  assert.equal(source.file('Result').handle.file('A').handle.children.size, 1);
  assert.equal(source.file('Result').handle.file('B').handle.children.size, 1);
  await runner.addParentFolder();
  assert.deepEqual(snap().products.map((item) => item.name), ['A', 'B']);
});

test('changed source files fail without AI and are not retried with an old name', async () => {
  const root = makeTree('P', { 'Máy': imagesSpec(2) });
  const { runner, log, snap } = setup({ picks: [root.file('Máy').handle] });
  await runner.addProductFolder();
  root.file('Máy').handle.addFile('IMG_2.jpg', [...JPEG, 9]);
  await runner.start(CONFIG);
  await runner.idle();
  const image = product(snap, 'Máy').images[1];
  assert.equal(image.errorCode, 'source_changed');
  assert.deepEqual(log.ai[0].images.map((item) => item.position), [1]);
  assert.equal(snap().run.retryableErrors, 0);
  await runner.rescanProduct(product(snap, 'Máy').id);
  assert.equal(product(snap, 'Máy').images.every((item) => item.status === 'queued'), true);
});

test('broken images and canvas limits fail alone and are never sent to AI', async () => {
  const root = makeTree('P', { 'Máy': { 'a.jpg': JPEG, 'broken.jpg': JPEG, 'huge.jpg': JPEG } });
  const { runner, log, snap } = setup({ picks: [root.file('Máy').handle] });
  await runner.addProductFolder();
  await runner.start({ ...CONFIG, outputSize: 'original' });
  await runner.idle();
  assert.deepEqual(log.ai[0].images.map((item) => item.position), [1]);
  const [ok, broken, huge] = product(snap, 'Máy').images;
  assert.equal(ok.status, 'saved');
  assert.equal(broken.errorCode, 'decode_failed');
  assert.equal(huge.errorCode, 'too_large');
  assert.match(huge.errorMessage, /800 × 600/);
  assert.ok(log.renders.every((call) => call.overrides.maxDimension === 0), 'original size: no 4096 clamp');
  assert.equal(log.resizes.length, 0);
});

test('rate limit pauses the queue until the wait is over; images wait instead of failing', async () => {
  const root = makeTree('P', { 'Máy': imagesSpec(14) });
  let limited = true;
  const { runner, log, snap, clock } = setup({
    picks: [root.file('Máy').handle],
    ai: (input, call) => (call === 2 && limited
      ? { data: null, code: 'rate_limited', error: 'Bạn đã gửi quá nhiều yêu cầu.', retryAfterSeconds: 120 }
      : describeAll(input)),
  });
  await runner.addProductFolder();
  await runner.start(CONFIG);
  await runner.idle();
  const run = snap().run;
  assert.equal(run.state, 'paused');
  assert.equal(run.pause.code, 'rate_limited');
  assert.equal(run.pause.until, clock.value + 120_000);
  assert.deepEqual([run.saved, run.errors, run.pending], [12, 0, 2]);
  assert.equal(runner.resume().reason, 'wait');
  assert.equal(log.ai.length, 2, 'no request while waiting');
  clock.value += 121_000;
  limited = false;
  assert.deepEqual(runner.resume(), { ok: true });
  await runner.idle();
  assert.equal(snap().run.saved, 14);
});

test('access, quota and session errors stop new requests and are reported', async () => {
  for (const code of ['AI_NAMING_ACCESS_DENIED', 'AI_QUOTA_EXCEEDED', 'AUTH_REQUIRED', 'AI_USAGE_PAUSED', 'network', 'timeout', 'too_many_concurrent']) {
    const root = makeTree('P', { 'Máy': imagesSpec(24) });
    const { runner, log, snap } = setup({ picks: [root.file('Máy').handle], ai: () => ({ data: null, code, error: `lỗi ${code}` }) });
    await runner.addProductFolder();
    await runner.start(CONFIG);
    await runner.idle();
    assert.equal(log.ai.length, 1, `${code}: no second batch`);
    assert.equal(snap().run.state, 'paused');
    assert.equal(snap().run.pause.message, `lỗi ${code}`);
    assert.equal(snap().run.errors, 0, `${code}: images wait`);
    assert.equal(root.fs.writes.length, 0);
    if (code === 'AI_NAMING_ACCESS_DENIED' || code === 'AUTH_REQUIRED') assert.deepEqual(log.rejections, [code]);
  }
});

test('other AI errors fail their batch; repeated ones pause instead of failing everything', async () => {
  const root = makeTree('P', { 'Máy': imagesSpec(48) });
  const { runner, log, snap } = setup({ picks: [root.file('Máy').handle], ai: () => ({ data: null, code: 'invalid_response', error: 'Máy chủ trả về dữ liệu không hợp lệ.' }) });
  await runner.addProductFolder();
  await runner.start(CONFIG);
  await runner.idle();
  assert.equal(log.ai.length, MAX_FAILED_BATCHES_IN_A_ROW);
  assert.equal(snap().run.errors, 12 * (MAX_FAILED_BATCHES_IN_A_ROW - 1));
  assert.equal(snap().run.state, 'paused');
});

test('disk full pauses the whole run', async () => {
  const root = makeTree('P', { A: imagesSpec(3), B: imagesSpec(3), C: imagesSpec(3) });
  const { runner, snap, resultRoot } = setup({ picks: [root] });
  await runner.addParentFolder();
  resultRoot.fs.failClose = (name) => (name.endsWith('-2.jpg') ? new DOMException('full', 'QuotaExceededError') : null);
  await runner.start(CONFIG);
  await runner.idle();
  assert.equal(snap().run.pause.kind, 'disk');
  assert.deepEqual(namesIn(resultRoot, 'A'), ['a-mo-ta-1.jpg']);
  assert.ok(namesIn(resultRoot, 'B').length <= 1, 'other in-flight product stops before another write');
  assert.equal(resultDir(resultRoot, 'C'), undefined, 'waiting product not started');
});

test('a source folder that loses permission before its next batch is blocked alone and resumes the remaining images', async () => {
  const root = makeTree('P', { A: imagesSpec(14), B: imagesSpec(2) });
  const a = root.file('A').handle;
  const nextFile = a.file('IMG_13.jpg').handle;
  const originalGetFile = nextFile.getFile.bind(nextFile);
  const { runner, log, snap, resultRoot } = setup({
    picks: [root],
    ai: (input) => {
      // Permission is revoked while A's answer is on its way (e.g. the user clicked “Block” in site settings).
      if (input.productName === 'A') a.permission = 'prompt';
      return describeAll(input);
    },
  });
  await runner.addParentFolder();
  nextFile.getFile = async () => {
    if (a.permission === 'prompt') throw new DOMException('blocked', 'NotAllowedError');
    return originalGetFile();
  };
  assert.equal((await runner.start(CONFIG)).ok, true);
  await runner.idle();
  let view = snap();
  const productA = view.products.find((item) => item.name === 'A');
  assert.equal(productA.status, 'blocked');
  assert.equal(productA.blocked.code, 'permission');
  assert.deepEqual(productA.images.map((image) => image.status), [...Array(12).fill('saved'), 'cancelled', 'cancelled'], 'remaining images wait instead of failing');
  assert.equal(view.products.find((item) => item.name === 'B').status, 'done', 'other folders continue');
  assert.deepEqual([view.run.state, view.run.pause.kind], ['paused', 'blocked']);
  assert.equal(root.fs.requests.length, 0, 'no prompt from the background loop');

  root.fs.grantOnRequest = true;
  assert.equal(await runner.requestPermission(productA.id), 'granted');
  assert.equal(snap().products.find((item) => item.name === 'A').blocked, null);
  runner.resume();
  await runner.idle();
  view = snap();
  assert.equal(view.run.state, 'finished');
  assert.equal(view.run.saved, 16);
  assert.deepEqual(log.ai.filter((request) => request.productName === 'A').map((request) => request.images.map((image) => image.position)), [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], [13, 14]], 'already saved images are not sent to AI again');
  assert.equal(namesIn(resultRoot, a.name).length, 14);
});

test('start re-checks permission and session and refuses folder names over the backend limit', async () => {
  const long = 'M'.repeat(151);
  const root = makeTree('P', { A: imagesSpec(1), [long]: imagesSpec(1) });
  const { runner, snap } = setup({ picks: [root] });
  await runner.addParentFolder();
  const longProduct = snap().products.find((item) => item.folderName === long);
  assert.equal(longProduct.selected, false);
  assert.match(longProduct.nameError, /tối đa 150/);
  runner.setSelected(longProduct.id, true);
  assert.equal(snap().products.find((item) => item.id === longProduct.id).selected, false, 'cannot be selected');

  root.fs.permission = 'prompt';
  const refused = await runner.start(CONFIG);
  assert.deepEqual(refused, { ok: false, reason: 'permission', products: ['A'] });
  assert.equal(root.fs.requests.length, 0, 'start never opens permission prompts');

  root.fs.permission = 'granted';
  const noSession = createAutoRunner({ engine: {}, checkSession: async () => false, pickDirectory: async () => root.file('A').handle, schedule: (cb) => cb(), getSupport: () => ({ supported: true }) });
  noSession.setResultRoot(root);
  await noSession.addProductFolder();
  assert.deepEqual(await noSession.start(CONFIG), { ok: false, reason: 'auth' });
});

test('bulk requests begin within the same click and block concurrent picking, processing, or another grant', async () => {
  const folders = ['A', 'B'].map((name) => makeTree(name, imagesSpec(1)));
  const gate = deferred();
  let activeClick = true;
  const requests = [];
  const { runner, snap } = setup({ picks: [...folders] });
  for (const folder of folders) {
    folder.fs.permission = 'prompt';
    folder.requestPermission = async () => {
      assert.equal(activeClick, true, 'request before awaiting any other permission prompt');
      requests.push(folder.name);
      await gate.promise;
      folder.permission = 'granted';
      return 'granted';
    };
    await runner.addProductFolder();
  }
  const pending = runner.requestAllPermissions();
  activeClick = false;
  assert.deepEqual(requests, ['A', 'B']);
  assert.equal(snap().granting, true);
  assert.equal(await runner.requestAllPermissions(), null);
  assert.equal(await runner.addProductFolder(), null);
  assert.deepEqual(await runner.start(CONFIG), { ok: false, reason: 'busy' });
  gate.resolve();
  assert.deepEqual(await pending, { requested: 2, granted: 2, remaining: 0 });
  assert.equal(snap().granting, false);
  assert.ok(snap().products.every((product) => product.permission === 'granted'));
  assert.deepEqual(await runner.requestAllPermissions(), { requested: 0, granted: 0, remaining: 0 });
  assert.deepEqual(requests, ['A', 'B']);
});

test('choosing Named itself, an empty folder or cancelling the dialog', async () => {
  const root = makeTree('P', { Named: { 'x.jpg': JPEG }, Empty: { 'a.txt': [65] } });
  const { runner, snap } = setup({ picks: [root.file('Named').handle, root.file('Empty').handle] });
  await runner.addProductFolder();
  assert.equal(snap().products.length, 0);
  assert.match(snap().notices[0].text, /thư mục kết quả/);
  await runner.addProductFolder();
  const empty = snap().products[0];
  assert.deepEqual([empty.status, empty.selected], ['empty', false]);
  assert.equal(root.file('Empty').handle.file('Named'), undefined, 'no empty Named from scanning');
  const result = await runner.addProductFolder();
  assert.deepEqual(result, { cancelled: true });
  assert.equal(snap().products.length, 1, 'cancel keeps the list');
  assert.deepEqual(await runner.start(CONFIG), { ok: false, reason: 'no_images' });
});

test('leaving the page during an AI request writes nothing afterwards', async () => {
  const root = makeTree('P', { 'Máy': imagesSpec(2) });
  const gate = deferred();
  const { runner, log } = setup({ picks: [root.file('Máy').handle], ai: async (input) => { await gate.promise; return describeAll(input); } });
  await runner.addProductFolder();
  await runner.start(CONFIG);
  while (!log.ai.length) await new Promise((resolve) => setTimeout(resolve, 1));
  runner.dispose();
  gate.resolve();
  await runner.idle();
  assert.equal(root.fs.writes.length, 0);
  assert.equal(log.segments[0].segment.aborted, true);
});

test('locked while running: no new folders, no removal, no second start', async () => {
  const root = makeTree('P', { 'Máy': imagesSpec(2), Khác: imagesSpec(1) });
  const gate = deferred();
  const { runner, log, snap } = setup({ picks: [root.file('Máy').handle, root.file('Khác').handle], ai: async (input) => { await gate.promise; return describeAll(input); } });
  await runner.addProductFolder();
  await runner.start(CONFIG);
  assert.equal(await runner.addProductFolder(), null);
  runner.removeProduct(snap().products[0].id);
  assert.equal(snap().products.length, 1);
  assert.equal((await runner.start(CONFIG)).reason, 'busy');
  while (!log.ai.length) await new Promise((resolve) => setTimeout(resolve, 1));
  gate.resolve();
  await runner.idle();
  assert.equal(snap().run.state, 'finished');
});
