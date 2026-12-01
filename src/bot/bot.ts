// A rules-based ("utility") bot. It never cheats: it only calls the same engine actions a human
// can, one at a time, so the UI can animate each step. Each call to botStep() picks the single
// best next action for the bot's player, or returns null if it's not the bot's decision.

import { expectedDamage, hasKw } from '../engine/combat';
import {
  alive, allDeployed, canEnterRuins, charge, chargeBlockedReason, chargeTargets, confirmMove,
  deployUnit, endPhase, enemiesOf, engagedWith, fight, fightTargets, fightableUnits, inTerrain, isDestroyed,
  isEngaged, moveAllowance, moveModels, movePath, moveOptions, objectiveControl, shoot, shootBlockedReason,
  shootingGroups, skipFight, startMove, unitDistance, validTargets, type Result,
} from '../engine/game';
import { dist, type Pt } from '../engine/geometry';
import type { GameState, PlayerId, UnitState, Weapon } from '../engine/types';

export interface BotAction {
  state: GameState;
  label: string;
}

const okState = (r: Result): GameState | null => (r.ok ? r.state : null);

/** The next bot action, or null if the bot has nothing to decide right now. */
export function botStep(s: GameState, me: PlayerId): BotAction | null {
  switch (s.phase) {
    case 'deployment':
      return deployStep(s, me);
    case 'gameOver':
      return null;
    case 'fight':
      return fightStep(s, me);
    default:
      if (s.activePlayer !== me) return null;
      if (s.phase === 'command') return end(s, 'Command phase done');
      if (s.phase === 'movement') return movementStep(s, me);
      if (s.phase === 'shooting') return shootingStep(s, me);
      if (s.phase === 'charge') return chargeStep(s, me);
      return null;
  }
}

function end(s: GameState, label: string): BotAction | null {
  const st = okState(endPhase(s));
  return st ? { state: st, label } : null;
}

// ================================================================ unit evaluation

/** A generic "average" enemy for judging how good a unit is at shooting vs fighting. */
function dummyTarget(): UnitState {
  return {
    id: 'dummy', owner: 0, startingModels: 5, deployed: true,
    def: { id: 'd', name: 'd', keywords: ['Infantry'], move: 6, toughness: 4, save: 3, wounds: 2, leadership: 6, oc: 2, models: [] },
    models: Array.from({ length: 5 }, (_, i) => ({ id: `d${i}`, name: 'd', x: 0, y: 0, r: 0.6, wounds: 2, maxWounds: 2, weapons: [], alive: true })),
    moved: false, advanced: false, fellBack: false, remainedStationary: true, shot: false, chargeAttempted: false,
    charged: false, fought: false, battleShocked: false,
  };
}
const DUMMY = dummyTarget();

function bestMelee(weapons: Weapon[], target: UnitState): Weapon | null {
  const melee = weapons.filter((w) => w.type === 'melee');
  if (!melee.length) return null;
  return melee.reduce((a, b) => (expectedDamage(b, 1, target) > expectedDamage(a, 1, target) ? b : a));
}

export function meleeDamage(u: UnitState, target: UnitState): number {
  let total = 0;
  for (const m of alive(u)) {
    const w = bestMelee(m.weapons, target);
    if (w) total += expectedDamage(w, 1, target);
  }
  return total;
}

function rangedDamage(u: UnitState, target: UnitState): number {
  let total = 0;
  for (const m of alive(u)) for (const w of m.weapons) if (w.type === 'ranged' && !hasKw(w, 'pistol')) total += expectedDamage(w, 1, target);
  return total;
}

type Role = 'melee' | 'shooter';
function role(u: UnitState): Role {
  // shooting works every turn; melee only once you get there, so it has to be clearly better
  return meleeDamage(u, DUMMY) > rangedDamage(u, DUMMY) * 2.5 ? 'melee' : 'shooter';
}

function maxRange(u: UnitState): number {
  return Math.max(0, ...alive(u).flatMap((m) => m.weapons.filter((w) => w.type === 'ranged').map((w) => w.range)));
}

const centroid = (u: UnitState): Pt => {
  const ms = alive(u);
  return { x: ms.reduce((a, m) => a + m.x, 0) / ms.length, y: ms.reduce((a, m) => a + m.y, 0) / ms.length };
};

const remainingWounds = (u: UnitState) => alive(u).reduce((a, m) => a + m.wounds, 0);

/** Rough value of killing a unit: how much damage it can deal, plus objective control. */
function unitValue(u: UnitState): number {
  return 1 + (meleeDamage(u, DUMMY) + rangedDamage(u, DUMMY)) * 0.5 + u.def.oc * alive(u).length * 0.3;
}

function nearestEnemy(s: GameState, u: UnitState): { e: UnitState; d: number } | null {
  let best: { e: UnitState; d: number } | null = null;
  for (const e of enemiesOf(s, u.owner)) {
    const d = unitDistance(u, e);
    if (!best || d < best.d) best = { e, d };
  }
  return best;
}

/** Chance that 2D6 rolls at least n. */
function p2d6(n: number): number {
  if (n <= 2) return 1;
  if (n > 12) return 0;
  let ok = 0;
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) if (a + b >= n) ok++;
  return ok / 36;
}

// ================================================================ deployment

function deployStep(s: GameState, me: PlayerId): BotAction | null {
  if (s.deployingPlayer !== me) return null;
  const todo = s.units.filter((u) => u.owner === me && !u.deployed);
  if (!todo.length || allDeployed(s)) return null;
  // deploy the biggest threats / slowest units first
  const u = todo.sort((a, b) => unitValue(b) - unitValue(a))[0];
  const idx = s.units.filter((x) => x.owner === me).indexOf(u);
  const n = s.units.filter((x) => x.owner === me).length;
  const z = s.map.deployZones[me];
  const enemyZone = s.map.deployZones[me === 0 ? 1 : 0];
  const towardEnemy = (p: Pt) => -Math.abs(p.y - (enemyZone.y + enemyZone.h / 2)); // higher = closer
  const laneX = z.x + ((idx + 0.5) / n) * z.w;
  const r = role(u);

  let best: { st: GameState; score: number } | null = null;
  for (let x = z.x + 2; x <= z.x + z.w - 2; x += 2.5) {
    for (let y = z.y + 1.5; y <= z.y + z.h - 1.5; y += 1.5) {
      const st = okState(deployUnit(s, u.id, x, y));
      if (!st) continue;
      const placed = st.units.find((x2) => x2.id === u.id)!;
      const c = centroid(placed);
      let score = -Math.abs(c.x - laneX) * 0.6;
      score += towardEnemy(c) * (r === 'melee' || u.def.move >= 10 ? 1.0 : 0.25);
      if (canEnterRuins(u) && r === 'shooter' && inTerrain(st, placed)) score += 6;
      if (!best || score > best.score) best = { st, score };
    }
  }
  if (!best) return null;
  return { state: best.st, label: `Deploys ${u.def.name}` };
}

// ================================================================ movement

/** Where a unit wants to go this turn, and whether it should stay put. */
function movementGoal(s: GameState, u: UnitState): { goal: Pt; reason: string; wantsRuins: boolean } | null {
  const me = u.owner;
  const c = centroid(u);
  const r = role(u);
  const ne = nearestEnemy(s, u);
  const control = objectiveControl(s);

  // melee units go for the nearest enemy if one is reasonably close
  if (r === 'melee' && ne && ne.d <= u.def.move * 2 + 12) {
    return { goal: centroid(ne.e), reason: `heads for ${ne.e.def.name}`, wantsRuins: false };
  }

  const onObjective = s.map.objectives.find((o) => alive(u).some((m) => dist(m, o) - m.r - 0.79 <= 3));
  if (onObjective) {
    const ctl = control.find((x) => x.id === onObjective.id)!;
    // keep holding it unless we're winning it comfortably and are a melee unit with work to do
    if (ctl.owner !== me || r === 'shooter' || ctl.oc[me] - ctl.oc[me === 0 ? 1 : 0] < u.def.oc * alive(u).length + 2) return null;
  }

  // otherwise head for the most attractive objective we don't hold
  const targets = s.map.objectives
    .map((o) => {
      const ctl = control.find((x) => x.id === o.id)!;
      let score = -dist(c, o);
      if (ctl.owner === me) score -= 30; // already ours
      else if (ctl.owner === null) score += 6; // free for the taking
      return { o, score };
    })
    .sort((a, b) => b.score - a.score);
  const longRange = maxRange(u) >= 30;
  if (longRange && r === 'shooter' && u.def.move <= 6) {
    // heavy weapons: get into a ruin with a view, don't wander off
    if (canEnterRuins(u) && !inTerrain(s, u)) {
      const ruin = s.map.buildings
        .map((b) => ({ b, d: dist(c, { x: b.x + b.w / 2, y: b.y + b.h / 2 }) }))
        .filter((x) => x.d <= u.def.move + 3)
        .sort((a, b) => a.d - b.d)[0];
      if (ruin) return { goal: { x: ruin.b.x + ruin.b.w / 2, y: ruin.b.y + ruin.b.h / 2 }, reason: `moves into ${ruin.b.name}`, wantsRuins: true };
    }
    if (targets[0] && dist(c, targets[0].o) > 14) return null;
  }
  if (!targets[0] || targets[0].score < -40) return null;
  return { goal: targets[0].o, reason: `moves toward objective ${targets[0].o.id}`, wantsRuins: canEnterRuins(u) && r === 'shooter' };
}

/** Try a spread of directions and distances toward the goal; return the best legal translation. */
function bestTranslation(s: GameState, u: UnitState, goal: Pt, wantsRuins: boolean): GameState | null {
  const c = centroid(u);
  const allow = moveAllowance(u);
  const maxR = Math.max(...alive(u).map((m) => m.r));
  // head along the real path (vehicles go around ruins)
  const path = movePath(s, u, c, goal, maxR);
  const via = path && path.path.length > 1 ? path.path[1] : goal;
  const baseAng = Math.atan2(via.y - c.y, via.x - c.x);
  const toGoal = dist(c, goal);
  let best: { st: GameState; score: number } | null = null;
  for (const off of [0, 20, -20, 45, -45, 70, -70, 100, -100]) {
    const a = baseAng + (off * Math.PI) / 180;
    for (const frac of [1, 0.8, 0.6, 0.4, 0.2]) {
      const step = Math.min(allow * frac, Math.max(0, toGoal - 0.5));
      if (step < 0.3) continue;
      const dx = Math.cos(a) * step, dy = Math.sin(a) * step;
      const st = okState(moveModels(s, u.id, alive(u).map((m) => ({ id: m.id, x: m.x + dx, y: m.y + dy }))));
      if (!st) continue;
      const moved = st.units.find((x) => x.id === u.id)!;
      let score = -dist(centroid(moved), goal);
      if (wantsRuins && inTerrain(st, moved)) score += 4;
      if (!best || score > best.score) best = { st, score };
      break; // the longest legal step in this direction is enough
    }
  }
  if (!best || best.score <= -toGoal + 0.2) return null; // no real progress
  return best.st;
}

function movementStep(s: GameState, me: PlayerId): BotAction | null {
  for (const u of s.units) {
    if (u.owner !== me || isDestroyed(u) || u.moved || !u.deployed) continue;
    const opts = moveOptions(s, u);
    if (!opts.length) continue;

    if (opts.includes('fallBack')) {
      // fall back only if we're a shooter losing a fight we don't want
      const foes = engagedWith(s, u);
      const theirs = foes.reduce((a, f) => a + meleeDamage(f, u), 0);
      const ours = foes.reduce((a, f) => a + meleeDamage(u, f), 0);
      if (role(u) === 'melee' || ours >= theirs) continue; // stay and fight
      const started = okState(startMove(s, u.id, 'fallBack'));
      if (!started) continue;
      const su = started.units.find((x) => x.id === u.id)!;
      const away = centroid(su);
      const fc = centroid(foes[0]);
      const goal = { x: away.x + (away.x - fc.x) * 3, y: away.y + (away.y - fc.y) * 3 };
      const moved = bestTranslation(started, su, goal, false);
      const done = moved && okState(confirmMove(moved, u.id));
      if (done) return { state: done, label: `${u.def.name} falls back` };
      continue;
    }

    const plan = movementGoal(s, u);
    if (!plan) {
      // hold position: a zero-distance move marks the unit as done (and stationary)
      const st = okState(startMove(s, u.id, 'normal'));
      const done = st && okState(confirmMove(st, u.id));
      if (done) return { state: done, label: `${u.def.name} holds position` };
      continue;
    }
    const c = centroid(u);
    const far = dist(c, plan.goal);
    const ne = nearestEnemy(s, u);
    const r = role(u);
    let mode: 'normal' | 'advance' = 'normal';
    if (r === 'melee') {
      // advancing rules out charging, so only advance if a charge next phase is hopeless anyway
      if (ne && ne.d > u.def.move + 10 && far > u.def.move) mode = 'advance';
    } else if (far > u.def.move + 1 && (!ne || ne.d > maxRange(u) + u.def.move || alive(u).every((m) => m.weapons.every((w) => w.type !== 'ranged' || hasKw(w, 'assault'))))) {
      mode = 'advance';
    }
    const started = okState(startMove(s, u.id, mode));
    if (!started) continue;
    const su = started.units.find((x) => x.id === u.id)!;
    const moved = bestTranslation(started, su, plan.goal, plan.wantsRuins) ?? started;
    const done = okState(confirmMove(moved, u.id)) ?? okState(confirmMove(started, u.id));
    if (done) return { state: done, label: `${u.def.name} ${plan.reason}${mode === 'advance' ? ' (advancing)' : ''}` };
  }
  return end(s, 'Movement done');
}

// ================================================================ shooting

function shootingStep(s: GameState, me: PlayerId): BotAction | null {
  // biggest guns first
  const shooters = s.units
    .filter((u) => u.owner === me && !shootBlockedReason(s, u))
    .sort((a, b) => maxRange(b) - maxRange(a));
  for (const u of shooters) {
    const assignments: Record<string, string> = {};
    const planned = new Map<string, number>(); // target id -> damage already allocated
    for (const g of shootingGroups(s, u)) {
      let best: { id: string; score: number } | null = null;
      for (const t of validTargets(s, u, g)) {
        const target = s.units.find((x) => x.id === t.unitId)!;
        const left = Math.max(0, remainingWounds(target) - (planned.get(target.id) ?? 0));
        if (left <= 0) continue;
        const ed = expectedDamage(g.weapon, t.firers.length, target, t.cover);
        const useful = Math.min(ed, left);
        let score = useful * (unitValue(target) / Math.max(1, remainingWounds(target)));
        if (ed >= left * 0.8) score *= 1.5; // likely to finish the unit
        if (!best || score > best.score) best = { id: target.id, score };
      }
      if (best && best.score > 0.05) {
        assignments[g.key] = best.id;
        const target = s.units.find((x) => x.id === best!.id)!;
        planned.set(best.id, (planned.get(best.id) ?? 0) + expectedDamage(g.weapon, g.modelIds.length, target));
      }
    }
    if (!Object.keys(assignments).length) continue;
    const st = okState(shoot(s, u.id, assignments));
    if (st) {
      const names = [...new Set(Object.values(assignments))].map((id) => s.units.find((x) => x.id === id)!.def.name);
      return { state: st, label: `${u.def.name} shoots at ${names.join(' and ')}` };
    }
  }
  return end(s, 'Shooting done');
}

// ================================================================ charges

function chargeStep(s: GameState, me: PlayerId): BotAction | null {
  for (const u of s.units) {
    if (u.owner !== me || chargeBlockedReason(s, u)) continue;
    let best: { t: UnitState; score: number } | null = null;
    for (const t of chargeTargets(s, u)) {
      const need = Math.ceil(unitDistance(u, t) - 1);
      const p = p2d6(need);
      const dmg = Math.min(meleeDamage(u, t), remainingWounds(t));
      const counter = meleeDamage(t, u);
      const score = p * (dmg * (unitValue(t) / Math.max(1, remainingWounds(t))) - counter * 0.3);
      if (!best || score > best.score) best = { t, score };
    }
    const r = role(u);
    const threshold = r === 'melee' ? 0.3 : 1.5;
    if (!best || best.score < threshold || p2d6(Math.ceil(unitDistance(u, best.t) - 1)) < 0.25) continue;
    const st = okState(charge(s, u.id, best.t.id));
    if (st) {
      const okCharge = st.units.find((x) => x.id === u.id)!.charged;
      return { state: st, label: `${u.def.name} charges ${best.t.def.name}${okCharge ? '' : ' (failed)'}` };
    }
  }
  return end(s, 'Charges done');
}

// ================================================================ fights

function fightStep(s: GameState, me: PlayerId): BotAction | null {
  if (!s.fight) return null;
  if (s.fight.step === 'done') return s.activePlayer === me ? end(s, 'Fight phase done') : null;
  if (s.fight.chooser !== me) return null;
  const units = fightableUnits(s).filter((u) => u.owner === me);
  if (!units.length) return null;
  // fight with the unit that will do the most damage first
  let best: { u: UnitState; t: UnitState | null; score: number } | null = null;
  for (const u of units) {
    const ts = fightTargets(s, u);
    if (!ts.length) {
      if (!best) best = { u, t: null, score: -1 };
      continue;
    }
    for (const t of ts) {
      const score = Math.min(meleeDamage(u, t), remainingWounds(t)) * (unitValue(t) / Math.max(1, remainingWounds(t))) +
        (isEngaged(s, u) && engagedWith(s, u).some((e) => e.id === t.id) ? 1 : 0);
      if (!best || score > best.score) best = { u, t, score };
    }
  }
  if (!best) return null;
  if (!best.t) {
    const st = okState(skipFight(s, best.u.id));
    return st ? { state: st, label: `${best.u.def.name} has no one to fight` } : null;
  }
  const st = okState(fight(s, best.u.id, best.t.id));
  return st ? { state: st, label: `${best.u.def.name} fights ${best.t.def.name}` } : null;
}

// exported for tests
export const _internal = { role, p2d6 };
