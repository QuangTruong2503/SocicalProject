import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import {
  FiActivity, FiCode, FiColumns, FiEye, FiGrid, FiMaximize, FiMinimize, FiMousePointer,
  FiPause, FiPenTool, FiPlay, FiRefreshCw, FiRotateCcw, FiTrash2, FiWind, FiX,
} from 'react-icons/fi';
import {
  applyAgentAction, createAgents, createInitialThemeState, MUA_AUTO_SHOWCASE_MS, MUA_CURSOR_PRESETS,
  MUA_DEFAULT_CURSORS, MUA_DEFAULT_SPEED, MUA_MAX_CURSORS, MUA_MAX_FEED_ITEMS, MUA_MIN_CURSORS,
  MUA_SPEED_OPTIONS, MUA_THEMES,
} from '../../utils/muaEngine.js';
import AgentStageOverlay from './AgentStageOverlay.jsx';
import DevStudioStage from './themes/DevStudioStage.jsx';
import DesignCanvasStage from './themes/DesignCanvasStage.jsx';
import KanbanOpsStage from './themes/KanbanOpsStage.jsx';
import OfficeQuotationStage from './themes/OfficeQuotationStage.jsx';
import styles from './Mua.module.css';

const stages = { dev: DevStudioStage, design: DesignCanvasStage, kanban: KanbanOpsStage, office: OfficeQuotationStage };
const icons = { dev: FiCode, design: FiPenTool, kanban: FiColumns, office: FiGrid };
const time = new Intl.DateTimeFormat('vi-VN', { timeStyle: 'medium' });

function Showcase({ playing, onNext }) {
  const remaining = useRef(MUA_AUTO_SHOWCASE_MS);
  useEffect(() => {
    if (!playing) return;
    const start = performance.now();
    const timer = setTimeout(onNext, remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current -= performance.now() - start;
    };
  }, [playing, onNext]);
  return <span className={styles.progress} style={{ animationDuration: `${MUA_AUTO_SHOWCASE_MS}ms`, animationPlayState: playing ? 'running' : 'paused' }} />;
}

function Feed({ entries, clear, hide }) {
  return (
    <aside className={styles.feed} aria-label="Nhật ký hoạt động">
      <div className={styles.feedHead}>
        <FiActivity /><strong>Nhật ký hoạt động</strong>
        <button onClick={clear} title="Xóa log" aria-label="Xóa log"><FiTrash2 /></button>
        <button onClick={hide} title="Ẩn nhật ký" aria-label="Ẩn nhật ký"><FiX /></button>
      </div>
      <ol>
        {!entries.length && <li>Đang chờ thao tác…</li>}
        {entries.map(item => (
          <li key={item.id}>
            <div><i style={{ background: item.color }} /><strong>{item.role}</strong><time>{item.time}</time></div>
            {item.logText}
          </li>
        ))}
      </ol>
    </aside>
  );
}

export default function MuaPage() {
  const [agents, setAgents] = useState(() => createAgents(MUA_DEFAULT_CURSORS, 'dev'));
  const count = agents.length;
  const themeId = agents[0].themeId;
  const Stage = stages[themeId];
  const [speed, setSpeed] = useState(MUA_DEFAULT_SPEED);
  const [playing, setPlaying] = useState(true);
  const [labels, setLabels] = useState(true);
  const [trails, setTrails] = useState(true);
  const [feedVisible, setFeedVisible] = useState(true);
  const [auto, setAuto] = useState(false);
  const [zen, setZen] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [feed, setFeed] = useState([]);
  const [statuses, setStatuses] = useState({});
  const [state, setState] = useState(() => createInitialThemeState('dev'));
  // Multiple arrivals in a single frame must build on the previous action.
  const latest = useRef({ themeId, state });
  const sequence = useRef(0);
  const screen = useRef(null);

  const changeTheme = useCallback((id, reset = false) => {
    const initial = createInitialThemeState(id);
    latest.current = { themeId: id, state: initial };
    setState(initial);
    setStatuses({});
    setAgents(old => createAgents(old.length, id, reset ? [] : old));
    if (reset) {
      setGeneration(n => n + 1);
      setFeed([]);
    }
  }, []);
  const nextTheme = useCallback(() => {
    const i = MUA_THEMES.findIndex(t => t.id === themeId);
    changeTheme(MUA_THEMES[(i + 1) % MUA_THEMES.length].id);
  }, [changeTheme, themeId]);
  const resize = n => setAgents(old => createAgents(n, themeId, old));
  const togglePlay = () => setPlaying(p => !p);
  const log = useCallback((role, color, logText) => {
    const item = { id: ++sequence.current, time: time.format(new Date()), role, color, logText };
    setFeed(old => [item, ...old.slice(0, MUA_MAX_FEED_ITEMS - 1)]);
    return item.id;
  }, []);
  const onAction = useCallback((agent, target) => {
    if (agent.themeId !== latest.current.themeId) return;
    const { nextState, statusText, logText } = applyAgentAction(agent.themeId, latest.current.state, agent, target);
    latest.current.state = nextState;
    setState(nextState);
    const key = log(agent.role, agent.color, logText);
    setStatuses(old => ({ ...old, [agent.id]: { key, statusText } }));
  }, [log]);
  const onPing = useCallback((n, target) => {
    log('Người dùng Ping', 'var(--color-primary-text)', `Điều động ${n} Agent tới ${target}`);
  }, [log]);

  const toggleZen = useCallback(async () => {
    setZen(!zen);
    try {
      if (!zen) await screen.current.requestFullscreen?.();
      else if (document.fullscreenElement === screen.current) await document.exitFullscreen?.();
    } catch {
      // Fixed positioning also works in embeds without fullscreen permission.
    }
  }, [zen]);
  useEffect(() => {
    function sync() {
      setZen(document.fullscreenElement === screen.current);
    }
    function keys(event) {
      const el = event.target;
      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || el.isContentEditable || el.matches?.('input, textarea, select')) return;
      if (event.key === ' ') { event.preventDefault(); togglePlay(); }
      if (event.key.toLowerCase() === 'f' || (event.key === 'Escape' && zen)) toggleZen();
      if (/^[1-4]$/.test(event.key)) changeTheme(MUA_THEMES[Number(event.key) - 1].id);
    }
    document.addEventListener('fullscreenchange', sync);
    window.addEventListener('keydown', keys);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      window.removeEventListener('keydown', keys);
    };
  }, [zen, toggleZen, changeTheme]);

  const agentsById = useMemo(() => Object.fromEntries(agents.map(a => [a.id, a])), [agents]);
  function themes(compact) {
    return MUA_THEMES.map((theme, index) => {
      const Icon = icons[theme.id];
      return (
        <button key={theme.id} aria-pressed={themeId === theme.id} aria-label={theme.name}
          title={`${theme.subtitle} (${index + 1})`} onClick={() => changeTheme(theme.id)}>
          <Icon />{!compact && theme.name}
        </button>
      );
    });
  }
  const play = (
    <button className={styles.play} onClick={togglePlay} title="Phím cách" aria-label={playing ? 'Tạm dừng' : 'Tiếp tục'}>
      {playing ? <FiPause /> : <FiPlay />}{!zen && (playing ? 'Tạm dừng' : 'Tiếp tục')}
    </button>
  );

  return (
    <div className={styles.page}>
      <Helmet>
        <title>Múa - ZepLao Tools Suite</title>
        <meta name="description" content="Điều khiển 1–20 con trỏ AI Agent làm việc cùng nhau trên bốn sân khấu mô phỏng của ZepLao." />
      </Helmet>
      <Link className={styles.back} to="/tools">← Tất cả Tools</Link>
      <div className={styles.heading}>
        <h1>Múa</h1>
        <span data-playing={playing}><i />{playing ? 'Đang chạy' : 'Đã dừng'}</span>
        <p><FiMousePointer /> Bấm vào sân khấu để gọi Agent tới điểm bạn chọn.</p>
      </div>

      <div className={styles.tabs} role="group" aria-label="Theme thao tác">
        {themes(false)}
        <button className={styles.auto} aria-label="Auto-Showcase" aria-pressed={auto} onClick={() => setAuto(!auto)}>
          <FiRefreshCw /> Auto-Showcase {auto && <>35s<Showcase key={themeId + generation} playing={playing} onNext={nextTheme} /></>}
        </button>
      </div>
      <div className={styles.controls}>
        <div className={styles.group}>
          <strong><FiMousePointer />{count}</strong>
          <input aria-label="Số lượng con trỏ" type="range" min={MUA_MIN_CURSORS} max={MUA_MAX_CURSORS}
            value={count} onChange={e => resize(e.target.value)} />
          {MUA_CURSOR_PRESETS.map(n => <button key={n} aria-pressed={count === n} onClick={() => resize(n)}>{n}</button>)}
        </div>
        <div className={styles.group}>
          {play}
          {MUA_SPEED_OPTIONS.map(n => <button key={n} aria-pressed={speed === n} onClick={() => setSpeed(n)}>{n}x</button>)}
          <button onClick={() => changeTheme(themeId, true)} title="Reset" aria-label="Reset"><FiRotateCcw /></button>
        </div>
        <div className={styles.group}>
          <button aria-pressed={labels} onClick={() => setLabels(!labels)}><FiEye />Nhãn</button>
          <button aria-pressed={trails} onClick={() => setTrails(!trails)}><FiWind />Vệt</button>
          <button aria-pressed={feedVisible} onClick={() => setFeedVisible(!feedVisible)}><FiActivity />Nhật ký</button>
          <button onClick={toggleZen} title="Toàn màn hình (F)" aria-label="Toàn màn hình"><FiMaximize /></button>
        </div>
      </div>

      <div className={styles.workspace}>
        <div className={zen ? styles.zen : styles.screen} ref={screen} data-mua-zen={zen}>
          <AgentStageOverlay key={generation} agents={agents} playing={playing} speed={speed}
            showTrails={trails} showLabels={labels} statuses={statuses} onAction={onAction} onPing={onPing}>
            <Stage state={state} agentsById={agentsById} />
          </AgentStageOverlay>
          {zen && (
            <div className={styles.mini}>
              {themes(true)}
              <button aria-label="Giảm con trỏ" onClick={() => resize(count - 1)}>−</button>
              {count}
              <button aria-label="Tăng con trỏ" onClick={() => resize(count + 1)}>+</button>
              {play}
              <button onClick={toggleZen}><FiMinimize />Thoát (Esc)</button>
            </div>
          )}
        </div>
        {feedVisible && !zen && <Feed entries={feed} clear={() => setFeed([])} hide={() => setFeedVisible(false)} />}
      </div>
    </div>
  );
}
