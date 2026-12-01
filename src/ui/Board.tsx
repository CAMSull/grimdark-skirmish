import { useEffect, useRef, useState } from 'react';
import { dist, pointAlongPath, type Pt } from '../engine/geometry';
import { HIDDEN_RANGE, alive, checkModelPosition, coverFromTerrain, getUnit, isHidden, moveAllowance, movePath, objectiveControl } from '../engine/game';
import type { AttackEvent, GameState, Model, UnitState } from '../engine/types';

export interface BoardProps {
  state: GameState;
  selectedId: string | null;
  highlights: Map<string, string>; // unitId -> colour
  canDrag: (u: UnitState) => boolean;
  onClickUnit: (unitId: string) => void;
  onClickBoard: (p: Pt) => void;
  onDragCommit: (unitId: string, positions: { id: string; x: number; y: number }[]) => void;
  reservedHeight?: number; // vertical space to leave for things below the board
}

interface DragInfo {
  path: Pt[] | null;
  length: number;
  error: string | null;
}

interface Drag {
  unitId: string;
  modelIds: string[];
  start: Pt;
  orig: Map<string, Pt>;
  current: Map<string, Pt>;
  info: Map<string, DragInfo>;
  moved: boolean;
}

type EffectKind = 'tracer' | 'muzzle' | 'impact' | 'beam' | 'flame' | 'blastRing' | 'spark' | 'deathRing' | 'slash';

interface Effect {
  kind: EffectKind;
  from: Pt;
  to: Pt;
  start: number;
  dur: number;
  size?: number;
  angle?: number;
}

/** A short back-and-forth nudge of one model (melee lunge / recoil). */
interface Nudge {
  id: string;
  dx: number;
  dy: number;
  start: number;
  dur: number;
}

interface Tween {
  from: Pt;
  to: Pt;
  start: number;
  dur: number;
}

interface Anim {
  display: Map<string, Pt>; // where each model is currently drawn
  tweens: Map<string, Tween>;
  effects: Effect[];
  dying: Map<string, number>; // model id -> time its death animation starts
  holds: Map<string, { pos: Pt; until: number }>; // keep a model at pos (e.g. after pile-in) until attacks finish
  nudges: Nudge[];
  lastEventId: number;
  raf: number;
}

const DEATH_MS = 700;

/** Short code drawn on bases: explicit abbr, or the initials of the unit name. */
export function unitCode(u: UnitState): string {
  if (u.def.abbr) return u.def.abbr;
  return u.def.name
    .split(/[\s()-]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase())
    .join('')
    .slice(0, 3);
}

export function Board(props: BoardProps) {
  const { state } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(900);
  const propsRef = useRef(props);
  propsRef.current = props;
  const dragRef = useRef<Drag | null>(null);
  const hoverRef = useRef<Pt | null>(null);
  const measureRef = useRef<{ a: Pt; b: Pt } | null>(null);
  const anim = useRef<Anim>({
    display: new Map(), tweens: new Map(), effects: [], dying: new Map(), holds: new Map(), nudges: [], lastEventId: state.nextEventId - 1, raf: 0,
  });

  if (import.meta.env.DEV) Object.assign(window, { __anim: anim.current }); // test hook (dev only)
  const scale = width / state.map.width;
  const height = state.map.height * scale;
  const scaleRef = useRef(scale);
  scaleRef.current = scale;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth - 16;
      const maxH = window.innerHeight - 90 - (propsRef.current.reservedHeight ?? 0);
      setWidth(Math.max(320, Math.min(w, (maxH * state.map.width) / state.map.height)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [state.map.width, state.map.height]);

  // ------------------------------------------------------------ animation scheduling
  const requestDraw = () => {
    const A = anim.current;
    if (A.raf) return;
    A.raf = requestAnimationFrame((now) => {
      A.raf = 0;
      if (draw(now)) requestDraw();
    });
  };

  useEffect(() => {
    const A = anim.current;
    const fresh = state.events.filter((e) => e.id > A.lastEventId);
    if (fresh.length) {
      A.lastEventId = Math.max(...fresh.map((e) => e.id));
      // melee waits briefly so the pile-in move is visible first
      let t = performance.now() + (fresh[0].kind === 'melee' ? 450 : 50);
      for (const ev of fresh) t = scheduleEvent(A, ev, t) + 150;
      // melee: attackers pile in, hold still while blows land, then consolidate
      for (const ev of fresh) {
        if (ev.kind !== 'melee') continue;
        for (const f of ev.from) A.holds.set(f.id, { pos: { x: f.x, y: f.y }, until: t });
      }
    }
    requestDraw();
  });

  useEffect(() => () => {
    cancelAnimationFrame(anim.current.raf);
    anim.current.raf = 0;
  }, []);

  // ------------------------------------------------------------ drawing (returns true while animating)
  function draw(now: number): boolean {
    const c = canvasRef.current;
    if (!c) return false;
    const { state, selectedId, highlights } = propsRef.current;
    const A = anim.current;
    const drag = dragRef.current;
    const sc = scaleRef.current;
    const W = state.map.width * sc;
    const H = state.map.height * sc;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(W * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const g = c.getContext('2d')!;
    g.setTransform(dpr * sc, 0, 0, dpr * sc, 0, 0);
    const px = 1 / sc;
    const colors = [state.armies[0].color, state.armies[1].color];
    let busy = false;

    drawTerrain(g, state, colors, px);

    // ---- where is every model drawn this frame?
    const pos = new Map<string, Pt>();
    for (const u of state.units) {
      if (!u.deployed) continue;
      for (const m of u.models) {
        if (!m.alive) continue;
        const dragged = drag?.current.get(m.id);
        if (dragged) {
          pos.set(m.id, dragged);
          A.display.set(m.id, dragged);
          A.tweens.delete(m.id);
          continue;
        }
        let target: Pt = { x: m.x, y: m.y };
        const hold = A.holds.get(m.id);
        if (hold) {
          if (now < hold.until) { target = hold.pos; busy = true; }
          else A.holds.delete(m.id);
        }
        let tw = A.tweens.get(m.id);
        const shown = A.display.get(m.id);
        if (tw && (Math.abs(tw.to.x - target.x) > 0.001 || Math.abs(tw.to.y - target.y) > 0.001)) {
          // destination changed mid-tween: retarget from where we are now
          const cur = tweenPos(tw, now);
          tw = { from: cur, to: target, start: now, dur: tweenDur(cur, target) };
          A.tweens.set(m.id, tw);
        } else if (!tw && shown && (Math.abs(shown.x - target.x) > 0.001 || Math.abs(shown.y - target.y) > 0.001)) {
          tw = { from: shown, to: target, start: now, dur: tweenDur(shown, target) };
          A.tweens.set(m.id, tw);
        }
        let p: Pt = target;
        if (tw) {
          p = tweenPos(tw, now);
          if (now >= tw.start + tw.dur) A.tweens.delete(m.id);
          else busy = true;
        }
        A.display.set(m.id, p);
        // melee lunges / recoils are drawn on top of the real position
        let nx = 0, ny = 0;
        for (const n of A.nudges) {
          if (n.id !== m.id || now < n.start || now > n.start + n.dur) continue;
          const k = Math.sin(Math.PI * ((now - n.start) / n.dur));
          nx += n.dx * k;
          ny += n.dy * k;
        }
        pos.set(m.id, nx || ny ? { x: p.x + nx, y: p.y + ny } : p);
      }
    }
    A.nudges = A.nudges.filter((n) => now < n.start + n.dur);
    if (A.nudges.length) busy = true;

    // ---- movement range ring for the selected unit
    const sel = selectedId ? getUnit(state, selectedId) : null;
    if (sel && state.phase === 'movement' && sel.moveMode && !sel.moved) {
      drawRangeRing(g, state, sel, px, dpr, sc);
    }

    // ---- highlight glows first, so they never cover neighbouring models
    for (const u of state.units) {
      const hl = highlights.get(u.id);
      if (!u.deployed || !hl) continue;
      g.fillStyle = hexA(hl, 0.35);
      for (const m of alive(u)) circle(g, pos.get(m.id)!, m.r + 0.3);
    }

    // ---- models
    for (const u of state.units) {
      if (!u.deployed) continue;
      const hl = highlights.get(u.id);
      const isSel = u.id === selectedId;
      const code = unitCode(u);
      const hidden = state.phase !== 'deployment' && isHidden(state, u);
      for (const m of u.models) {
        if (m.alive) {
          drawModel(g, pos.get(m.id)!, m, u, colors[u.owner], isSel, hl, code, px, hidden ? 0.8 : 1, 1);
          if (hidden) drawHiddenMark(g, pos.get(m.id)!, m.r, px);
          continue;
        }
        // dying models linger until their death animation has played
        const shown = A.display.get(m.id);
        if (!shown) continue;
        let start = A.dying.get(m.id);
        if (start === undefined) { start = now; A.dying.set(m.id, start); }
        if (now < start) {
          drawModel(g, shown, m, u, colors[u.owner], isSel, hl, code, px, 1, 1);
          busy = true;
        } else if (now < start + DEATH_MS) {
          const k = (now - start) / DEATH_MS;
          drawModel(g, shown, m, u, '#dc2626', false, undefined, code, px, 1 - k, 1 + 0.4 * k);
          busy = true;
        } else {
          A.display.delete(m.id);
          A.dying.delete(m.id);
        }
      }
    }

    // ---- drag path preview
    if (drag && drag.moved && state.phase === 'movement') {
      const u = getUnit(state, drag.unitId);
      for (const id of drag.modelIds) {
        const info = drag.info.get(id);
        if (!info) continue;
        const m = u.models.find((x) => x.id === id)!;
        const to = drag.current.get(id)!;
        g.strokeStyle = info.error ? '#ef4444' : '#22c55e';
        g.lineWidth = 2 * px;
        g.beginPath();
        const path = info.path ?? [state.moveOrigins[id] ?? to, to];
        g.moveTo(path[0].x, path[0].y);
        for (const q of path.slice(1)) g.lineTo(q.x, q.y);
        g.stroke();
        if (drag.modelIds.length === 1) {
          drawTag(g, to.x, to.y + m.r + 0.7, `${info.length.toFixed(1)}" / ${moveAllowance(u)}"`, info.error ? '#ef4444' : '#22c55e', px);
          if (info.error) drawTag(g, to.x, to.y + m.r + 1.7, info.error, '#ef4444', px);
        }
      }
    }

    // ---- effects
    A.effects = A.effects.filter((e) => now < e.start + e.dur);
    for (const e of A.effects) {
      if (now < e.start) { busy = true; continue; }
      drawEffect(g, e, (now - e.start) / e.dur, px);
      busy = true;
    }

    // ---- measuring tape
    const measure = measureRef.current;
    if (measure) {
      g.strokeStyle = '#facc15';
      g.lineWidth = 2 * px;
      g.setLineDash([0.4, 0.2]);
      g.beginPath();
      g.moveTo(measure.a.x, measure.a.y);
      g.lineTo(measure.b.x, measure.b.y);
      g.stroke();
      g.setLineDash([]);
      drawTag(g, measure.b.x, measure.b.y - 0.8, `${dist(measure.a, measure.b).toFixed(1)}"`, '#facc15', px);
    }

    // ---- hover: unit name tooltip / deployment ghost
    const hover = hoverRef.current;
    if (hover && !drag && !measure) {
      const hit = modelAtPos(state, pos, hover);
      if (hit) {
        const ms = alive(hit.unit);
        const p = pos.get(hit.model.id)!;
        const tags = [isHidden(state, hit.unit) ? `hidden beyond ${HIDDEN_RANGE}"` : '', coverFromTerrain(state, hit.unit) ? 'in cover' : ''].filter(Boolean);
        drawTag(g, p.x, p.y - hit.model.r - 0.7, `${hit.unit.def.name} (${ms.length}/${hit.unit.startingModels})${tags.length ? ' · ' + tags.join(', ') : ''}`, '#ffffff', px);
      } else if (state.phase === 'deployment' && sel && !sel.deployed) {
        g.beginPath();
        g.arc(hover.x, hover.y, 1.5, 0, Math.PI * 2);
        g.strokeStyle = 'rgba(255,255,255,0.6)';
        g.setLineDash([0.3, 0.3]);
        g.lineWidth = px * 2;
        g.stroke();
        g.setLineDash([]);
      }
    }
    return busy;
  }

  // ------------------------------------------------------------ input
  const toBoard = (e: React.MouseEvent): Pt => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scaleRef.current, y: (e.clientY - r.top) / scaleRef.current };
  };
  const setCursor = (cur: string) => { if (canvasRef.current) canvasRef.current.style.cursor = cur; };

  const onMouseDown = (e: React.MouseEvent) => {
    const p = toBoard(e);
    if (e.button === 2) {
      measureRef.current = { a: p, b: p };
      requestDraw();
      return;
    }
    const hit = modelAtPos(state, anim.current.display, p);
    if (hit && props.canDrag(hit.unit)) {
      const ids = e.shiftKey ? alive(hit.unit).map((m) => m.id) : [hit.model.id];
      const orig = new Map(ids.map((id) => {
        const m = hit.unit.models.find((x) => x.id === id)!;
        return [id, { x: m.x, y: m.y }];
      }));
      dragRef.current = { unitId: hit.unit.id, modelIds: ids, start: p, orig, current: new Map(), info: new Map(), moved: false };
      setCursor('grabbing');
    }
  };

  const onMouseMove = (e: React.MouseEvent) => {
    const p = toBoard(e);
    hoverRef.current = p;
    const measure = measureRef.current;
    if (measure) {
      measureRef.current = { ...measure, b: p };
      requestDraw();
      return;
    }
    const drag = dragRef.current;
    if (drag) {
      const delta = { x: p.x - drag.start.x, y: p.y - drag.start.y };
      if (!drag.moved && Math.hypot(delta.x, delta.y) < 0.25) return;
      drag.moved = true;
      const next = clampDrag(state, getUnit(state, drag.unitId), drag, delta);
      if (next) {
        drag.current = next;
        drag.info = dragInfo(state, getUnit(state, drag.unitId), drag);
      }
    } else {
      setCursor(modelAtPos(state, anim.current.display, p) ? 'pointer' : 'default');
    }
    requestDraw();
  };

  const onMouseUp = (e: React.MouseEvent) => {
    const p = toBoard(e);
    setCursor('default');
    if (measureRef.current) {
      measureRef.current = null;
      requestDraw();
      return;
    }
    const drag = dragRef.current;
    if (drag) {
      dragRef.current = null;
      if (drag.moved && drag.current.size) {
        props.onDragCommit(drag.unitId, [...drag.current].map(([id, q]) => ({ id, x: q.x, y: q.y })));
      } else {
        props.onClickUnit(drag.unitId);
      }
      requestDraw(); // if the move was rejected, models glide back
      return;
    }
    const hit = modelAtPos(state, anim.current.display, p);
    if (hit) props.onClickUnit(hit.unit.id);
    else props.onClickBoard(p);
  };

  return (
    <div ref={wrapRef} className="board-wrap">
      <canvas
        ref={canvasRef}
        style={{ width, height }}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={() => {
          hoverRef.current = null;
          dragRef.current = null;
          measureRef.current = null;
          setCursor('default');
          requestDraw();
        }}
        onContextMenu={(e) => e.preventDefault()}
      />
    </div>
  );
}

// ================================================================ drag helpers

/**
 * Work out where dragged models should be. In the movement phase models stop at the edge of
 * their move allowance (measured along the real path around buildings) instead of going further.
 */
function clampDrag(state: GameState, u: UnitState, drag: Drag, delta: Pt): Map<string, Pt> | null {
  const translate = (k: number) => {
    const out = new Map<string, Pt>();
    for (const [id, o] of drag.orig) out.set(id, { x: o.x + delta.x * k, y: o.y + delta.y * k });
    return out;
  };
  if (state.phase !== 'movement') return translate(1);
  const allow = moveAllowance(u);
  const modelOf = (id: string) => u.models.find((m) => m.id === id)!;

  if (drag.modelIds.length === 1) {
    const id = drag.modelIds[0];
    const m = modelOf(id);
    const origin = state.moveOrigins[id] ?? m;
    const want = translate(1).get(id)!;
    const path = movePath(state, u, origin, want, m.r);
    if (!path) return null; // pointer is inside a building: hold the last good spot
    if (path.length <= allow) return new Map([[id, want]]);
    return new Map([[id, pointAlongPath(path.path, allow)]]);
  }

  // whole unit: scale the drag back until every model is within its allowance
  const fits = (k: number) => {
    for (const [id, p] of translate(k)) {
      const m = modelOf(id);
      const path = movePath(state, u, state.moveOrigins[id] ?? m, p, m.r);
      if (!path || path.length > allow + 1e-3) return false;
    }
    return true;
  };
  if (fits(1)) return translate(1);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return translate(lo);
}

function dragInfo(state: GameState, u: UnitState, drag: Drag): Map<string, DragInfo> {
  const info = new Map<string, DragInfo>();
  if (state.phase !== 'movement') return info;
  const ignore = new Set(drag.modelIds);
  for (const [id, to] of drag.current) {
    const m = u.models.find((x) => x.id === id)!;
    const origin = state.moveOrigins[id] ?? m;
    const p = movePath(state, u, origin, to, m.r);
    info.set(id, { path: p?.path ?? null, length: p?.length ?? 0, error: checkModelPosition(state, u, m, to, ignore) });
  }
  return info;
}

function modelAtPos(state: GameState, pos: Map<string, Pt>, p: Pt): { unit: UnitState; model: Model } | null {
  for (let i = state.units.length - 1; i >= 0; i--) {
    const u = state.units[i];
    if (!u.deployed) continue;
    for (const m of alive(u)) {
      const q = pos.get(m.id) ?? m;
      if (dist(p, q) <= m.r + 0.15) return { unit: u, model: m };
    }
  }
  return null;
}

// ================================================================ animation helpers

const ease = (k: number) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
const tweenDur = (a: Pt, b: Pt) => Math.max(180, Math.min(700, dist(a, b) * 60));
function tweenPos(t: Tween, now: number): Pt {
  const k = ease(Math.min(1, Math.max(0, (now - t.start) / t.dur)));
  return { x: t.from.x + (t.to.x - t.from.x) * k, y: t.from.y + (t.to.y - t.from.y) * k };
}
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];
const jitter = (p: { x: number; y: number; r?: number }) => {
  const r = (p.r ?? 0.5) * 0.7;
  const a = Math.random() * Math.PI * 2;
  return { x: p.x + Math.cos(a) * r * Math.random(), y: p.y + Math.sin(a) * r * Math.random() };
};

/** Turn an attack event into timed visual effects. Returns when the last effect ends. */
function scheduleEvent(A: Anim, ev: AttackEvent, t0: number): number {
  if (!ev.from.length || !ev.targets.length) return t0;
  let end = t0;
  const add = (e: Effect) => {
    A.effects.push(e);
    end = Math.max(end, e.start + e.dur);
  };
  const nearestTarget = (f: Pt) => ev.targets.reduce((a, b) => (dist(f, a) < dist(f, b) ? a : b));

  if (ev.style === 'melee') {
    // each attacking model swings in turn: lunge forward, slash + sparks on the foe, foe recoils
    const n = Math.min(ev.attacks, 30);
    const spread = Math.min(1400, 250 + n * 60);
    for (let i = 0; i < n; i++) {
      const f = ev.from[i % ev.from.length];
      const t = nearestTarget(f);
      const d = dist(f, t) || 1;
      const ux = (t.x - f.x) / d, uy = (t.y - f.y) / d;
      const at = { x: t.x - ux * t.r, y: t.y - uy * t.r };
      const st = t0 + (i / n) * spread;
      A.nudges.push({ id: f.id, dx: ux * 0.45, dy: uy * 0.45, start: st, dur: 280 });
      A.nudges.push({ id: t.id, dx: ux * 0.18, dy: uy * 0.18, start: st + 120, dur: 200 });
      add({ kind: 'slash', from: at, to: at, start: st + 90, dur: 260, size: t.r * 1.3, angle: Math.atan2(uy, ux) + rand(-0.6, 0.6) });
      add({ kind: 'spark', from: at, to: at, start: st + 120, dur: 300, size: rand(0.7, 1.1) });
      end = Math.max(end, st + 400);
    }
  } else if (ev.style === 'flame') {
    for (const f of ev.from) {
      const t = nearestTarget(f);
      add({ kind: 'flame', from: f, to: t, start: t0, dur: 750 });
      for (let i = 0; i < 4; i++) add({ kind: 'impact', from: t, to: jitter(t), start: t0 + rand(200, 600), dur: 220, size: 0.6 });
    }
  } else if (ev.style === 'beam') {
    const n = Math.min(ev.attacks, 8);
    for (let i = 0; i < n; i++) {
      const f = ev.from[i % ev.from.length];
      const to = jitter(pick(ev.targets));
      const st = t0 + i * 220;
      add({ kind: 'muzzle', from: f, to: f, start: st, dur: 140, size: 0.7 });
      add({ kind: 'beam', from: f, to, start: st, dur: 320 });
      add({ kind: 'impact', from: to, to, start: st + 60, dur: 320, size: 1.2 });
    }
  } else {
    const n = Math.min(ev.attacks, 36);
    const spread = Math.min(1000, n * 70);
    for (let i = 0; i < n; i++) {
      const f = ev.from[i % ev.from.length];
      const to = jitter(pick(ev.targets));
      const st = t0 + (i / n) * spread + rand(0, 40);
      const travel = Math.max(110, Math.min(380, dist(f, to) * 14));
      add({ kind: 'muzzle', from: f, to: f, start: st, dur: 90, size: 0.45 });
      add({ kind: 'tracer', from: f, to, start: st, dur: travel });
      add({ kind: ev.style === 'blast' ? 'blastRing' : 'impact', from: to, to, start: st + travel, dur: ev.style === 'blast' ? 380 : 180, size: ev.style === 'blast' ? 1.8 : 0.55 });
    }
  }
  const deathAt = end; // all casualties from this attack fall together
  for (const id of ev.slain) {
    const t = ev.targets.find((x) => x.id === id);
    A.dying.set(id, deathAt);
    if (t) add({ kind: 'deathRing', from: t, to: t, start: deathAt, dur: 500, size: t.r });
  }
  return deathAt + 250;
}

function drawEffect(g: CanvasRenderingContext2D, e: Effect, k: number, px: number) {
  g.save();
  switch (e.kind) {
    case 'tracer': {
      const head = { x: e.from.x + (e.to.x - e.from.x) * k, y: e.from.y + (e.to.y - e.from.y) * k };
      const kt = Math.max(0, k - 0.18);
      const tail = { x: e.from.x + (e.to.x - e.from.x) * kt, y: e.from.y + (e.to.y - e.from.y) * kt };
      g.lineCap = 'round';
      g.strokeStyle = 'rgba(251,191,36,0.35)';
      g.lineWidth = 0.35;
      line(g, tail, head);
      g.strokeStyle = '#fef3c7';
      g.lineWidth = 0.12;
      line(g, tail, head);
      break;
    }
    case 'muzzle': {
      g.globalAlpha = 1 - k;
      g.fillStyle = '#fde047';
      circle(g, e.from, (e.size ?? 0.5) * (0.6 + k * 0.6));
      break;
    }
    case 'impact': {
      g.globalAlpha = 1 - k;
      g.fillStyle = '#fb923c';
      circle(g, e.to, (e.size ?? 0.5) * (0.3 + k));
      g.fillStyle = '#fff7ed';
      circle(g, e.to, (e.size ?? 0.5) * 0.3 * (1 - k));
      break;
    }
    case 'blastRing': {
      g.globalAlpha = 1 - k;
      g.strokeStyle = '#f97316';
      g.lineWidth = 0.3 * (1 - k) + px;
      g.beginPath();
      g.arc(e.to.x, e.to.y, (e.size ?? 1.5) * k, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = 'rgba(253,224,71,0.5)';
      circle(g, e.to, (e.size ?? 1.5) * 0.5 * (1 - k));
      break;
    }
    case 'beam': {
      const a = k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85;
      g.globalAlpha = a;
      g.lineCap = 'round';
      g.strokeStyle = 'rgba(239,68,68,0.5)';
      g.lineWidth = 0.6;
      line(g, e.from, e.to);
      g.strokeStyle = '#fee2e2';
      g.lineWidth = 0.15;
      line(g, e.from, e.to);
      break;
    }
    case 'flame': {
      const d = dist(e.from, e.to) || 1;
      const ang = Math.atan2(e.to.y - e.from.y, e.to.x - e.from.x);
      const len = Math.min(d + 1, 13) * Math.min(1, k * 3);
      const spread = 0.3;
      const flicker = 0.75 + Math.random() * 0.25;
      g.globalAlpha = (k > 0.7 ? (1 - k) / 0.3 : 1) * flicker;
      const grad = g.createRadialGradient(e.from.x, e.from.y, 0, e.from.x, e.from.y, Math.max(0.1, len));
      grad.addColorStop(0, 'rgba(254,240,138,0.95)');
      grad.addColorStop(0.5, 'rgba(249,115,22,0.8)');
      grad.addColorStop(1, 'rgba(220,38,38,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(e.from.x, e.from.y);
      g.arc(e.from.x, e.from.y, Math.max(0.1, len), ang - spread, ang + spread);
      g.closePath();
      g.fill();
      break;
    }
    case 'spark': {
      g.globalAlpha = 1 - k;
      g.strokeStyle = k < 0.3 ? '#ffffff' : '#fde047';
      g.lineWidth = 0.14;
      g.lineCap = 'round';
      const s = (e.size ?? 0.6) * (0.4 + k);
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i + e.from.x;
        line(g, { x: e.from.x + Math.cos(a) * s * 0.3, y: e.from.y + Math.sin(a) * s * 0.3 },
          { x: e.from.x + Math.cos(a) * s, y: e.from.y + Math.sin(a) * s });
      }
      break;
    }
    case 'slash': {
      // a curved blade swoosh sweeping across the target
      const r = e.size ?? 0.8;
      const a0 = (e.angle ?? 0) + Math.PI / 2;
      const sweep = Math.PI * 0.9;
      const head = a0 - sweep / 2 + sweep * Math.min(1, k * 1.6);
      const tail = Math.max(a0 - sweep / 2, head - sweep * 0.6);
      g.globalAlpha = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
      g.lineCap = 'round';
      g.strokeStyle = 'rgba(255,255,255,0.35)';
      g.lineWidth = 0.35;
      g.beginPath();
      g.arc(e.from.x, e.from.y, r, tail, head);
      g.stroke();
      g.strokeStyle = '#ffffff';
      g.lineWidth = 0.1;
      g.beginPath();
      g.arc(e.from.x, e.from.y, r, tail, head);
      g.stroke();
      break;
    }
    case 'deathRing': {
      g.globalAlpha = 1 - k;
      g.strokeStyle = '#dc2626';
      g.lineWidth = 0.15;
      g.beginPath();
      g.arc(e.from.x, e.from.y, (e.size ?? 0.6) * (1 + k * 1.5), 0, Math.PI * 2);
      g.stroke();
      break;
    }
  }
  g.restore();
}

function line(g: CanvasRenderingContext2D, a: Pt, b: Pt) {
  g.beginPath();
  g.moveTo(a.x, a.y);
  g.lineTo(b.x, b.y);
  g.stroke();
}
function circle(g: CanvasRenderingContext2D, p: Pt, r: number) {
  g.beginPath();
  g.arc(p.x, p.y, Math.max(0, r), 0, Math.PI * 2);
  g.fill();
}

// ================================================================ static drawing

function drawTerrain(g: CanvasRenderingContext2D, state: GameState, colors: string[], px: number) {
  g.fillStyle = '#3a3a2e';
  g.fillRect(0, 0, state.map.width, state.map.height);
  g.strokeStyle = 'rgba(255,255,255,0.05)';
  g.lineWidth = px;
  for (let x = 0; x <= state.map.width; x += 6) line(g, { x, y: 0 }, { x, y: state.map.height });
  for (let y = 0; y <= state.map.height; y += 6) line(g, { x: 0, y }, { x: state.map.width, y });

  state.map.deployZones.forEach((z, i) => {
    const active = state.phase === 'deployment' && state.deployingPlayer === i;
    g.fillStyle = hexA(colors[i], active ? 0.18 : 0.07);
    g.fillRect(z.x, z.y, z.w, z.h);
    g.strokeStyle = hexA(colors[i], active ? 0.8 : 0.3);
    g.setLineDash([0.6, 0.4]);
    g.lineWidth = 2 * px;
    g.strokeRect(z.x, z.y, z.w, z.h);
    g.setLineDash([]);
  });

  const control = objectiveControl(state);
  state.map.objectives.forEach((o, i) => {
    const owner = control[i].owner;
    g.beginPath();
    g.arc(o.x, o.y, 3 + 0.79, 0, Math.PI * 2);
    g.fillStyle = owner === null ? 'rgba(255,255,255,0.04)' : hexA(colors[owner], 0.15);
    g.fill();
    g.strokeStyle = owner === null ? 'rgba(255,255,255,0.25)' : hexA(colors[owner], 0.7);
    g.setLineDash([0.3, 0.3]);
    g.lineWidth = 1.5 * px;
    g.stroke();
    g.setLineDash([]);
    g.beginPath();
    g.arc(o.x, o.y, 0.79, 0, Math.PI * 2);
    g.fillStyle = '#d4af37';
    g.fill();
    g.strokeStyle = '#000';
    g.stroke();
    g.fillStyle = '#000';
    g.font = 'bold 0.9px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(o.id), o.x, o.y + 0.05);
  });

  for (const b of state.map.buildings) drawRuin(g, b, px);
}

/** A ruin: the terrain area (the footprint that matters for the rules) plus broken walls for looks. */
function drawRuin(g: CanvasRenderingContext2D, b: { x: number; y: number; w: number; h: number; name: string }, px: number) {
  // footprint
  g.fillStyle = '#4d4940';
  g.fillRect(b.x, b.y, b.w, b.h);
  // rubble specks (deterministic per ruin)
  let seed = Math.floor(b.x * 73 + b.y * 151);
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  g.fillStyle = 'rgba(0,0,0,0.25)';
  for (let i = 0; i < b.w * b.h * 1.2; i++) {
    const x = b.x + 0.2 + rnd() * (b.w - 0.4), y = b.y + 0.2 + rnd() * (b.h - 0.4);
    g.fillRect(x, y, 0.12 + rnd() * 0.2, 0.12 + rnd() * 0.2);
  }
  // terrain-area boundary
  g.strokeStyle = 'rgba(214,211,209,0.55)';
  g.setLineDash([0.35, 0.25]);
  g.lineWidth = 1.5 * px;
  g.strokeRect(b.x, b.y, b.w, b.h);
  g.setLineDash([]);
  // broken L-shaped walls in two opposite corners
  const t = 0.35;
  const walls: [number, number, number, number][] = [
    [b.x, b.y, b.w * 0.65, t], [b.x, b.y, t, b.h * 0.55],
    [b.x + b.w * 0.45, b.y + b.h - t, b.w * 0.55, t], [b.x + b.w - t, b.y + b.h * 0.5, t, b.h * 0.5],
  ];
  for (const [x, y, w, h] of walls) {
    g.fillStyle = '#8a837a';
    g.fillRect(x, y, w, h);
    g.strokeStyle = '#1c1917';
    g.lineWidth = 1.5 * px;
    g.strokeRect(x, y, w, h);
    // jagged broken end
    g.fillStyle = '#4d4940';
    if (w > h) g.fillRect(x + w - 0.25, y, 0.25, h * 0.5);
    else g.fillRect(x, y + h - 0.25, w * 0.5, 0.25);
  }
  g.fillStyle = 'rgba(255,255,255,0.55)';
  g.font = `${Math.max(0.5, 10 * px)}px sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'bottom';
  g.fillText(b.name, b.x + b.w / 2, b.y + b.h - 0.45, b.w - 0.6);
}

/** Dotted cyan outline for units that are Hidden. */
function drawHiddenMark(g: CanvasRenderingContext2D, p: Pt, r: number, px: number) {
  g.save();
  g.strokeStyle = '#67e8f9';
  g.setLineDash([0.12, 0.18]);
  g.lineWidth = 1.5 * px;
  g.beginPath();
  g.arc(p.x, p.y, r + 0.18, 0, Math.PI * 2);
  g.stroke();
  g.restore();
}

let ringCanvas: HTMLCanvasElement | null = null;

/**
 * Outline of how far the unit's models can reach: the union of a circle around each model's
 * starting spot (move allowance + base radius). It's "as the crow flies" — paths around
 * buildings cost more, and the drag clamps to the real path length.
 */
function drawRangeRing(g: CanvasRenderingContext2D, state: GameState, u: UnitState, px: number, dpr: number, sc: number) {
  const allow = moveAllowance(u);
  const circles = alive(u)
    .map((m) => ({ o: state.moveOrigins[m.id], r: allow + m.r }))
    .filter((c): c is { o: Pt; r: number } => !!c.o);
  if (!circles.length) return;
  const W = g.canvas.width;
  const H = g.canvas.height;
  if (!ringCanvas) ringCanvas = document.createElement('canvas');
  if (ringCanvas.width !== W || ringCanvas.height !== H) { ringCanvas.width = W; ringCanvas.height = H; }
  const r = ringCanvas.getContext('2d')!;
  r.setTransform(1, 0, 0, 1, 0, 0);
  r.clearRect(0, 0, W, H);
  r.setTransform(dpr * sc, 0, 0, dpr * sc, 0, 0);
  const lw = 2.5 * px;
  // outline = union of slightly larger circles minus union of the circles
  r.fillStyle = '#ffffff';
  for (const c of circles) circle(r, c.o, c.r + lw);
  r.globalCompositeOperation = 'destination-out';
  for (const c of circles) circle(r, c.o, c.r);
  r.globalCompositeOperation = 'source-over';
  // faint fill inside the area
  r.fillStyle = 'rgba(255,255,255,0.07)';
  for (const c of circles) circle(r, c.o, c.r);
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 0.85;
  g.drawImage(ringCanvas, 0, 0);
  g.restore();
  // starting positions
  for (const m of alive(u)) {
    const o = state.moveOrigins[m.id];
    if (!o) continue;
    g.beginPath();
    g.arc(o.x, o.y, m.r, 0, Math.PI * 2);
    g.strokeStyle = 'rgba(255,255,255,0.35)';
    g.setLineDash([0.2, 0.2]);
    g.lineWidth = px;
    g.stroke();
    g.setLineDash([]);
  }
}

function drawModel(
  g: CanvasRenderingContext2D, p: Pt, m: Model, u: UnitState, color: string, selected: boolean,
  _highlight: string | undefined, code: string, px: number, alpha: number, grow: number,
) {
  const isVehicle = u.def.keywords.includes('Vehicle');
  const r = m.r * grow;
  g.save();
  g.globalAlpha = alpha;
  g.beginPath();
  if (isVehicle) roundRect(g, p.x - r, p.y - r * 0.75, r * 2, r * 1.5, 0.3);
  else g.arc(p.x, p.y, r, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
  g.lineWidth = (selected ? 3 : 1.5) * px;
  g.strokeStyle = selected ? '#ffffff' : 'rgba(0,0,0,0.8)';
  g.stroke();
  // characters and squad leaders get a gold inner ring
  const leader = u.def.keywords.includes('Character') || m.maxWounds > u.def.wounds || /sergeant|boss/i.test(m.name);
  if (leader) {
    g.beginPath();
    if (isVehicle) roundRect(g, p.x - r + 0.12, p.y - r * 0.75 + 0.12, r * 2 - 0.24, r * 1.5 - 0.24, 0.2);
    else g.arc(p.x, p.y, r - 0.1, 0, Math.PI * 2);
    g.strokeStyle = '#fbbf24';
    g.lineWidth = 2 * px;
    g.stroke();
  }
  // unit code
  const fs = r * (code.length <= 2 ? 0.95 : 0.72);
  g.font = `800 ${fs}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = Math.max(px * 2, fs * 0.18);
  g.strokeStyle = 'rgba(0,0,0,0.75)';
  g.strokeText(code, p.x, p.y + fs * 0.05);
  g.fillStyle = '#ffffff';
  g.fillText(code, p.x, p.y + fs * 0.05);
  // wounds bar for damaged multi-wound models
  if (m.maxWounds > 1 && m.wounds < m.maxWounds && m.alive) {
    const w = r * 1.8;
    const y = p.y + r * (isVehicle ? 0.75 : 1) + 0.15;
    g.fillStyle = '#111';
    g.fillRect(p.x - w / 2, y, w, 0.25);
    g.fillStyle = '#ef4444';
    g.fillRect(p.x - w / 2, y, (w * m.wounds) / m.maxWounds, 0.25);
    g.strokeStyle = '#000';
    g.lineWidth = px;
    g.strokeRect(p.x - w / 2, y, w, 0.25);
  }
  if (u.battleShocked) {
    g.strokeStyle = '#f97316';
    g.setLineDash([0.15, 0.15]);
    g.lineWidth = 2 * px;
    g.beginPath();
    g.arc(p.x, p.y, r + 0.1, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
  }
  g.restore();
}

function drawTag(g: CanvasRenderingContext2D, x: number, y: number, text: string, color: string, px: number) {
  g.font = `bold ${12 * px}px sans-serif`;
  const w = g.measureText(text).width + 10 * px;
  g.fillStyle = 'rgba(0,0,0,0.85)';
  g.fillRect(x - w / 2, y - 9 * px, w, 18 * px);
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, x, y);
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

export function hexA(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
