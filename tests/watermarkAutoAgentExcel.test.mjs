import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  buildAgentExportEntries,
  buildAgentPromptText,
  parseAgentPastedText,
  prepareSavedBatchRenames,
  resolveImportedImageNames,
  storeColumnHeader,
} from '../src/utils/watermarkAutoAgentNaming.js';
import {
  createAgentImageWorkbook,
  createSavedRenameWorkbook,
  parseAgentImageExcelFile,
  parseSavedRenameExcelFile,
} from '../src/utils/watermarkAutoAgentExcel.js';
import { createAutoRunner } from '../src/hooks/useWatermarkAutoProcessor.js';
import { imagesSpec, makeTree } from './fixtures/fakeFileSystem.mjs';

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
  watermarkOptions: { size: 55, opacity: 75, margin: 2, tiled: false, logoPosition: 'top-left' },
  outputSize: '800x600',
  namingMode: 'reuse',
  namePrefix: 'chc',
  nameSuffix: '',
  customPrompt: '',
};

function workbookToFile(workbook, name = 'agent.xlsx') {
  const bytes = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
  return new File([bytes], name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

test('Agent Excel roundtrip (shared column & multi-store columns), paste parser, and cross-session fingerprint matching', async () => {
  const products = [
    {
      id: 'p1',
      name: 'Bép cắt plasma P80',
      folderName: 'Bép cắt plasma P80',
      relativePath: 'SanPham/Bép cắt plasma P80',
      selected: true,
      images: [
        { id: 'p1-1', sourceName: 'IMG_1.jpg', size: 1000, lastModified: 101, position: 1 },
        { id: 'p1-2', sourceName: 'IMG_2.jpg', size: 1200, lastModified: 102, position: 2 },
      ],
    },
  ];

  // 1. Multi-store columns Excel export -> Agent fills separate SEO names -> parse & resolve.
  const { workbook, entries } = createAgentImageWorkbook({
    products,
    stores: [STORE_A, STORE_C],
    multiStoreColumns: true,
  });
  assert.equal(entries.length, 2);

  const prompt = buildAgentPromptText({ entries, stores: [STORE_A, STORE_C], userPrompt: 'Tối đa 20 ký tự', multiStoreColumns: true });
  assert.match(prompt, /Tên mới \[CuaHangA\]/);
  assert.match(prompt, /Tên mới \[CuaHangC\]/);
  assert.match(prompt, /Tối đa 20 ký tự/);

  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const headers = XLSX.utils.sheet_to_json(sheet, { header: 1 })[0];
  const colA = headers.indexOf(storeColumnHeader(STORE_A));
  const colC = headers.indexOf(storeColumnHeader(STORE_C));
  assert.ok(colA >= 0 && colC >= 0);

  sheet[XLSX.utils.encode_cell({ r: 1, c: colA })] = { t: 's', v: 'bep-p80-truoc.jpg' };
  sheet[XLSX.utils.encode_cell({ r: 1, c: colC })] = { t: 's', v: 'plasma-p80-goc-1' };
  sheet[XLSX.utils.encode_cell({ r: 2, c: colA })] = { t: 's', v: 'bep-p80-tem' };
  sheet[XLSX.utils.encode_cell({ r: 2, c: colC })] = { t: 's', v: 'plasma-p80-tem-so' };

  const parsed = await parseAgentImageExcelFile(workbookToFile(workbook));
  // Simulate a page reload where runtime image IDs changed from p1-1 -> p9-1, keeping same fingerprint!
  const reloadedProducts = [{
    ...products[0],
    id: 'p9',
    images: products[0].images.map((img, i) => ({ ...img, id: `p9-${i + 1}` })),
  }];
  const resolved = resolveImportedImageNames({ rows: parsed, products: reloadedProducts, stores: [STORE_A, STORE_C] });
  assert.equal(resolved.selectedCovered, 2);
  assert.equal(resolved.missingEntries.length, 0);
  assert.equal(resolved.previewRows[0].storePreviews[STORE_A.id], 'bep-p80-truoc.jpg');
  assert.equal(resolved.previewRows[0].storePreviews[STORE_C.id], 'plasma-p80-goc-1.jpg');

  // 2. Markdown paste parser from Agent chat.
  const md = `
| ID ảnh | Tên ảnh mới |
| --- | --- |
| p1-1 | bep-p80-toan-canh.jpg |
| p1-2 | Bép P80 cận cảnh |
`;
  const pastedRows = parseAgentPastedText(md, buildAgentExportEntries({ products }));
  const fromPaste = resolveImportedImageNames({ rows: pastedRows, products, stores: [STORE_A, STORE_C] });
  assert.equal(fromPaste.selectedCovered, 2);
  assert.equal(fromPaste.previewRows[0].storePreviews[STORE_A.id], 'bep-p80-toan-canh-cha.jpg');
  assert.equal(fromPaste.previewRows[0].storePreviews[STORE_C.id], 'chc-bep-p80-toan-canh.jpg');
  assert.equal(fromPaste.previewRows[1].storePreviews[STORE_A.id], 'bep-p80-can-canh-cha.jpg');

  // 3. Rejects formulas in Excel.
  sheet[XLSX.utils.encode_cell({ r: 1, c: colA })] = { t: 's', f: 'CONCAT("a","b")', v: 'ab' };
  await assert.rejects(() => parseAgentImageExcelFile(workbookToFile(workbook)), /công thức/i);
});

test('Zero-API multi-store run from Agent Excel + batch rename already-saved files (including swapped names)', async () => {
  const parent = makeTree('SanPham', {
    'Bép P80': imagesSpec(2),
  });
  let aiCalled = 0;
  let seq = 0;
  const runner = createAutoRunner({
    engine: {
      async setLogo() {},
      async render(file) { return { blob: new Blob([`wm:${file.name}`], { type: 'image/jpeg' }) }; },
      async resize(blob) { return blob; },
    },
    pickDirectory: async () => parent,
    createAiImageDataUrl: async () => 'data:image/jpeg;base64,AAAA',
    // Even with session false (no AI API auth!), Excel mode must succeed!
    checkSession: async () => false,
    newId: () => `id-${++seq}`,
    schedule: (cb) => cb(),
    requestNames: async () => {
      aiCalled += 1;
      throw new Error('API AI must not be called in Excel/Agent mode!');
    },
  });

  runner.setStores([STORE_A, STORE_C]);
  runner.setTargetStoreIds([STORE_A.id, STORE_C.id]);
  await runner.addParentFolder();

  const products = runner.getSnapshot().products;
  const pasted = parseAgentPastedText('p1-1: bep-p80-mat-truoc\np1-2: bep-p80-tem-so', buildAgentExportEntries({ products }));
  const resolved = resolveImportedImageNames({ rows: pasted, products, stores: [STORE_A, STORE_C] });

  const started = await runner.start({
    storeTargets: [
      { store: STORE_A, logoUrl: STORE_A.logoUrl, renderOptions: STORE_A.watermarkOptions, outputSize: '800x600', model: '', prompt: '', resultRoot: null },
      { store: STORE_C, logoUrl: STORE_C.logoUrl, renderOptions: STORE_C.watermarkOptions, outputSize: '800x600', model: '', prompt: '', resultRoot: null },
    ],
    onlyMissingImages: true,
    namingSource: 'excel',
    externalNames: { shared: resolved.shared, byStore: resolved.byStore },
  });
  assert.equal(started.ok, true);
  await runner.idle();
  await runner.refreshResultStatus();

  assert.equal(aiCalled, 0);
  const resDir = await parent.getDirectoryHandle('Result');
  const filesA = [...(await (await resDir.getDirectoryHandle('CuaHangA')).getDirectoryHandle('Bép P80')).children.keys()].sort();
  const filesC = [...(await (await resDir.getDirectoryHandle('CuaHangC')).getDirectoryHandle('Bép P80')).children.keys()].sort();
  assert.deepEqual(filesA, ['bep-p80-mat-truoc-cha.jpg', 'bep-p80-tem-so-cha.jpg']);
  assert.deepEqual(filesC, ['chc-bep-p80-mat-truoc.jpg', 'chc-bep-p80-tem-so.jpg']);

  // Now export Saved Rename Excel, swap the two filenames in CuaHangA (a <-> b) and rename one in CuaHangC!
  const savedItems = runner.getSnapshot().savedItems;
  assert.equal(savedItems.length, 4);
  const renameWb = createSavedRenameWorkbook(savedItems);
  const rSheet = renameWb.Sheets[renameWb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(rSheet, { header: 1 });
  const idxA1 = rows.findIndex((r, i) => i > 0 && r[4] === 'bep-p80-mat-truoc-cha.jpg');
  const idxA2 = rows.findIndex((r, i) => i > 0 && r[4] === 'bep-p80-tem-so-cha.jpg');
  const idxC1 = rows.findIndex((r, i) => i > 0 && r[4] === 'chc-bep-p80-mat-truoc.jpg');

  // Swap A1 <-> A2 and give C1 a brand new SEO name.
  rSheet[XLSX.utils.encode_cell({ r: idxA1, c: 5 })] = { t: 's', v: 'bep-p80-tem-so-cha' };
  rSheet[XLSX.utils.encode_cell({ r: idxA2, c: 5 })] = { t: 's', v: 'bep-p80-mat-truoc-cha' };
  rSheet[XLSX.utils.encode_cell({ r: idxC1, c: 5 })] = { t: 's', v: 'chc-p80-anh-chinh' };

  const parsedRenames = await parseSavedRenameExcelFile(workbookToFile(renameWb, 'rename.xlsx'));
  const plan = prepareSavedBatchRenames(parsedRenames, savedItems);
  assert.equal(plan.length, 3);
  const batchResult = await runner.batchRenameSavedFiles(plan);
  assert.equal(batchResult.renamed, 3);

  const filesCAfter = [...(await (await resDir.getDirectoryHandle('CuaHangC')).getDirectoryHandle('Bép P80')).children.keys()].sort();
  assert.deepEqual(filesCAfter, ['chc-bep-p80-tem-so.jpg', 'chc-p80-anh-chinh.jpg']);

  // Duplicate target names in the same store+product folder must be rejected before renaming anything.
  const badSheet = createSavedRenameWorkbook(runner.getSnapshot().savedItems);
  const bSheet = badSheet.Sheets[badSheet.SheetNames[0]];
  const bRows = XLSX.utils.sheet_to_json(bSheet, { header: 1 });
  const b1 = bRows.findIndex((r, i) => i > 0 && r[1] === 'Cửa hàng A');
  const b2 = bRows.findIndex((r, i) => i > b1 && r[1] === 'Cửa hàng A');
  bSheet[XLSX.utils.encode_cell({ r: b1, c: 5 })] = { t: 's', v: 'trung-ten' };
  bSheet[XLSX.utils.encode_cell({ r: b2, c: 5 })] = { t: 's', v: 'trung-ten' };
  const badParsed = await parseSavedRenameExcelFile(workbookToFile(badSheet, 'bad.xlsx'));
  assert.throws(() => prepareSavedBatchRenames(badParsed, runner.getSnapshot().savedItems), /bị trùng/i);
});
