import { useEffect, useRef, useState } from 'react';
import { dist, type Pt } from '../engine/geometry';
import { alive, checkModelPosition, getUnit, movePath, moveAllowance, objectiveControl } from '../engine/game';
import type { GameState, Model, UnitState } from '../engine/types';

export interface BoardProps {
  state: GameState;
  selectedId: string | null;
  highlights: Map<string, string>; // unitId -> colour
  canDrag: (u: UnitState) => boolean;
  onClickUnit: (unitId: string) => void;
  onClickBoard: (p: Pt) => void;
  onDragCommit: (unitId: string, positions: { id: string; x: number; y: number }[]) => void;
}

interface Drag {
  unitId: string;
  modelIds: string[];
  start: Pt;
  orig: Map<string, Pt>;
  current: Map<string, Pt>;
  moved: boolean;
}

const PLAYER_COLORS = (s: GameState) => [s.armies[0].color, s.armies[1].color];

export function Board(props: BoardProps) {
  const { state } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(900);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hover, setHover] = useState<Pt | null>(null);
  const [measure, setMeasure] = useState<{ a: Pt; b: Pt } | null>(null);

  const scale = width / state.map.width;
  const height = state.map.height * scale;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      const maxH = window.innerHeight - 90;
      setWidth(Math.max(320, Math.min(w, (maxH * state.map.width) / state.map.height)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [state.map.width, state.map.height]);

  const toBoard = (e: React.MouseEvent): Pt => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };

  const modelAt = (p: Pt): { unit: UnitState; model: Model } | null => {
    for (let i = state.units.length - 1; i >= 0; i--) {
      const u = state.units[i];
      if (!u.deployed) continue;
      for (const m of alive(u)) if (dist(p, m) <= m.r + 0.15) return { unit: u, model: m };
    }
    return null;
  };

  // ------------------------------------------------------------ drawing
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = width * dpr;
    c.height = height * dpr;
    const g = c.getContext('2d')!;
    g.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
    const px = 1 / scale; // one screen pixel in inches
    const colors = PLAYER_COLORS(state);

    // ground
    g.fillStyle = '#3a3a2e';
    g.fillRect(0, 0, state.map.width, state.map.height);
    g.strokeStyle = 'rgba(255,255,255,0.05)';
    g.lineWidth = px;
    for (let x = 0; x <= state.map.width; x += 6) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, state.map.height); g.stroke(); }
    for (let y = 0; y <= state.map.height; y += 6) { g.beginPath(); g.moveTo(0, y); g.lineTo(state.map.width, y); g.stroke(); }

    // deployment zones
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

    // objectives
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
      g.font = `bold ${0.9}px sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(o.id), o.x, o.y + 0.05);
    });

    // buildings
    for (const b of state.map.buildings) {
      g.fillStyle = '#57534e';
      g.fillRect(b.x, b.y, b.w, b.h);
      g.strokeStyle = '#292524';
      g.lineWidth = 3 * px;
      g.strokeRect(b.x, b.y, b.w, b.h);
      // rubble hatch
      g.save();
      g.beginPath();
      g.rect(b.x, b.y, b.w, b.h);
      g.clip();
      g.strokeStyle = 'rgba(0,0,0,0.25)';
      g.lineWidth = px;
      for (let k = -b.h; k < b.w; k += 0.7) { g.beginPath(); g.moveTo(b.x + k, b.y); g.lineTo(b.x + k + b.h, b.y + b.h); g.stroke(); }
      g.restore();
      g.fillStyle = 'rgba(255,255,255,0.7)';
      g.font = `${Math.max(0.55, 11 * px)}px sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(b.name, b.x + b.w / 2, b.y + b.h / 2, b.w - 0.2);
    }

    // movement origins & range for the selected moving unit
    const sel = props.selectedId ? getUnit(state, props.selectedId) : null;
    if (sel && state.phase === 'movement' && sel.moveMode && !sel.moved) {
      for (const m of alive(sel)) {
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

    // models (with drag preview applied)
    for (const u of state.units) {
      if (!u.deployed) continue;
      const hl = props.highlights.get(u.id);
      const isSel = u.id === props.selectedId;
      for (const m of alive(u)) {
        const p = drag?.current.get(m.id) ?? m;
        drawModel(g, p, m, u, colors[u.owner], isSel, hl, px);
      }
      // unit label
      const ms = alive(u);
      if (ms.length) {
        const top = ms.reduce((a, b) => (a.y - a.r < b.y - b.r ? a : b));
        const p = drag?.current.get(top.id) ?? top;
        g.font = `bold ${Math.max(0.5, 11 * px)}px sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'bottom';
        const label = `${u.def.name}${u.battleShocked ? ' ⚠' : ''}`;
        g.lineWidth = 3 * px;
        g.strokeStyle = 'rgba(0,0,0,0.85)';
        g.strokeText(label, p.x, p.y - top.r - 0.15);
        g.fillStyle = isSel ? '#fff' : '#e5e5e5';
        g.fillText(label, p.x, p.y - top.r - 0.15);
      }
    }

    // drag path preview
    if (drag && drag.moved && state.phase === 'movement') {
      const u = getUnit(state, drag.unitId);
      for (const id of drag.modelIds) {
        const m = u.models.find((x) => x.id === id)!;
        const o = state.moveOrigins[id];
        const to = drag.current.get(id)!;
        if (!o) continue;
        const path = movePath(state, u, o, to, m.r);
        const ignore = new Set(drag.modelIds);
        const err = checkModelPosition(state, u, m, to, ignore);
        g.strokeStyle = err ? '#ef4444' : '#22c55e';
        g.lineWidth = 2 * px;
        g.beginPath();
        if (path) {
          g.moveTo(path.path[0].x, path.path[0].y);
          for (const q of path.path.slice(1)) g.lineTo(q.x, q.y);
        } else {
          g.moveTo(o.x, o.y);
          g.lineTo(to.x, to.y);
        }
        g.stroke();
        if (drag.modelIds.length === 1 && path) {
          drawTag(g, to.x, to.y + m.r + 0.6, `${path.length.toFixed(1)}" / ${moveAllowance(u)}"`, err ? '#ef4444' : '#22c55e', px);
        }
      }
    }

    // measuring tape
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

    // deployment placement ghost
    if (hover && state.phase === 'deployment' && sel && !sel.deployed) {
      g.beginPath();
      g.arc(hover.x, hover.y, 1.5, 0, Math.PI * 2);
      g.strokeStyle = 'rgba(255,255,255,0.6)';
      g.setLineDash([0.3, 0.3]);
      g.lineWidth = px * 2;
      g.stroke();
      g.setLineDash([]);
    }
  }, [state, props.selectedId, props.highlights, drag, hover, measure, width, height, scale]);

  // ------------------------------------------------------------ input
  const onMouseDown = (e: React.MouseEvent) => {
    const p = toBoard(e);
    if (e.button === 2) {
      setMeasure({ a: p, b: p });
      return;
    }
    const hit = modelAt(p);
    if (hit && props.canDrag(hit.unit)) {
      const ids = e.shiftKey ? alive(hit.unit).map((m) => m.id) : [hit.model.id];
      const orig = new Map(ids.map((id) => {
        const m = hit.unit.models.find((x) => x.id === id)!;
        return [id, { x: m.x, y: m.y }];
      }));
      setDrag({ unitId: hit.unit.id, modelIds: ids, start: p, orig, current: new Map(orig), moved: false });
    }
  };

  const onMouseMove = (e: React.MouseEvent) => {
    const p = toBoard(e);
    setHover(p);
    if (measure) {
      setMeasure({ ...measure, b: p });
      return;
    }
    if (!drag) return;
    const dx = p.x - drag.start.x;
    const dy = p.y - drag.start.y;
    const moved = drag.moved || Math.hypot(dx, dy) > 0.25;
    const current = new Map<string, Pt>();
    for (const [id, o] of drag.orig) current.set(id, moved ? { x: o.x + dx, y: o.y + dy } : o);
    setDrag({ ...drag, current, moved });
  };

  const onMouseUp = (e: React.MouseEvent) => {
    const p = toBoard(e);
    if (measure) {
      setMeasure(null);
      return;
    }
    if (drag) {
      if (drag.moved) {
        props.onDragCommit(drag.unitId, [...drag.current].map(([id, q]) => ({ id, x: q.x, y: q.y })));
      } else {
        props.onClickUnit(drag.unitId);
      }
      setDrag(null);
      return;
    }
    const hit = modelAt(p);
    if (hit) props.onClickUnit(hit.unit.id);
    else props.onClickBoard(p);
  };

  return (
    <div ref={wrapRef} className="board-wrap">
      <canvas
        ref={canvasRef}
        style={{ width, height, cursor: drag ? 'grabbing' : 'default' }}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={() => { setHover(null); setDrag(null); setMeasure(null); }}
        onContextMenu={(e) => e.preventDefault()}
      />
    </div>
  );
}

function drawModel(
  g: CanvasRenderingContext2D, p: Pt, m: Model, u: UnitState, color: string, selected: boolean,
  highlight: string | undefined, px: number,
) {
  const isVehicle = u.def.keywords.includes('Vehicle');
  if (highlight) {
    g.beginPath();
    g.arc(p.x, p.y, m.r + 0.3, 0, Math.PI * 2);
    g.fillStyle = hexA(highlight, 0.35);
    g.fill();
  }
  g.beginPath();
  if (isVehicle) roundRect(g, p.x - m.r, p.y - m.r * 0.75, m.r * 2, m.r * 1.5, 0.3);
  else g.arc(p.x, p.y, m.r, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
  g.lineWidth = (selected ? 3 : 1.5) * px;
  g.strokeStyle = selected ? '#ffffff' : 'rgba(0,0,0,0.8)';
  g.stroke();
  // inner mark for characters
  if (u.def.keywords.includes('Character')) {
    g.fillStyle = '#fde047';
    star(g, p.x, p.y, m.r * 0.5);
  } else if (m.maxWounds > u.def.wounds) {
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.beginPath();
    g.arc(p.x, p.y, m.r * 0.3, 0, Math.PI * 2);
    g.fill();
  }
  // wounds bar for multi-wound models that are damaged
  if (m.maxWounds > 1 && m.wounds < m.maxWounds) {
    const w = m.r * 1.8;
    const y = p.y + m.r * (isVehicle ? 0.75 : 1) + 0.15;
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
    g.arc(p.x, p.y, m.r + 0.1, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
  }
}

function drawTag(g: CanvasRenderingContext2D, x: number, y: number, text: string, color: string, px: number) {
  g.font = `bold ${12 * px}px sans-serif`;
  const w = g.measureText(text).width + 8 * px;
  g.fillStyle = 'rgba(0,0,0,0.8)';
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

function star(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * 0.45;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
  g.fill();
}

export function hexA(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
