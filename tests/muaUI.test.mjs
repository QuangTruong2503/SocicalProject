import './fixtures/notificationsDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import MuaPage from '../src/pages/Mua/MuaPage.jsx';

let root, frame, storageCalls, now;
const find = selector => document.querySelector(selector);
const count = () => document.querySelectorAll('[data-mua-cursor]').length;
const button = name => [...document.querySelectorAll('button')].find(b => (b.ariaLabel || b.textContent) === name);
const pressed = name => button(name).getAttribute('aria-pressed') === 'true';
const click = async name => act(async () => button(name).click());
const key = async (key, element = window) => act(async () => {
  element.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }));
});
const step = async (frames, dt = 64) => act(async () => {
  for (let i = 0; i < frames; i++) frame(now += dt);
});

test.beforeEach(async t => {
  now = storageCalls = 0;
  for (const method of ['getItem', 'setItem']) t.mock.method(window.Storage.prototype, method, () => { storageCalls++; });
  window.requestAnimationFrame = cb => { frame = cb; return 1; };
  window.cancelAnimationFrame = () => { frame = null; };
  window.ResizeObserver = class { observe() {} disconnect() {} };
  window.HTMLCanvasElement.prototype.getContext = () => ({ setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(find('#root'));
  await act(async () => root.render(React.createElement(React.StrictMode, null,
    React.createElement(HelmetProvider, null, React.createElement(MemoryRouter, null, React.createElement(MuaPage))))));
});
test.afterEach(async () => {
  await act(async () => root.unmount());
  assert.equal(frame, null);
  assert.equal(storageCalls, 0);
});

test('fresh defaults and all four stages, with live DOM targets', async () => {
  assert.equal(count(), 5);
  assert(pressed('Dev Studio') && pressed('1x') && button('Tạm dừng'));
  assert(pressed('Nhãn') && pressed('Vệt') && pressed('Nhật ký') && !pressed('Auto-Showcase'));
  for (const [name, id, n, text] of [
    ['Dev Studio', 'dev-code-7', 20, 'PR Checks'],
    ['Design Canvas', 'design-shape-5', 24, 'Inspector'],
    ['Kanban & Ops', 'kanban-card-8', 17, 'OPS-109'],
    ['Báo giá & Bảng tính', 'office-cell-7-price', 27, 'VAT (10%)'],
  ]) {
    await click(name);
    assert(pressed(name));
    assert(find(`[data-mua-target="${id}"]`));
    assert.equal(document.querySelectorAll('[data-mua-target]').length, n);
    assert(find('[data-mua-stage]').textContent.includes(text));
    await step(25);
    assert(find('aside li strong'));
  }
});

test('presets, slider, toggles, speed, playback and input-safe shortcuts', async () => {
  for (const n of [1, 10, 20]) {
    await click(String(n));
    assert.equal(count(), n);
  }
  const range = find('input[type=range]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(range, '7');
    range.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  assert.equal(count(), 7);
  await key('3', range);
  assert(pressed('Dev Studio'));
  await click('Tạm dừng');
  assert.equal(frame, null);
  await click('Tiếp tục');
  assert(frame);
  for (const name of ['0.5x', '3x', 'Auto-Showcase']) {
    await click(name);
    assert(pressed(name));
  }
  for (const name of ['Nhãn', 'Vệt', 'Nhật ký']) {
    await click(name);
    assert(!pressed(name));
    if (name === 'Nhật ký') assert.equal(find('aside'), null);
    await click(name);
    assert(pressed(name));
  }
  await key(' ');
  assert(button('Tiếp tục'));
  await key('4');
  assert(pressed('Báo giá & Bảng tính'));
});

test('CSS Zen mode survives fullscreen rejection and supports mini controls', async () => {
  find('[data-mua-zen]').requestFullscreen = async () => { throw new Error('blocked'); };
  await key('f');
  assert(find('[data-mua-zen="true"]'));
  await click('Tăng con trỏ');
  assert.equal(count(), 6);
  await key('Escape');
  assert(find('[data-mua-zen="false"]'));
  await click('Toàn màn hình');
  await act(async () => document.dispatchEvent(new window.Event('fullscreenchange')));
  assert(find('[data-mua-zen="false"]'));
});

test('showcase rotates every 35 seconds of playing time, independently of speed', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(performance, 'now', () => now);
  const advance = ms => act(async () => {
    now += ms;
    t.mock.timers.tick(ms);
  });
  await click('3x');
  await click('Auto-Showcase');
  await advance(12000);
  await click('Tạm dừng');
  await advance(40000);
  assert(pressed('Dev Studio'));
  await click('Tiếp tục');
  await advance(22999);
  assert(pressed('Dev Studio'));
  await advance(1);
  assert(pressed('Design Canvas'));
  for (const name of ['Kanban & Ops', 'Báo giá & Bảng tính', 'Dev Studio']) {
    await advance(35000);
    assert(pressed(name));
  }
  await click('Auto-Showcase');
  await advance(35000);
  assert(pressed('Dev Studio'));
});

test('ping acts once, feed stays bounded, clear and reset clean the stage', async () => {
  await click('Báo giá & Bảng tính');
  const cell = find('[data-mua-target="office-check-0"]');
  const original = cell.innerHTML;
  await act(async () => cell.click());
  assert(find('[data-mua-ripple="ping"]'));
  assert.match(find('aside').textContent, /Người dùng Ping.*2 Agent/);
  await step(2, 10000);
  assert.equal(cell.innerHTML, original);
  await step(6);
  assert.notEqual(cell.innerHTML, original);
  await click('20');
  await click('3x');
  await step(42);
  assert.equal(document.querySelectorAll('aside li').length, 40);
  await click('Xóa log');
  assert.equal(find('aside li strong'), null);
  await click('Reset');
  assert.equal(find('[data-mua-target="office-check-0"]').innerHTML, original);
  assert.equal(find('[data-mua-ripple]'), null);
});
