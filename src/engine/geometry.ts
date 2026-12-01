import type { Building, Model, Rect } from './types';

export interface Pt {
  x: number;
  y: number;
}

export const ENGAGEMENT_RANGE = 1;
export const BASE_CONTACT = 0.1; // tolerance for "base to base"

export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Edge-to-edge distance between two bases (what the rules measure). */
export const edgeDist = (a: Model, b: Model) => Math.max(0, dist(a, b) - a.r - b.r);

export function inflate(r: Rect, by: number): Rect {
  return { x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by };
}

export function pointInRect(p: Pt, r: Rect): boolean {
  return p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;
}

/** Does segment a->b pass through the interior of rect r? (Liang–Barsky clip) */
export function segmentIntersectsRect(a: Pt, b: Pt, r: Rect): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [a.x - r.x, r.x + r.w - a.x, a.y - r.y, r.y + r.h - a.y];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-12) {
      if (q[i] <= 0) return false;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t1 - t0 > 1e-9;
}

/** Does a circular base overlap (be at least partly within) a rectangle? */
export function circleOverlapsRect(p: Pt, r: number, rect: Rect): boolean {
  const cx = Math.max(rect.x, Math.min(p.x, rect.x + rect.w));
  const cy = Math.max(rect.y, Math.min(p.y, rect.y + rect.h));
  return Math.hypot(p.x - cx, p.y - cy) < r - 1e-6;
}

export function lineBlocked(a: Pt, b: Pt, buildings: Rect[]): boolean {
  return buildings.some((bd) => segmentIntersectsRect(a, b, bd));
}

/** Sample points on a base: centre plus two points on its rim perpendicular to the sight line. */
function samplePoints(m: Pt & { r: number }, toward: Pt): Pt[] {
  const d = dist(m, toward) || 1;
  const px = -(toward.y - m.y) / d;
  const py = (toward.x - m.x) / d;
  const k = m.r * 0.9;
  return [
    { x: m.x, y: m.y },
    { x: m.x + px * k, y: m.y + py * k },
    { x: m.x - px * k, y: m.y - py * k },
  ];
}

export type Visibility = 'none' | 'partial' | 'full';

/**
 * Line of sight between two models. A ruin's terrain area blocks sight drawn *through* it,
 * but not into or out of it: an area the observer or the target is (at least partly) within
 * doesn't block. Models never block sight.
 */
export function visibility(from: Model, to: Model, areas: Building[]): Visibility {
  const buildings = areas.filter((a) => !circleOverlapsRect(from, from.r, a) && !circleOverlapsRect(to, to.r, a));
  if (!lineBlocked(from, to, buildings)) {
    // centre-to-centre clear; check rim lines to decide full vs partial
    const fs = samplePoints(from, to);
    const ts = samplePoints(to, from);
    const allClear = ts.every((t) => !lineBlocked(fs[0], t, buildings));
    return allClear ? 'full' : 'partial';
  }
  const fs = samplePoints(from, to);
  const ts = samplePoints(to, from);
  for (const f of fs) for (const t of ts) if (!lineBlocked(f, t, buildings)) return 'partial';
  return 'none';
}

// ---------- Pathfinding around buildings (visibility graph + Dijkstra) ----------

const EPS = 0.02;

/** Shortest path for a base of radius r from a to b avoiding buildings. Returns path + length, or null. */
export function shortestPath(
  a: Pt,
  b: Pt,
  r: number,
  buildings: Rect[],
  board: { width: number; height: number },
): { path: Pt[]; length: number } | null {
  const obstacles = buildings.map((bd) => inflate(bd, r));
  if (obstacles.some((o) => pointInRect(b, o))) return null;
  if (!lineBlocked(a, b, obstacles)) return { path: [a, b], length: dist(a, b) };

  const nodes: Pt[] = [a, b];
  for (const o of obstacles) {
    const corners = [
      { x: o.x - EPS, y: o.y - EPS },
      { x: o.x + o.w + EPS, y: o.y - EPS },
      { x: o.x - EPS, y: o.y + o.h + EPS },
      { x: o.x + o.w + EPS, y: o.y + o.h + EPS },
    ];
    for (const c of corners) {
      if (c.x < r || c.y < r || c.x > board.width - r || c.y > board.height - r) continue;
      if (obstacles.some((o2) => pointInRect(c, o2))) continue;
      nodes.push(c);
    }
  }
  const n = nodes.length;
  const best = new Array<number>(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const done = new Array<boolean>(n).fill(false);
  best[0] = 0;
  for (let iter = 0; iter < n; iter++) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && (u === -1 || best[i] < best[u])) u = i;
    if (u === -1 || best[u] === Infinity) break;
    if (u === 1) break;
    done[u] = true;
    for (let v = 0; v < n; v++) {
      if (done[v] || v === u) continue;
      const w = dist(nodes[u], nodes[v]);
      if (best[u] + w >= best[v]) continue;
      if (lineBlocked(nodes[u], nodes[v], obstacles)) continue;
      best[v] = best[u] + w;
      prev[v] = u;
    }
  }
  if (best[1] === Infinity) return null;
  const path: Pt[] = [];
  for (let at = 1; at !== -1; at = prev[at]) path.unshift(nodes[at]);
  return { path, length: best[1] };
}

/** The point reached after travelling `len` inches along a polyline. */
export function pointAlongPath(path: Pt[], len: number): Pt {
  let left = len;
  for (let i = 1; i < path.length; i++) {
    const seg = dist(path[i - 1], path[i]);
    if (seg >= left) {
      const t = seg === 0 ? 0 : left / seg;
      return { x: path[i - 1].x + (path[i].x - path[i - 1].x) * t, y: path[i - 1].y + (path[i].y - path[i - 1].y) * t };
    }
    left -= seg;
  }
  return path[path.length - 1];
}
