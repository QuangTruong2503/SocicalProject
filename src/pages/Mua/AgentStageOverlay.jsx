import { useLayoutEffect, useRef } from 'react';
import { cubicBezierPoint, dispatchPingAgents, easeInOutCubic, pickNextTarget } from '../../utils/muaEngine.js';
import styles from './Mua.module.css';

function position(node, bounds, offset = 0) {
  const rect = node.getBoundingClientRect();
  return {
    x: rect.left - bounds.left + rect.width * (0.5 + offset),
    y: rect.top - bounds.top + rect.height / 2,
  };
}

function startMove(a, point, targetId, ping = false) {
  const dx = point.x - a.x;
  const dy = point.y - a.y;
  const bend = (Math.random() - 0.5) * 0.4;
  a.targetId = targetId;
  a.move = {
    from: { x: a.x, y: a.y }, to: point, ping, elapsed: 0,
    c1: { x: a.x + dx * 0.32 - dy * bend, y: a.y + dy * 0.32 + dx * bend },
    c2: { x: a.x + dx * 0.72 - dy * bend, y: a.y + dy * 0.72 + dx * bend },
    duration: ping ? 340 : 700 + Math.hypot(dx, dy) * 0.72 + Math.random() * 320,
  };
}

function place(a, width, height) {
  a.x = Math.min(width, Math.max(0, a.x));
  a.y = Math.min(height, Math.max(0, a.y));
  a.node.style.transform = `translate3d(${a.x}px, ${a.y}px, 0)`;
  a.node.toggleAttribute('data-left', a.x > width - 118);
  a.node.toggleAttribute('data-above', a.y > height - 66);
}

function drawTrail(ctx, a, limit) {
  a.trail.push({ x: a.x, y: a.y });
  if (a.trail.length > limit) a.trail.shift();
  ctx.strokeStyle = a.color;
  for (let i = 1; i < a.trail.length; i++) {
    const from = a.trail[i - 1];
    const to = a.trail[i];
    if (from.x === to.x && from.y === to.y) continue;
    ctx.globalAlpha = 0.48 * i / limit;
    ctx.lineWidth = 3 * i / limit;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  }
}

// Motion is local to the stage. Only arrivals and user commands reach React.
export default function AgentStageOverlay({ children, agents, playing, speed, showTrails, showLabels, statuses, onAction, onPing }) {
  const stage = useRef(null);
  const canvas = useRef(null);
  const effects = useRef(null);
  const cursors = useRef(new Map());
  const motion = useRef([]);

  useLayoutEffect(() => {
    const root = stage.current;
    const layer = canvas.current;
    const waves = effects.current;
    const ctx = showTrails && layer.getContext('2d');
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let bounds = root.getBoundingClientRect();
    let frame;
    let lastTime;
    const moving = agents.map((agent, i) => {
      const old = motion.current.find(item => item.id === agent.id);
      const node = cursors.current.get(agent.id);
      if (old?.themeId === agent.themeId) return { ...old, node, trail: [] };
      return {
        ...agent, node, trail: [], wait: i * 85,
        x: old?.x ?? bounds.width * (0.14 + ((i * 0.41) % 0.72)),
        y: old?.y ?? bounds.height * (0.16 + ((i * 0.23) % 0.66)),
      };
    });
    motion.current = moving;

    function resize() {
      const prev = bounds;
      bounds = root.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      layer.width = Math.round(bounds.width * dpr);
      layer.height = Math.round(bounds.height * dpr);
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (const a of moving) {
        if (prev.width && prev.height && (bounds.width !== prev.width || bounds.height !== prev.height)) {
          a.x *= bounds.width / prev.width;
          a.y *= bounds.height / prev.height;
          a.move = null;
          a.trail = [];
        }
        place(a, bounds.width, bounds.height);
      }
    }

    function ripple(point, color, ping = false) {
      const wave = document.createElement('span');
      wave.className = ping ? styles.ping : styles.ripple;
      wave.dataset.muaRipple = ping ? 'ping' : 'click';
      if (ping) wave.textContent = 'Ping!';
      Object.assign(wave.style, { left: `${point.x}px`, top: `${point.y}px`, color });
      wave.onanimationend = e => { if (!e.pseudoElement) wave.remove(); };
      waves.append(wave);
    }

    function ping(event) {
      const rect = root.getBoundingClientRect();
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      let target = event.target.closest('[data-mua-target]');
      if (event.detail === 0 && target) Object.assign(point, position(target, rect));
      if (!target) {
        let min = Infinity;
        for (const node of root.querySelectorAll('[data-mua-target]')) {
          const pos = position(node, rect);
          const distance = Math.hypot(pos.x - point.x, pos.y - point.y);
          if (distance < min) { min = distance; target = node; }
        }
      }
      if (!target) return;
      const id = target.dataset.muaTarget;
      const { dispatchedIds, nextTargetById } = dispatchPingAgents(moving, point, id);
      for (const a of moving) {
        if (!nextTargetById[a.id]) continue;
        startMove(a, point, id, true);
        // Both agents respond, but a single command must only toggle a cell once.
        a.move.assist = dispatchedIds[0] !== a.id;
      }
      ripple(point, 'var(--color-primary-text)', true);
      onPing(dispatchedIds.length, target.getAttribute('aria-label') || target.textContent.trim().slice(0, 32) || id);
    }

    function tick(now) {
      const dt = Math.min(now - (lastTime ?? now), 64) * speed;
      lastTime = now;
      let targets;
      let rect;
      function measure() {
        if (!targets) {
          rect = root.getBoundingClientRect();
          targets = new Map(Array.from(root.querySelectorAll('[data-mua-target]'), el => [el.dataset.muaTarget, el]));
        }
        return targets;
      }
      if (ctx) ctx.clearRect(0, 0, bounds.width, bounds.height);
      for (const a of moving) {
        if (!a.move && (a.wait -= dt) <= 0) {
          const reserved = {};
          for (const other of moving) {
            if (other !== a) reserved[other.targetId] = (reserved[other.targetId] ?? 0) + 1;
          }
          const id = pickNextTarget(a, [...measure().keys()], reserved);
          if (!id) continue;
          a.offset = (Math.random() - 0.5) * 0.38;
          startMove(a, position(targets.get(id), rect, a.offset), id);
        }
        const m = a.move;
        if (m) {
          m.elapsed += dt;
          const t = m.elapsed / m.duration;
          // Cards can switch columns and shapes can move mid-flight.
          if (!m.ping && t >= 0.8) {
            const el = measure().get(a.targetId);
            if (el) {
              const dest = position(el, rect, a.offset);
              if (Math.hypot(dest.x - m.to.x, dest.y - m.to.y) > 36) {
                startMove(a, dest, a.targetId);
                a.move.duration = 380;
                continue;
              }
              m.to = dest;
            }
          }
          Object.assign(a, cubicBezierPoint(m.from, m.c1, m.c2, m.to, easeInOutCubic(t)));
          place(a, bounds.width, bounds.height);
          if (t >= 1) {
            a.move = null;
            a.wait = 520 + Math.random() * 730;
            ripple(a, a.color);
            if (!m.assist) onAction(agents[a.id - 1], a.targetId);
          }
        }
        if (ctx) drawTrail(ctx, a, reduced ? 4 : 15);
      }
      frame = window.requestAnimationFrame(tick);
    }

    resize();
    const observer = window.ResizeObserver && new window.ResizeObserver(resize);
    observer?.observe(root);
    window.addEventListener('resize', resize);
    root.addEventListener('click', ping);
    if (playing) frame = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', resize);
      root.removeEventListener('click', ping);
    };
  }, [agents, playing, speed, showTrails, onAction, onPing]);

  return (
    <div className={styles.stage} ref={stage} data-mua-stage={agents[0].themeId}>
      {children}
      <canvas ref={canvas} aria-hidden="true" />
      <div className={styles.effects} ref={effects} aria-hidden="true" />
      {agents.map(agent => (
        <div key={agent.id} data-mua-cursor={agent.id} aria-hidden="true" className={styles.cursor}
          ref={node => { cursors.current.set(agent.id, node); return () => cursors.current.delete(agent.id); }}
          style={{ '--agent': agent.color }}>
          <svg viewBox="0 0 24 26" width="22" height="24">
            <path d="M1 1 22 15 12 16 7 25Z" fill="currentColor" stroke="white" strokeWidth="1.7" strokeLinejoin="round" />
          </svg>
          {showLabels && <span className={styles.label}>{agent.role}</span>}
          {showLabels && statuses[agent.id] && (
            <span key={statuses[agent.id].key} className={styles.bubble}>{statuses[agent.id].statusText}</span>
          )}
        </div>
      ))}
    </div>
  );
}
