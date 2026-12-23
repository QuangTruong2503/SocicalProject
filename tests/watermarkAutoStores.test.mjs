import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RESULT_INDEX_FILE,
  buildStoreSeoPrompt,
  composeStoreFileBaseName,
  detectStoreNamingCollisions,
  previewStoreFileName,
  suggestStoreFolderCode,
  validateStoreDraft,
} from '../src/utils/watermarkAutoStores.js';
import {
  inspectStoreResultFolders,
  readOutputImageFile,
  readResultIndex,
  renameOutputImageFile,
} from '../src/utils/productFolderAccess.js';
import { createAutoRunner } from '../src/hooks/useWatermarkAutoProcessor.js';
import { JPEG, imagesSpec, makeTree } from './fixtures/fakeFileSystem.mjs';

const STORE_A = {
  id: 'store-a',
  name: 'Cửa hàng A',
  folderCode: 'CuaHangA',
  color: '#2563EB',
  logoUrl: 'blob:logo-a',
  watermarkOptions: { size: 50, opacity: 70, margin: 2, tiled: false, logoPosition: 'bottom-right' },
  outputSize: '800x600',
  namingMode: 'reuse',
  namePrefix: '',
  nameSuffix: 'cha',
  customPrompt: '',
};

const STORE_C = {
  id: 'store-c',
  name: 'Cửa hàng C',
  folderCode: 'CuaHangC',
  color: '#059669',
  logoUrl: 'blob:logo-c',
  watermarkOptions: { size: 60, opacity: 80, margin: 3, tiled: false, logoPosition: 'top-left' },
  outputSize: '800x600',
  namingMode: 'reuse',
  namePrefix: 'chc',
  nameSuffix: '',
  customPrompt: '',
};

const STORE_D = {
  id: 'store-d',
  name: 'Cửa hàng D',
  folderCode: 'CuaHangD',
  color: '#D97706',
  logoUrl: 'blob:logo-d',
  watermarkOptions: { size: 40, opacity: 60, margin: 4, tiled: true, logoPosition: 'center' },
  outputSize: 'original',
  namingMode: 'ai_fresh',
  namePrefix: '',
  nameSuffix: 'shopd',
  customPrompt: 'Prompt SEO riêng cho gian hàng D cho {{productName}}',
};

function makeFakeEngine() {
  const logos = [];
  const renders = [];
  return {
    logos,
    renders,
    async setLogo(url) { logos.push(url); },
    async render(file, options, overrides) {
      renders.push({ file: file.name, options, overrides });
      return { blob: new Blob([`wm:${logos.at(-1)}:${file.name}`], { type: 'image/jpeg' }) };
    },
    async resize(blob, width, height) {
      return new Blob([await blob.text(), `@${width}x${height}`], { type: 'image/jpeg' });
    },
  };
}

test('store naming utilities: folder codes, validation, zero-collision base names and collision guard', () => {
  assert.equal(suggestStoreFolderCode('Cửa hàng A'), 'CuaHangA');
  assert.equal(suggestStoreFolderCode('Result'), 'ResultStore');

  const valid = validateStoreDraft({ name: 'Cửa hàng A', folderCode: 'CuaHangA', nameSuffix: 'Shop A' }, []);
  assert.equal(valid.ok, true);
  assert.equal(valid.normalized.nameSuffix, 'shop-a');

  const dup = validateStoreDraft({ name: 'cửa hàng a', folderCode: 'cuahanga' }, [STORE_A]);
  assert.equal(dup.ok, false);
  assert.ok(dup.errors.name);
  assert.ok(dup.errors.folderCode);

  const nameA = composeStoreFileBaseName({ suggestedName: 'may-khoan-bosch-mat-truoc', productName: 'Máy khoan Bosch', position: 1, store: STORE_A });
  const nameC = composeStoreFileBaseName({ suggestedName: 'may-khoan-bosch-mat-truoc', productName: 'Máy khoan Bosch', position: 1, store: STORE_C });
  const nameD = composeStoreFileBaseName({ suggestedName: 'may-khoan-bosch-can-canh', productName: 'Máy khoan Bosch', position: 1, store: STORE_D });
  assert.equal(nameA, 'may-khoan-bosch-mat-truoc-cha');
  assert.equal(nameC, 'chc-may-khoan-bosch-mat-truoc');
  assert.equal(nameD, 'may-khoan-bosch-can-canh-shopd');
  assert.equal(previewStoreFileName(STORE_A), 'may-khoan-bosch-gsb-13-re-goc-nhin-mat-truoc-cha.jpg');

  // Collision guard warns when 2 reuse stores share identical prefix/suffix, ignores ai_fresh.
  assert.equal(detectStoreNamingCollisions([STORE_A, STORE_C, STORE_D]).length, 0);
  const colliding = detectStoreNamingCollisions([
    { ...STORE_A, namePrefix: '', nameSuffix: '' },
    { ...STORE_C, namePrefix: '', nameSuffix: '' },
  ]);
  assert.equal(colliding.length, 1);
  assert.match(colliding[0].message, /Cửa hàng A, Cửa hàng C/);

  const seoPrompt = buildStoreSeoPrompt('Base prompt', STORE_D, ['may-khoan-bosch-mat-truoc-cha']);
  assert.match(seoPrompt, /Prompt SEO riêng cho gian hàng D/);
  assert.match(seoPrompt, /may-khoan-bosch-mat-truoc-cha/);
});

test('multi-store workflow: 5 products -> Store A -> batch Store C (0 extra AI) & Store D (SEO anti-dup) + inspector verify & rename', async () => {
  const parent = makeTree('SanPham', {
    'SP 1': imagesSpec(2),
    'SP 2': imagesSpec(2),
    'SP 3': imagesSpec(1),
    'SP 4': imagesSpec(1),
    'SP 5': imagesSpec(1),
  });
  const engine = makeFakeEngine();
  const aiCalls = [];
  let seq = 0;

  const runner = createAutoRunner({
    engine,
    pickDirectory: async () => parent,
    createAiImageDataUrl: async () => 'data:image/jpeg;base64,AAAA',
    checkSession: async () => true,
    newId: () => `id-${++seq}`,
    schedule: (cb) => cb(),
    requestNames: async ({ productName, prompt, images }) => {
      // Enforce the real Edge Function IMAGE_ID_PATTERN (/^[A-Za-z0-9_-]{1,64}$/).
      for (const img of images) {
        assert.match(img.id, /^[A-Za-z0-9_-]{1,64}$/, `invalid Edge Function imageId: ${img.id}`);
      }
      aiCalls.push({ productName, prompt, count: images.length });
      const isFreshD = /gian hàng D/.test(prompt);
      return {
        data: {
          items: images.map((img) => ({
            imageId: img.id,
            suggestedName: `${productName.toLowerCase().replace(/\s+/g, '-')}-${isFreshD ? 'goc-nghieng' : 'mat-truoc'}-${img.position}`,
            needsReview: false,
          })),
        },
        error: null,
      };
    },
  });

  runner.setStores([STORE_A, STORE_C, STORE_D]);
  runner.setTargetStoreIds([STORE_A.id]);
  await runner.addParentFolder();

  // All 5 products are new for A, C, D.
  assert.equal(runner.getSnapshot().products.length, 5);
  assert.ok(runner.getSnapshot().products.every((p) => p.storeStates[STORE_A.id].state === 'new'));

  // 1. Run Store A for all 5 products (7 images total, 5 AI requests).
  const startA = await runner.start({
    storeTargets: [{
      store: STORE_A,
      logoUrl: STORE_A.logoUrl,
      renderOptions: STORE_A.watermarkOptions,
      outputSize: STORE_A.outputSize,
      model: 'gpt-6-luna',
      prompt: 'Default prompt',
      resultRoot: null,
    }],
    onlyMissingImages: true,
  });
  assert.equal(startA.ok, true);
  await runner.idle();

  assert.equal(aiCalls.length, 5);
  assert.equal(runner.getSnapshot().run.saved, 7);
  assert.equal(runner.getSnapshot().run.reusedAi, 0);

  // Verify Result/CuaHangA/SP 1 has suffixed files and .zeplao-index.json was written.
  const indexAfterA = await readResultIndex(parent);
  assert.equal(Object.keys(indexAfterA.aiCache).length, 7);
  const resultDir = await parent.getDirectoryHandle('Result');
  assert.ok(resultDir.file(RESULT_INDEX_FILE));
  const sp1A = await (await resultDir.getDirectoryHandle('CuaHangA')).getDirectoryHandle('SP 1');
  assert.deepEqual([...sp1A.children.keys()].sort(), ['sp-1-mat-truoc-1-cha.jpg', 'sp-1-mat-truoc-2-cha.jpg']);

  // 2. Now target Store C (reuse mode) + Store D (ai_fresh SEO mode) in ONE batch!
  runner.setTargetStoreIds([STORE_C.id, STORE_D.id]);
  runner.selectMissingForStores([STORE_C.id, STORE_D.id]);
  assert.equal(runner.getSnapshot().products.filter((p) => p.selected).length, 5);

  const aiCallsBeforeCD = aiCalls.length;
  const startCD = await runner.start({
    storeTargets: [
      {
        store: STORE_C,
        logoUrl: STORE_C.logoUrl,
        renderOptions: STORE_C.watermarkOptions,
        outputSize: STORE_C.outputSize,
        model: 'gpt-6-luna',
        prompt: 'Default prompt',
        resultRoot: null,
      },
      {
        store: STORE_D,
        logoUrl: STORE_D.logoUrl,
        renderOptions: STORE_D.watermarkOptions,
        outputSize: STORE_D.outputSize,
        model: 'gpt-6-luna',
        prompt: STORE_D.customPrompt,
        resultRoot: null,
      },
    ],
    onlyMissingImages: true,
  });
  assert.equal(startCD.ok, true);
  await runner.idle();

  const snapCD = runner.getSnapshot();
  assert.equal(snapCD.run.state, 'finished');
  assert.equal(snapCD.run.saved, 14); // 7 for C + 7 for D
  assert.equal(snapCD.run.reusedAi, 7); // Store C reused ALL 7 AI descriptions from Store A (0 AI calls!)
  // Only Store D (ai_fresh) called AI (5 requests, one per product), and its prompt received Store A & C filenames to avoid!
  const newAiCalls = aiCalls.slice(aiCallsBeforeCD);
  assert.equal(newAiCalls.length, 5);
  assert.ok(newAiCalls.every((call) => /sp-\d-mat-truoc-\d-cha/.test(call.prompt)));

  // Logos switched cleanly: A -> C -> D.
  assert.deepEqual(engine.logos, ['blob:logo-a', 'blob:logo-c', 'blob:logo-d']);

  // Check zero filename collisions across A, C, D for SP 1.
  const sp1C = await (await resultDir.getDirectoryHandle('CuaHangC')).getDirectoryHandle('SP 1');
  const sp1D = await (await resultDir.getDirectoryHandle('CuaHangD')).getDirectoryHandle('SP 1');
  const filesA = [...sp1A.children.keys()].sort();
  const filesC = [...sp1C.children.keys()].sort();
  const filesD = [...sp1D.children.keys()].sort();
  assert.deepEqual(filesC, ['chc-sp-1-mat-truoc-1.jpg', 'chc-sp-1-mat-truoc-2.jpg']);
  assert.deepEqual(filesD, ['sp-1-goc-nghieng-1-shopd.jpg', 'sp-1-goc-nghieng-2-shopd.jpg']);
  assert.equal(new Set([...filesA, ...filesC, ...filesD]).size, 6);

  // Wait for post-run syncResultStates to update matrix.
  await runner.refreshResultStatus();
  const synced = runner.getSnapshot();
  assert.ok(synced.products.every((p) => p.storeStates[STORE_A.id].state === 'processed'
    && p.storeStates[STORE_C.id].state === 'processed'
    && p.storeStates[STORE_D.id].state === 'processed'));

  // 3. Add 1 brand-new image to SP 1, rescan, and run Store C with onlyMissingImages=true -> skips the 2 existing images and processes ONLY the 1 new image!
  const sp1Source = await parent.getDirectoryHandle('SP 1');
  sp1Source.addFile('IMG_003.jpg', JPEG);
  const sp1Prod = runner.getSnapshot().products.find((p) => p.name === 'SP 1');
  await runner.rescanProduct(sp1Prod.id);
  const sp1AfterRescan = runner.getSnapshot().products.find((p) => p.name === 'SP 1');
  assert.equal(sp1AfterRescan.storeStates[STORE_C.id].state, 'partial');
  assert.equal(sp1AfterRescan.storeStates[STORE_C.id].savedCount, 2);
  assert.equal(sp1AfterRescan.storeStates[STORE_C.id].missingFingerprints.length, 1);

  runner.setAllSelected(false);
  runner.setSelected(sp1AfterRescan.id, true);
  const incremental = await runner.start({
    storeTargets: [{
      store: STORE_C,
      logoUrl: STORE_C.logoUrl,
      renderOptions: STORE_C.watermarkOptions,
      outputSize: STORE_C.outputSize,
      model: 'gpt-6-luna',
      prompt: 'Default prompt',
      resultRoot: null,
    }],
    onlyMissingImages: true,
  });
  assert.equal(incremental.ok, true);
  await runner.idle();
  assert.equal(runner.getSnapshot().run.saved, 1);
  assert.equal(runner.getSnapshot().run.skipped, 2);
});

test('custom per-store output root & inline rename conflict protection', async () => {
  const defaultRoot = makeTree('DefaultOut', {});
  const customRoot = makeTree('CustomStoreC', {});
  const resultC = customRoot.addDir('Result').addDir('CuaHangC').addDir('SP 1');
  resultC.addFile('existing-1.jpg', JPEG);
  resultC.addFile('existing-2.jpg', JPEG);

  const inspected = await inspectStoreResultFolders(defaultRoot, [STORE_A, STORE_C], new Map([[STORE_C.id, customRoot]]));
  assert.equal(inspected.storeScanMap.get(STORE_A.id).size, 0);
  assert.equal(inspected.storeScanMap.get(STORE_C.id).get('sp 1').imageCount, 2);

  const file = await readOutputImageFile(customRoot, STORE_C.folderCode, 'SP 1', 'existing-1.jpg');
  assert.ok(file);

  await assert.rejects(
    () => renameOutputImageFile(customRoot, STORE_C.folderCode, 'SP 1', 'existing-1.jpg', 'existing-2'),
    (error) => error.code === 'rename_conflict',
  );
  const okName = await renameOutputImageFile(customRoot, STORE_C.folderCode, 'SP 1', 'existing-1.jpg', 'renamed-clean');
  assert.equal(okName, 'renamed-clean.jpg');
});

test('recommended 1200px JPG/WebP store presets: validation, preview extension & multi-store WebP output', async () => {
  const webpValidation = validateStoreDraft({
    name: 'Store WebP',
    folderCode: 'StoreWebP',
    outputSize: '1200-webp',
    nameSuffix: 'sw',
  }, []);
  assert.equal(webpValidation.ok, true);
  assert.equal(webpValidation.normalized.outputSize, '1200-webp');
  assert.ok(previewStoreFileName(webpValidation.normalized).endsWith('-sw.webp'));

  const jpgValidation = validateStoreDraft({
    name: 'Store JPG',
    folderCode: 'StoreJPG',
    outputSize: '1200-jpg',
    nameSuffix: 'sj',
  }, [webpValidation.normalized]);
  assert.equal(jpgValidation.ok, true);
  assert.equal(jpgValidation.normalized.outputSize, '1200-jpg');
  assert.ok(previewStoreFileName(jpgValidation.normalized).endsWith('-sj.jpg'));

  const parent = makeTree('WebpParent', { 'SP WebP': { '01.jpg': JPEG } });
  const renderOverrides = [];
  const resizes = [];
  const engine = {
    async setLogo() {},
    async render(file, _opts, overrides) {
      renderOverrides.push(overrides);
      return { blob: new Blob([`wm(${file.name})`], { type: overrides.mimeType || 'image/jpeg' }) };
    },
    async resize(_blob, w, h) {
      resizes.push([w, h]);
      return new Blob(['resized']);
    },
  };
  const runner = createAutoRunner({
    engine,
    pickDirectory: async () => parent,
    createAiImageDataUrl: async () => 'data:image/jpeg;base64,AA==',
    requestNames: async ({ productName, images }) => ({
      data: {
        items: images.map((img) => ({ imageId: img.id, suggestedName: `${productName.toLowerCase().replace(/\s+/g, '-')}-goc-chinh`, needsReview: false })),
        failed: [],
      },
    }),
    checkSession: async () => true,
  });

  const storeWebp = { id: 'store-w', ...webpValidation.normalized, logoUrl: 'blob:logo-w' };
  const storeJpg = { id: 'store-j', ...jpgValidation.normalized, logoUrl: 'blob:logo-j' };
  runner.setStores([storeWebp, storeJpg], new Map());
  runner.setTargetStoreIds([storeWebp.id, storeJpg.id]);
  await runner.addParentFolder();

  const startRes = await runner.start({
    storeTargets: [
      { store: storeWebp, logoUrl: storeWebp.logoUrl, renderOptions: storeWebp.watermarkOptions, outputSize: '1200-webp', model: 'gpt-6-luna', prompt: 'Default', resultRoot: null },
      { store: storeJpg, logoUrl: storeJpg.logoUrl, renderOptions: storeJpg.watermarkOptions, outputSize: '1200-jpg', model: 'gpt-6-luna', prompt: 'Default', resultRoot: null },
    ],
    onlyMissingImages: true,
  });
  assert.equal(startRes.ok, true);
  await runner.idle();

  assert.equal(resizes.length, 0, '1200px presets must not letterbox to 800x600');
  assert.deepEqual(renderOverrides[0], {
    maxDimension: 1200,
    mimeType: 'image/webp',
    targetMinBytes: 100 * 1024,
    targetMaxBytes: 250 * 1024,
  });
  assert.deepEqual(renderOverrides[1], {
    maxDimension: 1200,
    mimeType: 'image/jpeg',
    targetMinBytes: 100 * 1024,
    targetMaxBytes: 250 * 1024,
  });

  const webpDir = await (await (await parent.getDirectoryHandle('Result')).getDirectoryHandle('StoreWebP')).getDirectoryHandle('SP WebP');
  const jpgDir = await (await (await parent.getDirectoryHandle('Result')).getDirectoryHandle('StoreJPG')).getDirectoryHandle('SP WebP');
  const webpNames = [];
  for await (const name of webpDir.keys()) webpNames.push(name);
  const jpgNames = [];
  for await (const name of jpgDir.keys()) jpgNames.push(name);
  assert.ok(webpNames[0].endsWith('-sw.webp'), webpNames[0]);
  assert.ok(jpgNames[0].endsWith('-sj.jpg'), jpgNames[0]);

  const renamedWebp = await renameOutputImageFile(parent, 'StoreWebP', 'SP WebP', webpNames[0], 'doi-ten-webp');
  assert.equal(renamedWebp, 'doi-ten-webp.webp');
});
