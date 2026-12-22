export const MUA_MIN_CURSORS = 1;
export const MUA_MAX_CURSORS = 20;
export const MUA_DEFAULT_CURSORS = 5;
export const MUA_CURSOR_PRESETS = [1, 3, 5, 10, 20];
export const MUA_SPEED_OPTIONS = [0.5, 1, 2, 3];
export const MUA_DEFAULT_SPEED = 1;
export const MUA_AUTO_SHOWCASE_MS = 35000;
export const MUA_MAX_FEED_ITEMS = 40;
export const MUA_CURSOR_COLORS = [
  '#6952e2', '#087db5', '#c14919', '#078467', '#cd3371',
  '#a149c5', '#3264d9', '#987012', '#328132', '#c43939',
  '#525ec7', '#117984', '#ab5276', '#78732a', '#af3da3',
  '#317299', '#73539d', '#ad572a', '#3a7662', '#616a86',
];

export const MUA_THEMES = [
  {
    id: 'dev', name: 'Dev Studio', shortName: 'Dev', accent: '#6952e2', badge: 'AI Coder',
    subtitle: 'Viết mã, kiểm thử và triển khai phiên bản mới',
    cursorRoles: ['Architect', 'Coder', 'Reviewer', 'QA Bot', 'DevOps', 'Giao diện', 'Dữ liệu', 'Bảo mật', 'Hạ tầng', 'Tích hợp',
      'API', 'Kiểm thử', 'Tài liệu', 'Hiệu năng', 'Di động', 'Build Bot', 'Sửa lỗi', 'Debug', 'Hỗ trợ', 'Giám sát'],
  },
  {
    id: 'design', name: 'Design Canvas', shortName: 'Design', accent: '#cd3371', badge: 'Figma-style',
    subtitle: 'Sắp xếp bố cục, phối màu và ghim góp ý',
    cursorRoles: ['Designer', 'UX Writer', 'Art Lead', 'UI Kit', 'Illustrator', 'Màu sắc', 'Bố cục', 'Nội dung', 'Biểu tượng', 'Đồ họa',
      'Sáng tạo', 'Bản mẫu', 'Phông chữ', 'Hình ảnh', 'Khoảng cách', 'Thương hiệu', 'Nghiên cứu', 'Trải nghiệm', 'Chuyển động', 'Xuất ảnh'],
  },
  {
    id: 'kanban', name: 'Kanban & Ops', shortName: 'Ops', accent: '#078467', badge: 'Ops Flow',
    subtitle: 'Phân loại công việc và theo dõi tiến độ',
    cursorRoles: ['Quản lý', 'Điều phối', 'Vận hành', 'Phân tích', 'Giám sát', 'Kỹ thuật', 'Kiểm định', 'Kế hoạch', 'Hỗ trợ', 'Phản hồi',
      'Trực ca', 'Hạ tầng', 'Triển khai', 'Kiểm tra', 'Bảo trì', 'Chất lượng', 'Đồng bộ', 'Dữ liệu', 'Báo cáo', 'Dự án'],
  },
  {
    id: 'office', name: 'Báo giá & Bảng tính', shortName: 'Báo giá', accent: '#087db5', badge: 'Spreadsheet',
    subtitle: 'Cập nhật đơn giá, tính thuế và duyệt báo giá',
    cursorRoles: ['Kế toán', 'Mua hàng', 'Thủ kho', 'Kiểm toán', 'Báo giá', 'Thống kê', 'Giao hàng', 'Định giá', 'Kinh doanh', 'Đối soát',
      'Tư vấn', 'Tài chính', 'Sản phẩm', 'Nhập liệu', 'Thủ quỹ', 'Hợp đồng', 'Thuế', 'Chứng từ', 'Phê duyệt', 'Tổng hợp'],
  },
];

const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
const choose = (items, rng) => items[Math.floor(rng() * items.length)];

export function clampCursorCount(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return MUA_DEFAULT_CURSORS;
  const n = Number(value);
  return Number.isFinite(n) ? clamp(Math.round(n), MUA_MIN_CURSORS, MUA_MAX_CURSORS) : MUA_DEFAULT_CURSORS;
}

export function createAgents(count, themeId = 'dev', existingAgents = []) {
  const theme = MUA_THEMES.find(item => item.id === themeId);
  return Array.from({ length: clampCursorCount(count) }, (_, i) => {
    const old = existingAgents[i];
    if (old?.themeId === themeId) return old;
    return {
      ...old, id: old?.id ?? i + 1, color: old?.color ?? MUA_CURSOR_COLORS[i],
      themeId, role: theme.cursorRoles[i], targetId: null, isPinged: false,
    };
  });
}

export function easeInOutCubic(t) {
  const u = clamp(t);
  return u < 0.5 ? 4 * u ** 3 : 1 - 4 * (1 - u) ** 3;
}

export function cubicBezierPoint(p0, p1, p2, p3, t) {
  const u = clamp(t);
  const v = 1 - u;
  const coord = k => v ** 3 * p0[k] + 3 * v * v * u * p1[k] + 3 * v * u * u * p2[k] + u ** 3 * p3[k];
  return { x: coord('x'), y: coord('y') };
}

export function pickNextTarget(agent, targetIds, reservedCounts = {}, rng = Math.random) {
  if (targetIds.length < 2) return targetIds[0] ?? null;
  const candidates = targetIds.filter(id => id !== agent.targetId);
  const min = Math.min(...candidates.map(id => reservedCounts[id] ?? 0));
  return choose(candidates.filter(id => (reservedCounts[id] ?? 0) === min), rng);
}

export function dispatchPingAgents(agents, pingPos, targetId, maxCount = 2) {
  const distance = a => Math.hypot(a.x - pingPos.x, a.y - pingPos.y);
  const dispatchedIds = [...agents].sort((a, b) => distance(a) - distance(b))
    .slice(0, Math.max(0, maxCount)).map(a => a.id);
  const nextTargetById = Object.fromEntries(dispatchedIds.map(id => [id, { ...pingPos, targetId, isPinged: true }]));
  return { dispatchedIds, nextTargetById };
}

export const DESIGN_TOOLS = ['Select', 'Frame', 'Text', 'Comment'];
export const SWATCHES = ['#6356db', '#087db5', '#e76c39', '#159a7b', '#d03b7c', '#263759'];
export const COLUMNS = { todo: 'Cần làm', doing: 'Đang xử lý', done: 'Hoàn thành' };
const files = ['swarmEngine.ts', 'AgentCursor.tsx', 'useTelemetry.ts', 'deploy.yml', 'swarm.spec.ts'];
const shapeLayout = [
  [8, 10, 7, 0], [18, 10, 34, 5], [8, 33, 46, 5],
  [8, 54, 42, 1], [8, 73, 35, 0], [60, 28, 32, 0],
];
const code = [
  ['export function runSwarm() {', '  const pool = createAgents(5)', '  const queue = getTasks()', '  for (const agent of pool) {',
    '    agent.pick(queue)', '    agent.start()', '  }', '}'],
  ['export function AgentCursor() {', '  const agent = useAgent()', '  const color = agent.color', '  return (',
    '    <Cursor color={color}>', '      {agent.role}', '    </Cursor>', '  ) }'],
  ['export function useTelemetry() {', '  const log = useLog()', '  const stats = useStats()', '  useEffect(() => {',
    '    log.send(stats)', '  }, [stats, log])', '  return stats', '}'],
  ['name: deploy', 'on: push', 'jobs:', '  build:', '    runs-on: ubuntu-latest', '    steps:', '      - run: npm ci', '      - run: npm run build'],
  ["describe('swarm', () => {", "  it('starts', () => {", '    const pool = createAgents(5)', '    pool.start()', '    const n = pool.size',
    '    expect(n).toBe(5)', '  })', '})'],
];
const edits = [
  ['export async function runSwarm() {', '  const pool = createAgents(12)', '  const queue = getTasks().sort()', '  for (const agent of pool.slice()) {',
    '    agent.pick(queue, 1)', '    agent.start({ live: true })', '  } // agents ready', '} // runSwarm'],
  ['export function AgentCursor({ id }) {', '  const agent = useActiveAgent()', '  const color = agent.accent', '  return ( // live cursor',
    '    <Cursor color={color} live>', '      {agent.name}', '    </Cursor> /* pointer */', '  ) } // AgentCursor'],
  ['export function useTelemetry(id) {', '  const log = useEventLog()', '  const stats = useLiveStats()', '  useLayoutEffect(() => {',
    '    log.trace(stats)', '  }, [log, stats])', '  return { ...stats }', '} // telemetry'],
  ['name: release', 'on: [push, pull_request]', 'jobs: # CI', '  verify:', '    runs-on: ubuntu-24.04', '    steps: # validate', '      - run: npm ci --offline', '      - run: npm test'],
  ["describe('agents', () => {", "  it('loads agents', () => {", '    const pool = createAgents(10)', '    pool.start({ test: true })',
    '    const n = pool.active.length', '    expect(n).toBeGreaterThan(0)', '  }) // test', '}) // suite'],
];
const products = [
  ['LT01', 'Laptop 14″', 'Máy', 2, 18500000], ['MH02', 'Màn hình 27″', 'Cái', 4, 4200000],
  ['BP03', 'Bàn phím cơ', 'Cái', 6, 1250000], ['CH04', 'Chuột không dây', 'Cái', 8, 450000],
  ['OC05', 'Ổ SSD 1 TB', 'Ổ', 4, 1750000], ['TN06', 'Tai nghe USB', 'Bộ', 6, 870000],
  ['WC07', 'Webcam HD', 'Cái', 3, 990000], ['HB08', 'Hub USB-C', 'Bộ', 5, 650000],
];

function getKpi(cards) {
  const count = col => cards.filter(c => c.column === col).length;
  return { done: count('done'), doing: count('doing'), sla: 99 + count('done') / 10 };
}

export function computeOfficeTotals(rows) {
  const subtotal = rows.reduce((sum, row) => sum + row.qty * row.unitPrice, 0);
  const vat = Math.round(subtotal * 0.1);
  return { subtotal, vat, grandTotal: subtotal + vat, approvedCount: rows.filter(row => row.approved).length };
}

export function createInitialThemeState(themeId) {
  if (themeId === 'dev') return {
    activeFileIndex: 0, files: [...files], codeLines: [...code[0]], diffLines: { 1: '+', 4: '~' }, activeLineByAgent: {},
    prChecks: ['TypeScript', 'ESLint', 'Unit tests'].map((name, i) => ({ name, passed: i < 2 })),
    terminalLogs: ['$ npm run build', '✓ Build thành công · 862 ms', '$ npm test'], testRuns: 0, deployCount: 0,
  };
  if (themeId === 'design') return {
    activeToolIndex: 0, selectedSwatchIndex: 0, activeShapeByAgent: {}, exportCount: 0,
    layers: ['Biểu tượng', 'Thương hiệu', 'Tiêu đề', 'Mô tả', 'Nút chính', 'Đồ họa'],
    shapes: shapeLayout.map(([x, y, width, color]) => ({ x, y, width, color: SWATCHES[color] })),
    comments: [{ text: 'Tăng độ tương phản', x: 58, y: 15 }],
  };
  if (themeId === 'kanban') {
    const cards = ['Tối ưu truy vấn', 'Kiểm tra bộ nhớ', 'Cập nhật SDK', 'Sửa lỗi đăng nhập', 'Đo tốc độ API',
      'Tách gói giao diện', 'Sao lưu dữ liệu', 'Kiểm thử tải', 'Cấu hình CI'].map((title, i) => ({
      id: `OPS-${101 + i}`, title, priority: ['Cao', 'Vừa', 'Thấp'][i % 3],
      column: Object.keys(COLUMNS)[Math.floor(i / 3)], approved: i >= 6,
    }));
    return { cards, kpi: getKpi(cards), chartBars: [34, 60, 48, 80, 55, 95, 76, 90], syncCount: 0, activeCardByAgent: {} };
  }
  return {
    rows: products.map(([code, name, unit, qty, unitPrice], i) => ({ id: i, code, name, unit, qty, unitPrice, approved: i < 2 })),
    activeCell: 'D4', activeCellByAgent: {}, recalcCount: 0, exportCount: 0,
  };
}

function result(nextState, statusText, logText = statusText, success = false) {
  return { nextState, statusText, logText, effect: { type: success ? 'success' : 'pulse' } };
}

function devAction(s, id, kind, index, target) {
  const log = line => [...s.terminalLogs.slice(-4), line];
  if (kind === 'file') {
    return result({ ...s, activeFileIndex: index, codeLines: [...code[index]], diffLines: {}, activeLineByAgent: {} },
      'Mở tệp', `Mở ${files[index]}`);
  }
  if (kind === 'code') {
    const lines = [...s.codeLines];
    const original = code[s.activeFileIndex][index];
    lines[index] = lines[index] === original ? edits[s.activeFileIndex][index] : original;
    return result({ ...s, codeLines: lines, diffLines: { ...s.diffLines, [index]: s.diffLines[index] === '+' ? '~' : '+' },
      activeLineByAgent: { ...s.activeLineByAgent, [id]: index } }, 'Sửa mã', `Sửa dòng ${index + 1} · ${files[s.activeFileIndex]}`);
  }
  if (kind === 'pr') {
    const check = s.prChecks[index];
    const status = check.passed ? 'Kiểm tra' : 'Đạt';
    return result({ ...s, prChecks: s.prChecks.with(index, { ...check, passed: !check.passed }) },
      status, `${status} · ${check.name}`, !check.passed);
  }
  if (target === 'dev-term-clear') return result({ ...s, terminalLogs: [] }, 'Xóa log', 'Dọn nhật ký terminal');
  if (target === 'dev-btn-run') {
    const line = `✓ Test #${s.testRuns + 1} · 24/24 đạt`;
    return result({ ...s, testRuns: s.testRuns + 1, terminalLogs: log(line),
      prChecks: s.prChecks.map(check => ({ ...check, passed: true })) }, 'Test đạt', line, true);
  }
  if (target === 'dev-btn-format') {
    const line = `Format · ${files[s.activeFileIndex]}`;
    return result({ ...s, diffLines: {}, activeLineByAgent: {}, codeLines: [...code[s.activeFileIndex]],
      terminalLogs: log(line) }, 'Format', line);
  }
  const line = `✓ Build & deploy · v1.0.${s.deployCount + 1}`;
  return result({ ...s, deployCount: s.deployCount + 1, terminalLogs: log(line) }, 'Deploy', line, true);
}

function designAction(s, id, kind, index, target, rng) {
  if (target === 'design-btn-export') return result({ ...s, exportCount: s.exportCount + 1 }, 'Xuất PNG', 'Xuất bản mẫu PNG', true);
  if (target === 'design-btn-align') {
    const shapes = s.shapes.map((shape, i) => ({ ...shape, x: shapeLayout[i][0], y: shapeLayout[i][1] }));
    return result({ ...s, shapes }, 'Căn lề', 'Căn các lớp theo lưới');
  }
  if (kind === 'tool') {
    const next = { ...s, activeToolIndex: index };
    if (index === 3) {
      const text = choose(['Tăng khoảng cách', 'Chốt màu này', 'Căn trái nhé', 'Thử chữ đậm hơn'].filter(t => t !== s.comments[0].text), rng);
      next.comments = [{ text, x: 15 + rng() * 46, y: 12 + rng() * 66 }];
      return result(next, 'Ghim góp ý', text);
    }
    return result(next, DESIGN_TOOLS[index], `Chọn công cụ ${DESIGN_TOOLS[index]}`);
  }
  const selected = kind === 'swatch' ? s.activeShapeByAgent[id] ?? id % s.shapes.length : index;
  const next = { ...s, activeShapeByAgent: { ...s.activeShapeByAgent, [id]: selected } };
  const shape = s.shapes[selected];
  const name = s.layers[selected];
  if (kind === 'swatch') {
    next.selectedSwatchIndex = index;
    next.shapes = s.shapes.with(selected, { ...shape, color: SWATCHES[index] });
    return result(next, 'Đổi màu', `${name} → ${SWATCHES[index]}`);
  }
  if (kind === 'layer') return result(next, 'Chọn lớp', `Chọn lớp · ${name}`);
  const [x, y, width] = shapeLayout[selected];
  const jitter = () => rng() * 6 - 3;
  next.shapes = s.shapes.with(selected, { ...shape, x: x + jitter(), y: y + jitter(), width: width + jitter() });
  return result(next, 'Kéo khối', `Dịch chuyển · ${name}`);
}

function kanbanAction(s, id, kind, index, target, rng) {
  const next = { ...s, chartBars: [...s.chartBars.slice(1), Math.round(28 + rng() * 72)] };
  if (target === 'kanban-btn-sync' || kind === 'kpi') {
    next.syncCount++;
    return result(next, 'Đồng bộ', `Cập nhật chỉ số · Lần ${next.syncCount}`, true);
  }
  const column = target.split('-')[2];
  const candidates = s.cards.filter(c => c.column !== column);
  const card = kind === 'card' ? s.cards[index] : choose(candidates, rng);
  const at = s.cards.indexOf(card);
  const to = kind === 'col' ? column : { todo: 'doing', doing: 'done', done: 'todo' }[card.column];
  const updated = { ...card };
  let status;
  if (target === 'kanban-btn-triage') {
    updated.priority = { Cao: 'Vừa', Vừa: 'Thấp', Thấp: 'Cao' }[card.priority];
    status = `Ưu tiên ${updated.priority}`;
  } else if ((kind === 'card' && rng() < 0.28) || s.cards.filter(c => c.column === to).length >= 5) {
    updated.approved = !card.approved;
    status = updated.approved ? 'Đã duyệt' : 'Duyệt lại';
  } else {
    updated.column = to;
    updated.approved = to === 'done';
    status = COLUMNS[to];
  }
  next.cards = s.cards.with(at, updated);
  next.kpi = getKpi(next.cards);
  next.activeCardByAgent = { ...s.activeCardByAgent, [id]: at };
  return result(next, status, `${card.id} → ${status}`, updated.approved);
}

function officeAction(s, id, kind, index, target, rng) {
  if (target === 'office-btn-recalc') return result({ ...s, recalcCount: s.recalcCount + 1 }, 'Tính lại', 'Tính lại tổng và VAT 10%');
  if (target === 'office-btn-export') return result({ ...s, exportCount: s.exportCount + 1 }, 'Xuất PDF', 'Xuất báo giá PDF mô phỏng', true);
  if (target === 'office-btn-approve-all') {
    return result({ ...s, rows: s.rows.map(row => ({ ...row, approved: true })) }, 'Đã duyệt', 'Duyệt toàn bộ báo giá', true);
  }
  const row = { ...s.rows[index] };
  const next = { ...s, rows: s.rows.with(index, row) };
  if (kind === 'check') {
    row.approved = !row.approved;
    const status = row.approved ? 'Đã duyệt' : 'Bỏ duyệt';
    return result(next, status, `${status} · ${row.name}`, row.approved);
  }
  const qty = target.endsWith('qty');
  const field = qty ? 'qty' : 'unitPrice';
  const step = qty ? 1 : 10000;
  const max = qty ? 99 : 50000000;
  row[field] += (row[field] <= step || (row[field] < max && rng() < 0.55)) ? step : -step;
  row.approved = false;
  next.activeCell = `${qty ? 'D' : 'E'}${index + 1}`;
  next.activeCellByAgent = { ...s.activeCellByAgent, [id]: next.activeCell };
  next.recalcCount++;
  return result(next, qty ? 'Sửa SL' : 'Sửa giá', `${row.code} · ${next.activeCell} → ${row[field].toLocaleString('vi-VN')}`);
}

const actions = { dev: devAction, design: designAction, kanban: kanbanAction, office: officeAction };

export function applyAgentAction(themeId, state, agent, targetId, rng = Math.random) {
  const [, kind, index] = targetId.split('-');
  return actions[themeId](state, agent.id, kind, Number(index), targetId, rng);
}
