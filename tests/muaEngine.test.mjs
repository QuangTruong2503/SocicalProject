import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAgentAction, clampCursorCount, computeOfficeTotals, createAgents, createInitialThemeState, cubicBezierPoint,
  dispatchPingAgents, easeInOutCubic, MUA_CURSOR_COLORS, MUA_THEMES, pickNextTarget,
} from '../src/utils/muaEngine.js';

test('cursor counts clamp, round and fall back to five', () => {
  assert.deepEqual([-3, 0, 1, 2.6, '8', 22, NaN, 'x', Infinity, undefined].map(clampCursorCount), [1, 1, 1, 3, 8, 20, 5, 5, 5, 5]);
});

test('resizing retains identity, positions and targets, theme changes update all roles', () => {
  const agents = createAgents();
  assert.equal(agents.length, 5);
  assert.equal(new Set(MUA_CURSOR_COLORS).size, 20);
  Object.assign(agents[0], { x: 123, y: 54, targetId: 'dev-code-2' });
  const more = createAgents(12, 'dev', agents);
  assert.equal(more.length, 12);
  assert.deepEqual(more.slice(0, 5), agents);
  assert.deepEqual(createAgents(3, 'dev', more), agents.slice(0, 3));
  for (const theme of MUA_THEMES) {
    const changed = createAgents(20, theme.id, more);
    assert.deepEqual(changed.map(a => a.role), theme.cursorRoles);
    assert.deepEqual(changed.map(a => a.color), MUA_CURSOR_COLORS);
    assert.equal(changed[0].x, 123);
    assert.equal(changed[0].id, agents[0].id);
    if (theme.id !== 'dev') assert.equal(changed[0].targetId, null);
  }
});

test('easing and cubic Bézier interpolate and clamp both ends', () => {
  const a = { x: 1, y: 1 };
  const b = { x: 9, y: 9 };
  const times = [-1, 0, 0.5, 1, 4];
  assert.deepEqual(times.map(easeInOutCubic), [0, 0, 0.5, 1, 1]);
  assert.deepEqual(times.map(t => cubicBezierPoint(a, { x: 1, y: 9 }, { x: 9, y: 1 }, b, t)),
    [a, a, { x: 5, y: 5 }, b, b]);
});

test('target selection avoids repeating and prefers the least busy available targets', () => {
  const agent = { targetId: 'a' };
  assert.equal(pickNextTarget(agent, []), null);
  assert.equal(pickNextTarget(agent, ['a']), 'a');
  assert.equal(pickNextTarget(agent, ['a', 'b', 'c'], { b: 2, c: 1 }, () => 0), 'c');
  assert.equal(pickNextTarget(agent, ['a', 'b', 'c'], {}, () => 0), 'b');
});

test('ping selects up to two nearest agents without moving the originals', () => {
  const agents = [{ id: 1, x: 8, y: 7 }, { id: 2, x: 2, y: 0 }, { id: 3, x: 1, y: 1 }];
  const point = { x: 1, y: 1 };
  const snapshot = structuredClone(agents);
  const ping = dispatchPingAgents(agents, point, 'button');
  assert.deepEqual(ping.dispatchedIds, [3, 2]);
  assert.deepEqual(ping.nextTargetById[3], { ...point, targetId: 'button', isPinged: true });
  assert.deepEqual(dispatchPingAgents(agents.slice(0, 1), point, 'button').dispatchedIds, [1]);
  assert.deepEqual(agents, snapshot);
});

const targets = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}-${i}`);
const cases = {
  dev: [...targets('file', 5), ...targets('code', 8), ...targets('pr', 3), 'btn-run', 'btn-format', 'btn-deploy', 'term-clear'],
  design: [...targets('shape', 6), ...targets('layer', 6), ...targets('tool', 4), ...targets('swatch', 6), 'btn-align', 'btn-export'],
  kanban: [...targets('card', 9), ...targets('kpi', 3), 'col-todo', 'col-doing', 'col-done', 'btn-triage', 'btn-sync'],
  office: [...targets('cell', 8).flatMap(t => [t + '-qty', t + '-price']), ...targets('check', 8), 'btn-recalc', 'btn-approve-all', 'btn-export'],
};
for (const [theme, ids] of Object.entries(cases)) {
  test(`${theme} handles every stage action immutably`, () => {
    let state = createInitialThemeState(theme);
    for (const id of ids) {
      const original = structuredClone(state);
      const { nextState, statusText, logText } = applyAgentAction(theme, state, { id: 1 }, `${theme}-${id}`, () => 0.66);
      assert.notEqual(nextState, state);
      assert.deepEqual(original, state);
      assert(statusText.trim() && logText.trim());
      state = nextState;
    }
  });
}

test('office rounds VAT and recalculates after changing a positive quantity and price', () => {
  assert.deepEqual(computeOfficeTotals([{ qty: 3, unitPrice: 15, approved: true }]),
    { subtotal: 45, vat: 5, grandTotal: 50, approvedCount: 1 });
  let s = createInitialThemeState('office');
  const before = computeOfficeTotals(s.rows);
  for (const key of ['qty', 'price']) {
    s = applyAgentAction('office', s, { id: 1 }, 'office-cell-0-' + key, () => 0).nextState;
  }
  const { subtotal, vat, grandTotal } = computeOfficeTotals(s.rows);
  assert.equal(subtotal, before.subtotal + 18530000);
  assert.equal(vat, Math.round(subtotal / 10));
  assert.equal(grandTotal, subtotal + vat);
});
