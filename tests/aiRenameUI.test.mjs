import { dom } from './fixtures/notificationsDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';

globalThis.FileReader = dom.window.FileReader;
globalThis.localStorage = dom.window.localStorage;
globalThis.ResizeObserver ??= class ResizeObserver { observe() {} unobserve() {} disconnect() {} };
const { default: WatermarkGallery } = await import('../src/components/watermark/WatermarkGallery.jsx');
const { DEFAULT_IMAGE_NAME_PROMPT } = await import('../src/utils/aiImageNaming.js');
const { AuthContext } = await import('../src/context/authContext.js');
const { useAiNamingAccess } = await import('../src/hooks/useAiNamingAccess.js');
const { NETWORK_RESEND_DELAY_MS } = await import('../src/services/imageNameService.js');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
let applyStats;
let cardDownloads;

const ALL_MODELS = ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol'];
const PRODUCT = 'Máy khoan Bosch GSB 13 RE';
const PRO_USER = { user: { id: 'user-1' }, profile: { id: 'user-1', role: 'user', plan: 'pro', status: 'active' }, isInitializing: false };
let root;
let fetchQueue;
let fetchCalls;
let renameCalls;
let manualRenames;
let loginRequests;
let setResultsFromTest;
let setAuthFromTest;

const makeResults = (count, prefix = 'res', start = 1) => Array.from({ length: count }, (_, index) => ({
  id: `${prefix}-${start + index}`,
  fileName: `may-khoan_0${start + index}.jpg`,
  url: `blob:result-${prefix}-${start + index}`,
  thumb: `blob:thumb-${prefix}-${start + index}`,
  blob: new dom.window.Blob(['watermarked'], { type: 'image/jpeg' }),
  sourceFile: { name: `source-${start + index}` },
}));

// Real useAiNamingAccess hook, as on the page; only Supabase is mocked.
function Gallery({ initial }) {
  const [results, setResults] = useState(initial);
  const aiAccess = useAiNamingAccess();
  setResultsFromTest = setResults;
  return React.createElement('div', { className: 'wm-page' }, React.createElement(WatermarkGallery, {
    results,
    productName: PRODUCT,
    aiAccess,
    onRequestAiLogin() { loginRequests.push('/watermark'); },
    onClear() {},
    onDownloadAll() {},
    onRemoveResult() {},
    onResultDownload(result) {
      cardDownloads.push(result.id);
      if (globalThis.__telemetryThrows) throw new Error('telemetry down');
    },
    onRenameFile(index, fileName) {
      manualRenames.push([index, fileName]);
      setResults((current) => current.map((result, i) => (i === index ? { ...result, fileName } : result)));
    },
    // Same contract as Watermark.jsx: only IDs that still exist are renamed.
    onRenameById(namesById, stats) {
      renameCalls.push(namesById);
      applyStats.push(stats);
      setResults((current) => current.map((result) => (namesById[result.id] ? { ...result, fileName: namesById[result.id] } : result)));
    },
  }));
}

function Harness({ initial, auth }) {
  const [authValue, setAuthValue] = useState(auth);
  setAuthFromTest = setAuthValue;
  return React.createElement(AuthContext.Provider, { value: authValue }, React.createElement(Gallery, { initial }));
}

async function render(results, auth = PRO_USER) {
  root ??= createRoot(document.querySelector('#root'));
  await act(async () => { root.render(React.createElement(Harness, { initial: results, auth })); });
  await settle();
}
async function settle(ms = 20) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const dialog = () => document.querySelector('[role="dialog"]');
const button = (text, scope = document) => [...scope.querySelectorAll('button')].find((item) => item.textContent.trim().startsWith(text));
const nameInput = (id) => document.getElementById(`wm-ai-name-${id}`);
async function click(element) { assert.ok(element, 'control exists'); await act(async () => { element.click(); }); await settle(); }
async function type(element, value) {
  const proto = element.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value);
    element.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
}
async function openAiDialog() {
  const trigger = document.querySelector('.wm-ai-rename-button');
  assert.match(trigger.textContent, /Đặt tên bằng AI/);
  await click(trigger);
  assert.ok(dialog(), 'AI dialog open');
}
async function generate() { await click(button('Tạo', dialog()) || button('Thử lại', dialog())); await settle(30); }
const respond = (status, body, headers) => () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const ok = (items, failed = []) => respond(200, { items, failed, model: 'gpt-6-luna' });

test.beforeEach(async () => {
  fetchQueue = [];
  fetchCalls = [];
  renameCalls = [];
  applyStats = [];
  cardDownloads = [];
  globalThis.__telemetryThrows = false;
  manualRenames = [];
  loginRequests = [];
  globalThis.__aiThumbnailCalls = [];
  globalThis.__aiRenameSession = undefined;
  globalThis.__aiAccessRpc = undefined;
  globalThis.__aiRpcCalls = [];
  localStorage.clear();
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, headers: init.headers, body: JSON.parse(init.body), signal: init.signal });
    const next = fetchQueue.shift();
    if (!next) throw new TypeError('Failed to fetch');
    return next(init);
  };
  if (root) await act(async () => { root.unmount(); });
  root = null;
});

test('suggests names by ID, retries only failed images, applies edits, downloads with new names', async () => {
  await render(makeResults(3));
  await openAiDialog();

  const productInput = document.getElementById('wm-ai-product-name');
  assert.equal(productInput.value, PRODUCT);
  assert.equal(document.activeElement, productInput, 'focus starts in the dialog');
  assert.match(dialog().textContent, /3 ảnh sẽ được xử lý/);
  assert.match(document.getElementById('wm-ai-rename-privacy').textContent, /OpenAI/);
  assert.equal(button('Áp dụng tên', dialog()).disabled, true);

  // Shuffled answer with one image missing.
  fetchQueue.push(ok([
    { imageId: 'res-3', suggestedName: 'may-khoan-bosch-gsb-13-re-phu-kien', needsReview: false },
    { imageId: 'res-1', suggestedName: 'may-khoan-bosch-gsb-13-re-toan-canh', needsReview: false },
  ], [{ imageId: 'res-2', code: 'missing' }]));
  await generate();

  assert.equal(fetchCalls.length, 1);
  const [call] = fetchCalls;
  assert.equal(call.url, 'https://project.supabase.co/functions/v1/suggest-image-names');
  assert.equal(call.headers.Authorization, 'Bearer user-jwt');
  assert.ok(!JSON.stringify(call).includes('sk-'), 'no OpenAI key in the browser request');
  assert.equal(call.body.productName, PRODUCT);
  assert.equal(call.body.prompt, DEFAULT_IMAGE_NAME_PROMPT);
  assert.equal(call.body.model, 'gpt-6-luna');
  assert.deepEqual(call.body.images.map(({ id, position }) => [id, position]), [['res-1', 1], ['res-2', 2], ['res-3', 3]]);
  assert.ok(call.body.images.every((image) => image.dataUrl.startsWith('data:image/jpeg;base64,')));
  // The original (no logo) was downscaled to 384px; the exported blob was not touched.
  assert.deepEqual(globalThis.__aiThumbnailCalls.map((entry) => [entry.source.name, entry.maxDimension]), [['source-1', 384], ['source-2', 384], ['source-3', 384]]);

  assert.equal(nameInput('res-1').value, 'may-khoan-bosch-gsb-13-re-toan-canh');
  assert.equal(nameInput('res-3').value, 'may-khoan-bosch-gsb-13-re-phu-kien');
  assert.equal(nameInput('res-2').value, '');
  assert.match(dialog().textContent, /AI chưa đặt được tên cho ảnh này/);
  assert.equal(renameCalls.length, 0, 'nothing renamed before "Áp dụng tên"');

  fetchQueue.push(ok([{ imageId: 'res-2', suggestedName: 'may-khoan-bosch-gsb-13-re-dau-kep', needsReview: true }]));
  await generate();
  assert.equal(fetchCalls.length, 2);
  assert.deepEqual(fetchCalls[1].body.images.map((image) => image.id), ['res-2'], 'retry sends only the failed image');
  assert.equal(nameInput('res-2').value, 'may-khoan-bosch-gsb-13-re-dau-kep');
  assert.match(dialog().textContent, /Cần kiểm tra/);

  // Editing re-normalizes locally and never calls the API.
  await type(nameInput('res-2'), 'Đầu kẹp  MỚI!!');
  assert.match(dialog().textContent, /→ dau-kep-moi\.jpg/);
  await type(nameInput('res-3'), 'may-khoan-bosch-gsb-13-re-toan-canh');
  assert.match(dialog().textContent, /→ may-khoan-bosch-gsb-13-re-toan-canh-2\.jpg/, 'duplicate gets a suffix');
  assert.equal(fetchCalls.length, 2);

  await click(button('Áp dụng tên (3)', dialog()));
  assert.equal(fetchCalls.length, 2);
  assert.deepEqual(renameCalls, [{
    'res-1': 'may-khoan-bosch-gsb-13-re-toan-canh.jpg',
    'res-2': 'dau-kep-moi.jpg',
    'res-3': 'may-khoan-bosch-gsb-13-re-toan-canh-2.jpg',
  }]);
  assert.equal(dialog(), null);

  // Single download uses the new (unique) name.
  const downloads = [];
  const originalClick = dom.window.HTMLAnchorElement.prototype.click;
  dom.window.HTMLAnchorElement.prototype.click = function captureDownload() { downloads.push(this.download); };
  try {
    const cards = [...document.querySelectorAll('.wm-result-card')];
    await click(cards[1].querySelector('.wm-result-dl-btn'));
  } finally {
    dom.window.HTMLAnchorElement.prototype.click = originalClick;
  }
  assert.deepEqual(downloads, ['dau-kep-moi.jpg']);
  assert.deepEqual(cardDownloads, ['res-2'], 'single downloads go through the shared usage callback');
});

test('a failing usage callback never blocks the single download', async () => {
  await render(makeResults(2));
  globalThis.__telemetryThrows = true;
  const downloads = [];
  const originalClick = dom.window.HTMLAnchorElement.prototype.click;
  dom.window.HTMLAnchorElement.prototype.click = function captureDownload() { downloads.push(this.download); };
  try {
    await click(document.querySelector('.wm-result-card .wm-result-dl-btn'));
  } finally {
    dom.window.HTMLAnchorElement.prototype.click = originalClick;
  }
  assert.equal(downloads.length, 1);
  assert.deepEqual(cardDownloads, ['res-1']);
});

test('cancel does not rename; suggestions survive reopening without a new API call', async () => {
  await render(makeResults(2));
  await openAiDialog();
  fetchQueue.push(ok([
    { imageId: 'res-1', suggestedName: 'may-khoan-toan-canh', needsReview: false },
    { imageId: 'res-2', suggestedName: 'may-khoan-mat-sau', needsReview: false },
  ]));
  await generate();
  await click(button('Hủy', dialog()));

  assert.equal(dialog(), null);
  assert.equal(renameCalls.length, 0);
  assert.deepEqual([...document.querySelectorAll('.wm-result-name')].map((node) => node.textContent), ['may-khoan_01.jpg', 'may-khoan_02.jpg']);

  await openAiDialog();
  assert.equal(nameInput('res-1').value, 'may-khoan-toan-canh');
  assert.equal(fetchCalls.length, 1);
  assert.equal(button('Tạo lại tất cả', dialog()).textContent.trim(), 'Tạo lại tất cả');
});

test('a response arriving after the dialog closed is ignored', async () => {
  await render(makeResults(2));
  await openAiDialog();
  let resolveLate;
  fetchQueue.push(() => new Promise((resolve) => { resolveLate = resolve; }));
  await generate();
  assert.match(button('Đang phân tích', dialog()).textContent, /0\/2/);
  assert.equal(button('Áp dụng tên', dialog()).disabled, true, 'apply is locked while running');

  await act(async () => { document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  assert.equal(dialog(), null, 'Escape closes the dialog');
  assert.equal(fetchCalls[0].signal.aborted, true, 'in-flight request is aborted');

  await act(async () => { resolveLate(ok([{ imageId: 'res-1', suggestedName: 'late-name', needsReview: false }])()); });
  await settle(30);
  assert.equal(renameCalls.length, 0);
  await openAiDialog();
  assert.equal(nameInput('res-1').value, '');
});

test('a response for a replaced result set never renames the new images', async () => {
  await render(makeResults(2));
  await openAiDialog();
  let resolveLate;
  fetchQueue.push(() => new Promise((resolve) => { resolveLate = resolve; }));
  await generate();

  await act(async () => { setResultsFromTest(makeResults(2, 'new', 10)); });
  await act(async () => { resolveLate(ok([
    { imageId: 'res-1', suggestedName: 'old-a', needsReview: false },
    { imageId: 'res-2', suggestedName: 'old-b', needsReview: false },
  ])()); });
  await settle(30);

  assert.equal(nameInput('new-10').value, '');
  assert.equal(nameInput('new-11').value, '');
  assert.equal(button('Áp dụng tên', dialog()).disabled, true);
});

test('missing API key: clear message, manual names still work', async () => {
  await render(makeResults(2));
  await openAiDialog();
  fetchQueue.push(respond(503, { error: { code: 'not_configured', message: 'server text' } }));
  await generate();

  const alert = [...dialog().querySelectorAll('[role="alert"]')].map((node) => node.textContent).join(' ');
  assert.match(alert, /chưa được cấu hình/);
  assert.equal(fetchCalls.length, 1, 'fatal error stops further requests');
  assert.equal(button('Áp dụng tên', dialog()).disabled, true);

  await type(nameInput('res-1'), 'Tên tự nhập');
  await click(button('Áp dụng tên (1)', dialog()));
  assert.deepEqual(renameCalls, [{ 'res-1': 'ten-tu-nhap.jpg' }]);
});

test('rate limit, timeout, network and session errors have specific messages', async () => {
  const scenarios = [
    [respond(429, { error: { code: 'rate_limited', message: 'x', retryAfterSeconds: 120 } }), /quá nhiều yêu cầu.*khoảng 2 phút/],
    [respond(429, { error: { code: 'upstream_rate_limited', message: 'x' } }), /OpenAI đang giới hạn tần suất/],
    [respond(504, { error: { code: 'upstream_timeout', message: 'x' } }), /AI phản hồi quá lâu/],
    [null, /Không kết nối được dịch vụ AI/],
    [respond(404, {}), /Không tìm thấy dịch vụ AI/],
  ];
  for (const [response, message] of scenarios) {
    await render(makeResults(1));
    await openAiDialog();
    if (response) fetchQueue.push(response);
    await generate();
    // A network failure is resent once (same requestId) before it is reported.
    if (!response) await settle(NETWORK_RESEND_DELAY_MS + 100);
    assert.match(dialog().textContent, message);
    await click(button('Hủy', dialog()));
    await act(async () => { root.unmount(); });
    root = null;
  }

  globalThis.__aiRenameSession = null;
  await render(makeResults(1));
  await openAiDialog();
  await generate();
  assert.match(dialog().textContent, /Phiên đăng nhập đã hết hạn/);
  assert.equal(fetchCalls.length, scenarios.length + 1, 'no request without a session');
  // Scenario 4 (network) made calls #4 and #5: the resend reuses the batch requestId.
  assert.equal(fetchCalls[3].body.requestId, fetchCalls[4].body.requestId);
  assert.notEqual(fetchCalls[2].body.requestId, fetchCalls[3].body.requestId);
});

test('large sets are split into ≤12-image requests with at most 2 in flight', async () => {
  await render(makeResults(25));
  await openAiDialog();
  let inFlight = 0;
  let peak = 0;
  const answer = (init) => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    const ids = JSON.parse(init.body).images.map((image) => image.id);
    return new Promise((resolve) => setTimeout(() => {
      inFlight -= 1;
      resolve(ok(ids.map((imageId) => ({ imageId, suggestedName: `kim-${imageId}`, needsReview: false })))());
    }, 10));
  };
  fetchQueue.push(answer, answer, answer);
  await generate();
  await settle(160);

  assert.deepEqual(fetchCalls.map((call) => call.body.images.length), [12, 12, 1]);
  assert.ok(peak <= 2);
  assert.equal(button('Áp dụng tên (25)', dialog()).disabled, false);
});

test('product name is required; prompt is editable and restorable', async () => {
  await render(makeResults(1));
  await openAiDialog();
  await type(document.getElementById('wm-ai-product-name'), '   ');
  await generate();
  assert.equal(fetchCalls.length, 0);
  assert.match(dialog().querySelector('[role="alert"]').textContent, /Vui lòng nhập tên sản phẩm/);
  assert.equal(document.getElementById('wm-ai-product-name').getAttribute('aria-invalid'), 'true');

  await type(document.getElementById('wm-ai-product-name'), 'Kìm điện');
  const prompt = document.getElementById('wm-ai-prompt');
  await type(prompt, 'Prompt riêng cho {{productName}}');
  assert.equal(button('Khôi phục mặc định', dialog()).disabled, false);
  fetchQueue.push(ok([{ imageId: 'res-1', suggestedName: 'kim-dien-toan-canh', needsReview: false }]));
  await generate();
  assert.equal(fetchCalls[0].body.prompt, 'Prompt riêng cho {{productName}}');
  assert.equal(fetchCalls[0].body.productName, 'Kìm điện');

  await click(button('Khôi phục mặc định', dialog()));
  assert.equal(prompt.value, DEFAULT_IMAGE_NAME_PROMPT);
  // Every editable name has an accessible label.
  assert.ok(document.querySelector('label[for="wm-ai-name-res-1"]'));
});

test('model and prompt survive close/apply and are sent in every batch; controls lock during a run', async () => {
  await render(makeResults(13));
  await openAiDialog();
  const customPrompt = 'Mô tả ảnh của {{productName}} theo góc chụp';
  await type(document.getElementById('wm-ai-prompt'), customPrompt);
  const selectModel = async (value) => {
    await act(async () => {
      const select = document.getElementById('wm-ai-model');
      select.value = value;
      select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
  };
  await selectModel('gpt-6.1-terra');
  assert.ok(document.querySelector('label[for="wm-ai-model"]'));
  assert.equal(document.getElementById('wm-ai-prompt').closest('details'), null, 'prompt is visible immediately');
  await click(button('Hủy', dialog()));
  assert.equal(renameCalls.length, 0);
  await openAiDialog();
  assert.equal(document.getElementById('wm-ai-model').value, 'gpt-6.1-terra');
  assert.equal(document.getElementById('wm-ai-prompt').value, customPrompt);

  const pending = [];
  const deferred = (init) => new Promise((resolve) => pending.push(() => resolve(new Response(JSON.stringify({
    items: JSON.parse(init.body).images.map(({ id }) => ({ imageId: id, suggestedName: `ten-${id}`, needsReview: false })),
    failed: [],
  }), { status: 200 }))));
  fetchQueue.push(deferred, deferred);
  await generate();
  await settle(80);
  assert.equal(fetchCalls.length, 2);
  assert.equal(document.getElementById('wm-ai-model').disabled, true);
  assert.equal(document.getElementById('wm-ai-prompt').disabled, true);
  assert.ok(fetchCalls.every(({ body }) => body.model === 'gpt-6.1-terra' && body.prompt === customPrompt));
  await act(async () => { pending.forEach((resolve) => resolve()); });
  await settle();
  await click(button('Áp dụng tên', dialog()));
  await openAiDialog();
  assert.equal(document.getElementById('wm-ai-model').value, 'gpt-6.1-terra');
  assert.equal(document.getElementById('wm-ai-prompt').value, customPrompt);

  await selectModel('gpt-6.2-sol');
  fetchQueue.push(ok([]), ok([]));
  await generate();
  assert.ok(fetchCalls.slice(2).every(({ body }) => body.model === 'gpt-6.2-sol'));
});

test('prompt autosaves across page remounts, including blank prompts and restoring the default', async () => {
  const remountPage = async () => {
    await act(async () => { root.unmount(); });
    root = null;
    await render(makeResults(1));
    await openAiDialog();
  };
  await render(makeResults(1));
  await openAiDialog();
  const customPrompt = 'Prompt riêng đã lưu\nSản phẩm: {{productName}}';
  await type(document.getElementById('wm-ai-prompt'), customPrompt);

  // No generation, apply or close is needed to save the user's edits.
  await remountPage();
  assert.equal(document.getElementById('wm-ai-prompt').value, customPrompt);
  fetchQueue.push(ok([{ imageId: 'res-1', suggestedName: 'ten-moi', needsReview: false }]));
  await generate();
  assert.equal(fetchCalls[0].body.prompt, customPrompt);

  await type(document.getElementById('wm-ai-prompt'), '');
  await remountPage();
  assert.equal(document.getElementById('wm-ai-prompt').value, '');
  await click(button('Khôi phục mặc định', dialog()));
  await remountPage();
  assert.equal(document.getElementById('wm-ai-prompt').value, DEFAULT_IMAGE_NAME_PROMPT);
});

test('unavailable local storage does not prevent editing or generating with a custom prompt', async () => {
  const storageProto = dom.window.Storage.prototype;
  const originalGet = storageProto.getItem;
  const originalSet = storageProto.setItem;
  try {
    storageProto.getItem = storageProto.setItem = () => { throw new DOMException('Storage disabled', 'SecurityError'); };
    await render(makeResults(1));
    await openAiDialog();
    assert.equal(document.getElementById('wm-ai-prompt').value, DEFAULT_IMAGE_NAME_PROMPT);
    await type(document.getElementById('wm-ai-prompt'), 'Prompt không cần bộ nhớ');
    fetchQueue.push(ok([{ imageId: 'res-1', suggestedName: 'ten-moi', needsReview: false }]));
    await generate();
    assert.equal(fetchCalls[0].body.prompt, 'Prompt không cần bộ nhớ');
  } finally {
    storageProto.getItem = originalGet;
    storageProto.setItem = originalSet;
  }
});

test('only server-granted models appear; revoked selections refresh without losing prompt or suggestions', async () => {
  let models = ['gpt-6.1-terra'];
  globalThis.__aiAccessRpc = () => ({ data: models, error: null });
  // Even a Free account may use the models the server grants it.
  await render(makeResults(1), { ...PRO_USER, profile: { ...PRO_USER.profile, plan: 'free' } });
  await openAiDialog();
  assert.deepEqual([...document.querySelectorAll('#wm-ai-model option')].map((option) => option.value), models);
  assert.equal(document.getElementById('wm-ai-model').value, 'gpt-6.1-terra');
  await type(document.getElementById('wm-ai-prompt'), 'Prompt giữ lại');
  fetchQueue.push(ok([{ imageId: 'res-1', suggestedName: 'ten-sol', needsReview: false }]));
  await generate();
  assert.equal(fetchCalls[0].body.model, 'gpt-6.1-terra');

  models = ['gpt-6-luna'];
  fetchQueue.push(respond(403, { error: { code: 'AI_NAMING_MODEL_DENIED' } }));
  await generate();
  await settle();
  assert.deepEqual([...document.querySelectorAll('#wm-ai-model option')].map((option) => option.value), models);
  assert.equal(nameInput('res-1').value, 'ten-sol');
  assert.equal(document.getElementById('wm-ai-prompt').value, 'Prompt giữ lại');
  fetchQueue.push(ok([{ imageId: 'res-1', suggestedName: 'ten-luna', needsReview: false }]));
  await generate();
  assert.equal(fetchCalls.at(-1).body.model, 'gpt-6-luna');

  models = [];
  await act(async () => { dom.window.dispatchEvent(new dom.window.Event('focus')); });
  await settle();
  assert.equal(button('Tạo lại tất cả', dialog()).disabled, true);
  assert.equal(button('Áp dụng tên', dialog()).disabled, false, 'existing suggestions remain usable after permission revocation');
});

test('unreadable original falls back to the exported image', async () => {
  const [result] = makeResults(1);
  result.sourceFile = { name: 'broken' };
  await render([result]);
  await openAiDialog();
  fetchQueue.push(ok([{ imageId: 'res-1', suggestedName: 'kim-toan-canh', needsReview: false }]));
  await generate();
  assert.deepEqual(globalThis.__aiThumbnailCalls.map((entry) => entry.source.name ?? 'exported-blob'), ['broken', 'exported-blob']);
  assert.equal(fetchCalls.length, 1);
});

// ── Access control in the UI (the backend decision is tested separately)

const aiButton = () => document.querySelector('.wm-ai-rename-button');
const DENIED = 'Gói tài khoản của bạn chưa được cấp quyền Đặt tên AI.';

test('while access is loading the AI button is disabled and nothing can be sent', async () => {
  let resolveAccess;
  globalThis.__aiAccessRpc = () => new Promise((resolve) => { resolveAccess = resolve; });
  await render(makeResults(1));
  assert.equal(aiButton().disabled, true);
  assert.equal(aiButton().getAttribute('aria-busy'), 'true');
  await act(async () => { aiButton().click(); });
  assert.equal(dialog(), null);

  await act(async () => { resolveAccess({ data: ALL_MODELS, error: null }); });
  await settle();
  assert.equal(aiButton().disabled, false);
  assert.deepEqual(globalThis.__aiRpcCalls.map((call) => call.name), ['ai_naming_models']);
});

test('below Pro: explanation instead of the AI dialog, no request, manual rename still works', async () => {
  globalThis.__aiAccessRpc = () => ({ data: [], error: null });
  await render(makeResults(2), { ...PRO_USER, profile: { ...PRO_USER.profile, plan: 'free' } });
  assert.match(aiButton().textContent, /Đặt tên bằng AI/, 'button stays visible');
  await click(aiButton());

  assert.equal(document.getElementById('wm-ai-access-message').textContent, DENIED);
  assert.equal(document.getElementById('wm-ai-product-name'), null, 'AI dialog not opened');
  assert.equal(dialog().querySelector('a'), null, 'no upgrade/payment link (project has no upgrade page)');
  await click(button('Đã hiểu', dialog()));
  assert.equal(dialog(), null);
  assert.equal(fetchCalls.length, 0);

  // Existing features are untouched.
  await type(document.querySelectorAll('.wm-result-name-input')[0], 'ten-tu-dat');
  assert.deepEqual(manualRenames.at(-1), [0, 'ten-tu-dat']);
  const bulkRename = document.querySelector('.wm-bulk-rename-button:not(.wm-ai-rename-button):not(.wm-haravan-link-button)');
  assert.match(bulkRename.textContent, /Thêm tên ảnh hàng loạt/);
  assert.equal(bulkRename.disabled, false);
});

test('signed out: login prompt using the existing login flow', async () => {
  await render(makeResults(1), { user: null, profile: null, isInitializing: false });
  assert.equal(globalThis.__aiRpcCalls.length, 0, 'no entitlement call without a session');
  await click(aiButton());
  assert.match(dialog().textContent, /Đăng nhập để dùng Đặt tên AI/);
  assert.match(dialog().textContent, /sẽ mất khi chuyển sang trang đăng nhập/);
  await click(button('Đăng nhập', dialog()));
  assert.deepEqual(loginRequests, ['/watermark']);
  assert.equal(fetchCalls.length, 0);
});

test('entitlement lookup error: retry, and the AI dialog opens once allowed', async () => {
  globalThis.__aiAccessRpc = () => ({ data: null, error: { message: 'boom' } });
  await render(makeResults(1));
  await click(aiButton());
  assert.match(dialog().textContent, /Không kiểm tra được quyền sử dụng/);
  globalThis.__aiAccessRpc = () => ({ data: ALL_MODELS, error: null });
  await click(button('Thử lại', dialog()));
  await settle();
  assert.ok(document.getElementById('wm-ai-product-name'), 'AI dialog replaced the explanation');
});

test('spoofed role/plan in the profile or localStorage do not unlock the feature', async () => {
  localStorage.setItem('plan', 'enterprise');
  localStorage.setItem('role', 'admin');
  localStorage.setItem('canUseAiNaming', 'true');
  globalThis.__aiAccessRpc = () => ({ data: [], error: null }); // what the server decides
  await render(makeResults(1), { ...PRO_USER, profile: { ...PRO_USER.profile, role: 'admin', plan: 'enterprise' } });
  await click(aiButton());
  assert.equal(document.getElementById('wm-ai-access-message').textContent, DENIED);
  assert.equal(fetchCalls.length, 0);
});

test('backend 403 while the dialog is open: generation locks, names are kept and can be applied', async () => {
  await render(makeResults(2));
  await openAiDialog();
  fetchQueue.push(ok([{ imageId: 'res-1', suggestedName: 'may-khoan-toan-canh', needsReview: false }], [{ imageId: 'res-2', code: 'missing' }]));
  await generate();
  await type(nameInput('res-2'), 'ten-dang-sua');
  await type(nameInput('res-2'), '');
  // Plan removed by an admin before the retry.
  globalThis.__aiAccessRpc = () => ({ data: [], error: null });
  fetchQueue.push(respond(403, { error: { code: 'AI_NAMING_ACCESS_DENIED', message: DENIED } }));
  await generate();

  assert.equal(document.getElementById('wm-ai-access-notice').querySelector('strong').textContent, DENIED);
  assert.equal(button('Thử lại', dialog())?.disabled ?? button('Tạo', dialog()).disabled, true);
  assert.equal(nameInput('res-1').value, 'may-khoan-toan-canh', 'earlier suggestion kept');
  await type(nameInput('res-2'), 'tu-dat-ten');
  await click(button('Áp dụng tên (2)', dialog()));
  assert.deepEqual(renameCalls, [{ 'res-1': 'may-khoan-toan-canh.jpg', 'res-2': 'tu-dat-ten.jpg' }]);
  assert.equal(fetchCalls.length, 2);
});

test('backend 401 while the dialog is open: login prompt in place, edits kept', async () => {
  await render(makeResults(1));
  await openAiDialog();
  await type(nameInput('res-1'), 'ten-giu-lai');
  await type(nameInput('res-1'), '');
  fetchQueue.push(respond(401, { code: 401, message: 'Invalid JWT' })); // gateway shape, no error.code
  await generate();
  const notice = document.getElementById('wm-ai-access-notice');
  assert.match(notice.textContent, /Đăng nhập để dùng Đặt tên AI/);
  await click(button('Đăng nhập', notice));
  assert.deepEqual(loginRequests, ['/watermark']);
  assert.ok(dialog(), 'dialog stays open');
});

test('a profile change (e.g. admin grants Pro) triggers a new server check', async () => {
  globalThis.__aiAccessRpc = () => ({ data: [], error: null });
  await render(makeResults(1), { ...PRO_USER, profile: { ...PRO_USER.profile, plan: 'free' } });
  globalThis.__aiAccessRpc = () => ({ data: ALL_MODELS, error: null });
  await act(async () => { setAuthFromTest(PRO_USER); });
  await settle();
  assert.equal(globalThis.__aiRpcCalls.length, 2);
  await openAiDialog();
  assert.ok(document.getElementById('wm-ai-product-name'));
});

test('usage IDs: one aiRunId per click, a new requestId per batch; apply reports kept vs edited AI names', async () => {
  await render(makeResults(25));
  await openAiDialog();
  const answer = (init) => {
    const ids = JSON.parse(init.body).images.map((image) => image.id);
    return ok(ids.map((imageId) => ({ imageId, suggestedName: `kim-${imageId}`, needsReview: false })))();
  };
  fetchQueue.push(answer, answer, answer);
  await generate();
  await settle(160);

  const bodies = fetchCalls.map((call) => call.body);
  assert.equal(bodies.length, 3);
  assert.ok(bodies.every((body) => UUID.test(body.requestId) && UUID.test(body.aiRunId)));
  assert.equal(new Set(bodies.map((body) => body.requestId)).size, 3, 'each batch is its own logical request');
  assert.equal(new Set(bodies.map((body) => body.aiRunId)).size, 1, 'one run for the click');
  assert.ok(bodies.every((body) => !('userId' in body) && !('plan' in body)), 'identity is never sent in the body');

  await type(nameInput('res-1'), 'ten-sua-tay');
  // Close and reopen: the draft comes back without any request.
  await click(button('Hủy', dialog()));
  await openAiDialog();
  assert.equal(fetchCalls.length, 3, 'reopening the draft is not a new AI call');
  assert.equal(nameInput('res-2').value, 'kim-res-2');

  await click(button('Áp dụng tên (25)', dialog()));
  assert.equal(fetchCalls.length, 3, 'applying names never calls the API');
  assert.deepEqual(applyStats, [{ groups: [{ aiRunId: bodies[0].aiRunId, applied: 25, aiUnchanged: 24, edited: 1 }] }]);

  // "Tạo lại tất cả" is a new user action: new run, new request IDs.
  await openAiDialog();
  fetchQueue.push(answer, answer, answer);
  await generate();
  await settle(160);
  const again = fetchCalls.slice(3).map((call) => call.body);
  assert.ok(again.length > 0);
  assert.ok(again.every((body) => body.aiRunId !== bodies[0].aiRunId && !bodies.some((old) => old.requestId === body.requestId)));
});

test('the server deduplicating a resend (replay) is shown like a normal answer; paused/quota stop the run', async () => {
  await render(makeResults(2));
  await openAiDialog();
  fetchQueue.push(respond(200, { items: [{ imageId: 'res-1', suggestedName: 'kim-a', needsReview: false }, { imageId: 'res-2', suggestedName: 'kim-b', needsReview: false }], failed: [], replayed: true }));
  await generate();
  assert.equal(nameInput('res-1').value, 'kim-a');
  await click(button('Hủy', dialog()));
  await act(async () => { root.unmount(); });
  root = null;
  fetchCalls = [];

  for (const [error, message] of [
    [{ code: 'AI_QUOTA_EXCEEDED', message: 'Bạn đã dùng hết hạn mức 300 ảnh đặt tên bằng AI trong ngày này.', retryAfterSeconds: 3600 }, /hết hạn mức 300 ảnh/],
    [{ code: 'AI_USAGE_PAUSED', message: 'x' }, /đang tạm dừng/],
    [{ code: 'usage_tracking_unavailable', message: 'x' }, /chưa ghi nhận được lượt sử dụng/],
  ]) {
    await render(makeResults(25));
    await openAiDialog();
    const failure = respond(error.code === 'AI_QUOTA_EXCEEDED' ? 429 : 503, { error });
    fetchQueue.push(failure, failure);
    await generate();
    await settle(120);
    assert.match(dialog().textContent, message);
    assert.equal(fetchCalls.length, 2, 'fatal errors stop the remaining batches');
    fetchCalls = [];
    await click(button('Hủy', dialog()));
    await act(async () => { root.unmount(); });
    root = null;
  }
});
