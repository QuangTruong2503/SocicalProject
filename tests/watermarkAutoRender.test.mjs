// Original size vs 800×600 on both rendering paths: the Web Worker (OffscreenCanvas)
// and the main-thread fallback the engine uses when workers are unavailable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  KEEP_ORIGINAL_SIZE,
  MAX_OUTPUT_DIMENSION,
  OUTPUT_SIZE_IDS,
  OUTPUT_SIZE_PRESETS,
  encodeAdaptiveBlob,
  fitWithin,
  getOutputExtension,
  getOutputMimeType,
  normalizeOutputSize,
} from '../src/utils/watermarkRender.js';

const SOURCE = { width: 6000, height: 4000 };

function mockCanvasContext(log) {
  return {
    fillRect(...args) { log.push(['fill', ...args]); },
    drawImage(...args) { log.push(['draw', ...args.slice(1)]); },
  };
}

test('fitWithin: 0 keeps the size, the default clamps to 4096', () => {
  assert.deepEqual(fitWithin(6000, 4000, KEEP_ORIGINAL_SIZE), { width: 6000, height: 4000 });
  assert.deepEqual(fitWithin(6000, 4000, MAX_OUTPUT_DIMENSION), { width: 4096, height: 2731 });
  assert.deepEqual(fitWithin(300, 200, MAX_OUTPUT_DIMENSION), { width: 300, height: 200 }, 'never upscales');
});

test('worker: original size is not clamped, EXIF orientation is applied once, 800×600 letterboxes', async (t) => {
  const posted = [];
  const canvases = [];
  const bitmapOptions = [];
  const previous = { self: globalThis.self, OffscreenCanvas: globalThis.OffscreenCanvas, createImageBitmap: globalThis.createImageBitmap };
  globalThis.self = globalThis;
  globalThis.postMessage = (message) => posted.push(message);
  globalThis.createImageBitmap = async (source, options) => {
    bitmapOptions.push(options);
    return { ...(source.__size || SOURCE), close() {} };
  };
  globalThis.OffscreenCanvas = class {
    constructor(width, height) {
      this.width = width;
      this.height = height;
      this.log = [];
      canvases.push(this);
    }
    getContext() { return mockCanvasContext(this.log); }
    async convertToBlob() { return Object.assign(new Blob(['jpeg'], { type: 'image/jpeg' }), { __size: { width: this.createdWidth, height: this.createdHeight } }); }
  };
  t.after(() => Object.assign(globalThis, previous));
  await import(`../src/workers/watermark.worker.js?${Date.now()}`);

  const render = async (maxDimension) => {
    canvases.length = 0;
    await globalThis.onmessage({ data: { type: 'render', id: 1, file: new Blob(['x']), options: {}, maxDimension, thumbDimension: 360, quality: 0.92 } });
    return canvases[0];
  };
  const original = await render(KEEP_ORIGINAL_SIZE);
  assert.ok(original, `render posted: ${JSON.stringify(posted.at(-1))}`);
  assert.deepEqual(original.log.find((call) => call[0] === 'draw').slice(-2), [6000, 4000]);
  assert.deepEqual(bitmapOptions[0], { imageOrientation: 'from-image' });
  const clamped = await render(MAX_OUTPUT_DIMENSION);
  assert.deepEqual(clamped.log.find((call) => call[0] === 'draw').slice(-2), [4096, 2731]);

  canvases.length = 0;
  const blob = Object.assign(new Blob(['x']), { __size: SOURCE });
  await globalThis.onmessage({ data: { type: 'resize', id: 2, blob, width: 800, height: 600, quality: 0.9 } });
  const box = canvases[0];
  assert.deepEqual([box.width, box.height], [0, 0], 'backing store released after export');
  assert.deepEqual(box.log[0], ['fill', 0, 0, 800, 600], 'white 800×600 background');
  const [x, y, width, height] = box.log[1].slice(1);
  assert.deepEqual([x, Math.round(y), width, Math.round(height)], [0, 33, 800, 533], 'centered, proportional, not cropped');
  assert.ok(posted.every((message) => !message.error));
});

test('main-thread fallback: the engine passes 0 through and the export keeps 6000×4000', async (t) => {
  const exports = [];
  const previous = { document: globalThis.document, Image: globalThis.Image, createImageBitmap: globalThis.createImageBitmap };
  delete globalThis.createImageBitmap;
  t.mock.method(URL, 'createObjectURL', () => 'blob:test');
  t.mock.method(URL, 'revokeObjectURL', () => {});
  globalThis.Image = class {
    naturalWidth = SOURCE.width;
    naturalHeight = SOURCE.height;
    width = SOURCE.width;
    height = SOURCE.height;
    set src(value) { queueMicrotask(() => this.onload?.(value)); }
  };
  globalThis.document = {
    createElement() {
      const canvas = {
        getContext: () => ({ fillRect() {}, drawImage() {}, globalAlpha: 1 }),
        toBlob(callback, type) {
          exports.push([this.width, this.height]);
          callback(new Blob(['jpeg'], { type }));
        },
      };
      return canvas;
    },
  };
  t.after(() => Object.assign(globalThis, previous));

  const { createWatermarkEngine } = await import('../src/utils/watermarkEngine.js');
  const engine = createWatermarkEngine();
  assert.equal(await engine.usesWorker(), false, 'Node has no Worker: fallback path');
  await engine.render(new Blob(['x']), { size: 60 }, { maxDimension: KEEP_ORIGINAL_SIZE });
  assert.deepEqual(exports[0], [6000, 4000]);
  exports.length = 0;
  await engine.render(new Blob(['x']), { size: 60 });
  assert.deepEqual(exports[0], [4096, 2731], '/watermark default unchanged');
  exports.length = 0;
  await engine.resize(new Blob(['x']), 800, 600);
  assert.deepEqual(exports[0], [800, 600]);
  engine.dispose();
});

test('OUTPUT_SIZE_PRESETS & encodeAdaptiveBlob: in-range, bump, binary-search down, and floor', async () => {
  assert.deepEqual(OUTPUT_SIZE_IDS, ['800x600', '1200-jpg', '1200-webp', 'original']);
  assert.equal(normalizeOutputSize('1200-jpg'), '1200-jpg');
  assert.equal(normalizeOutputSize('1200-webp'), '1200-webp');
  assert.equal(normalizeOutputSize('unknown'), '800x600');
  assert.equal(getOutputExtension('1200-jpg'), 'jpg');
  assert.equal(getOutputExtension('1200-webp'), 'webp');
  assert.equal(getOutputMimeType('1200-webp'), 'image/webp');
  assert.equal(OUTPUT_SIZE_PRESETS.find((p) => p.id === '1200-jpg').maxDimension, 1200);

  // Already in [100KB, 250KB]
  const inRangeCalls = [];
  const inRange = await encodeAdaptiveBlob(async (q) => {
    inRangeCalls.push(q);
    return { size: 180 * 1024, q };
  }, { initialQuality: 86 });
  assert.deepEqual(inRangeCalls, [0.86]);
  assert.equal(inRange.size, 180 * 1024);

  // Under 100KB -> tries maxQuality (92) and keeps it if still <= 250KB
  const bumped = await encodeAdaptiveBlob(async (q) => ({ size: Math.round(q * 100 * 1024), q }), { initialQuality: 84 });
  assert.equal(bumped.q, 0.92);

  // Over 250KB at q0 -> binary searches down to highest quality <= 250KB
  const down = await encodeAdaptiveBlob(async (q) => ({ size: Math.round(q * 400 * 1024), q }), { initialQuality: 86 });
  assert.ok(down.size <= 250 * 1024);
  assert.ok(down.q >= 0.6 && down.q <= 0.63, `unexpected quality ${down.q}`);

  // Always over 250KB -> returns smallest seen
  const floor = await encodeAdaptiveBlob(async (q) => ({ size: Math.round(q * 1000 * 1024), q }), { initialQuality: 86 });
  assert.equal(floor.q, 0.45);
});

test('worker render (1200-webp), worker optimize, and main-thread optimizeBlob', async (t) => {
  const posted = [];
  const convertCalls = [];
  const canvases = [];
  const previous = {
    self: globalThis.self,
    OffscreenCanvas: globalThis.OffscreenCanvas,
    createImageBitmap: globalThis.createImageBitmap,
    document: globalThis.document,
    Image: globalThis.Image,
  };
  globalThis.self = globalThis;
  globalThis.postMessage = (message) => posted.push(message);
  globalThis.createImageBitmap = async () => ({ width: 2400, height: 1600, close() {} });
  globalThis.OffscreenCanvas = class {
    constructor(width, height) {
      this.width = width;
      this.height = height;
      this.log = [];
      canvases.push(this);
    }
    getContext() { return mockCanvasContext(this.log); }
    async convertToBlob({ type, quality }) {
      convertCalls.push({ type, quality });
      const size = Math.round((quality ?? 0.9) * (type === 'image/webp' ? 200 : 300) * 1024);
      return new Blob([new Uint8Array(size)], { type });
    }
  };
  t.after(() => Object.assign(globalThis, previous));
  await import(`../src/workers/watermark.worker.js?preset=${Date.now()}`);

  canvases.length = 0;
  await globalThis.onmessage({
    data: {
      type: 'render',
      id: 10,
      file: new Blob(['x']),
      options: {},
      maxDimension: 1200,
      thumbDimension: 360,
      quality: 0.92,
      mimeType: 'image/webp',
      targetMinBytes: 100 * 1024,
      targetMaxBytes: 250 * 1024,
    },
  });
  const renderReply = posted.at(-1);
  assert.equal(renderReply.error, undefined);
  assert.equal(renderReply.blob.type, 'image/webp');
  assert.ok(renderReply.blob.size <= 250 * 1024);
  assert.deepEqual(canvases[0].log.find((c) => c[0] === 'draw').slice(-2), [1200, 800]);
  assert.ok(convertCalls.some((c) => c.type === 'image/webp'));

  // Worker optimize
  canvases.length = 0;
  convertCalls.length = 0;
  await globalThis.onmessage({
    data: {
      type: 'optimize',
      id: 11,
      blob: new Blob(['x']),
      maxDimension: 1200,
      mimeType: 'image/jpeg',
      targetMinBytes: 100 * 1024,
      targetMaxBytes: 250 * 1024,
    },
  });
  const optReply = posted.at(-1);
  assert.equal(optReply.error, undefined);
  assert.equal(optReply.blob.type, 'image/jpeg');
  assert.ok(optReply.blob.size <= 250 * 1024);
  assert.deepEqual(canvases[0].log.find((c) => c[0] === 'draw').slice(-2), [1200, 800]);
  assert.deepEqual([canvases[0].width, canvases[0].height], [0, 0]);

  // Main-thread optimizeBlob fallback
  t.mock.method(URL, 'createObjectURL', () => 'blob:opt-test');
  t.mock.method(URL, 'revokeObjectURL', () => {});
  globalThis.Image = class {
    naturalWidth = 2400;
    naturalHeight = 1600;
    set src(value) { queueMicrotask(() => this.onload?.(value)); }
  };
  const fallbackSizes = [];
  globalThis.document = {
    createElement() {
      return {
        getContext: () => ({ fillRect() {}, drawImage() {} }),
        toBlob(callback, type, quality) {
          fallbackSizes.push([this.width, this.height, type]);
          callback(new Blob([new Uint8Array(Math.round((quality ?? 0.9) * 200 * 1024))], { type }));
        },
      };
    },
  };
  const { optimizeBlob } = await import('../src/hooks/useWatermarkProcessor.js');
  const fallbackBlob = await optimizeBlob(new Blob(['x']), {
    maxDimension: 1200,
    mimeType: 'image/webp',
    targetMinBytes: 100 * 1024,
    targetMaxBytes: 250 * 1024,
  });
  assert.equal(fallbackBlob.type, 'image/webp');
  assert.ok(fallbackBlob.size <= 250 * 1024);
  assert.deepEqual(fallbackSizes[0], [1200, 800, 'image/webp']);
});
