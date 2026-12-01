import { expectedDamage, hasKw, resolveAttacks, type AttackContext, type FiringModel } from './combat';
import {
  BASE_CONTACT, ENGAGEMENT_RANGE, circleOverlapsRect, dist, edgeDist, inflate, pointInRect, shortestPath, visibility, type Pt,
} from './geometry';
import { Dice } from './rng';
import type {
  ArmyDef, AttackEvent, DiceGroup, DieRoll, GameState, MapDef, Model, Phase, PlayerId, UnitDef, UnitState, Weapon,
} from './types';

export type Result = { ok: true; state: GameState } | { ok: false; error: string };
const ok = (state: GameState): Result => ({ ok: true, state });
const fail = (error: string): Result => ({ ok: false, error });

export const other = (p: PlayerId): PlayerId => (p === 0 ? 1 : 0);
export const alive = (u: UnitState) => u.models.filter((m) => m.alive);
export const isDestroyed = (u: UnitState) => alive(u).length === 0;
export const getUnit = (s: GameState, id: string) => s.units.find((u) => u.id === id)!;
export const enemiesOf = (s: GameState, p: PlayerId) => s.units.filter((u) => u.owner !== p && u.deployed && !isDestroyed(u));
export const isVehicleOrMonster = (u: UnitState) => u.def.keywords.includes('Vehicle') || u.def.keywords.includes('Monster');
export const isCharacter = (u: UnitState) => u.def.keywords.includes('Character');
export const canFly = (u: UnitState) => u.def.keywords.includes('Fly');
export const PHASES: Phase[] = ['command', 'movement', 'shooting', 'charge', 'fight'];
const OBJECTIVE_RADIUS = 0.79; // 40mm marker
const OBJECTIVE_RANGE = 3;
const CHARGE_RANGE = 12;
export const HIDDEN_RANGE = 15;
const PILE_IN = 3;
const EPS = 1e-6;

function clone(s: GameState): GameState {
  return structuredClone(s);
}

function addLog(s: GameState, text: string, player?: PlayerId, dice?: DiceGroup[], diceTitle?: string) {
  s.log.push({ id: s.nextLogId++, player, text, dice });
  if (s.log.length > 300) s.log.shift();
  if (dice && dice.length) s.lastDice = { title: diceTitle ?? text, groups: dice };
}

function weaponStyle(w: Weapon): AttackEvent['style'] {
  if (w.type === 'melee') return 'melee';
  if (hasKw(w, 'torrent')) return 'flame';
  if (hasKw(w, 'blast')) return 'blast';
  if (w.strength >= 9) return 'beam';
  return 'bolt';
}

function pushAttackEvent(s: GameState, w: Weapon, firers: Model[], target: UnitState, before: Set<string>, attacks: number) {
  s.events.push({
    id: s.nextEventId++,
    kind: w.type,
    style: weaponStyle(w),
    attacks,
    from: firers.map((m) => ({ id: m.id, x: m.x, y: m.y })),
    targets: target.models.filter((m) => before.has(m.id)).map((m) => ({ id: m.id, x: m.x, y: m.y, r: m.r })),
    slain: target.models.filter((m) => before.has(m.id) && !m.alive).map((m) => m.id),
  });
}

function withDice<T>(s: GameState, f: (d: Dice) => T): T {
  const d = new Dice(s.rngState);
  const r = f(d);
  s.rngState = d.state;
  return r;
}

// ---------------------------------------------------------------- setup

/** A fresh, undeployed unit from its definition. */
export function unitFromDef(def: UnitDef, owner: PlayerId, uid: string): UnitState {
  const models: Model[] = [];
  def.models.forEach((md) => {
    for (let i = 0; i < md.count; i++) {
      const w = md.wounds ?? def.wounds;
      models.push({
        id: `${uid}-m${models.length}`, name: md.name, x: -100, y: -100, r: md.baseRadius,
        wounds: w, maxWounds: w, weapons: md.weapons, alive: true,
      });
    }
  });
  return {
    id: uid, owner, def, models, startingModels: models.length, deployed: false,
    moved: false, advanced: false, fellBack: false, remainedStationary: true, shot: false,
    chargeAttempted: false, charged: false, fought: false, battleShocked: false,
  };
}

export function createGame(armies: [ArmyDef, ArmyDef], map: MapDef, seed = Date.now() % 2147483647): GameState {
  const units: UnitState[] = [];
  armies.forEach((army, owner) => {
    army.units.forEach((def, ui) => units.push(unitFromDef(def, owner as PlayerId, `p${owner}-u${ui}`)));
  });
  const s: GameState = {
    map, armies, units, phase: 'deployment', activePlayer: 0, firstPlayer: 0, round: 0, maxRounds: 5,
    turnNumber: 0, cp: [0, 0], vp: [0, 0], log: [], nextLogId: 1, rngState: seed | 0, deployingPlayer: 1, moveOrigins: {},
    events: [], nextEventId: 1,
  };
  addLog(s, `Battle on ${map.name}: ${armies[0].faction} vs ${armies[1].faction}. Player 2 deploys first.`);
  return s;
}

// ---------------------------------------------------------------- spatial helpers

export function modelOverlaps(s: GameState, m: Pt & { r: number; id?: string }, ignore: Set<string>): boolean {
  for (const u of s.units) {
    if (!u.deployed) continue;
    for (const o of u.models) {
      if (!o.alive || o.id === m.id || ignore.has(o.id)) continue;
      if (dist(m, o) < m.r + o.r - 0.01) return true;
    }
  }
  return false;
}

export function inBuilding(s: GameState, p: Pt, r: number): boolean {
  return s.map.buildings.some((b) => pointInRect(p, inflate(b, r - 0.01)));
}

/** Infantry (and Beasts, Swarms, Fly) can move through ruins; Vehicles and Monsters can't enter them. */
export function canEnterRuins(u: UnitState): boolean {
  if (u.def.keywords.includes('Vehicle') || u.def.keywords.includes('Monster')) return false;
  return true;
}

/** Is this spot off-limits to this unit because of terrain? */
export function terrainBlocks(s: GameState, u: UnitState, p: Pt, r: number): boolean {
  return !canEnterRuins(u) && inBuilding(s, p, r);
}

/** Every model in the unit is at least partly within a terrain area. */
export function inTerrain(s: GameState, u: UnitState): boolean {
  const ms = alive(u);
  return ms.length > 0 && ms.every((m) => s.map.buildings.some((b) => circleOverlapsRect(m, m.r, b)));
}

const coverKeywords = (u: UnitState) => ['Infantry', 'Beast', 'Swarm'].some((k) => u.def.keywords.includes(k as never));

/** Hidden: Infantry/Beasts/Swarms in terrain that didn't shoot this or the previous player turn. */
export function isHidden(s: GameState, u: UnitState): boolean {
  if (!coverKeywords(u) || !inTerrain(s, u)) return false;
  return u.lastShotTurn === undefined || s.turnNumber - u.lastShotTurn > 1;
}

/** Benefit of cover from being in terrain (line-of-sight cover is worked out per shot). */
export function coverFromTerrain(s: GameState, u: UnitState): boolean {
  return coverKeywords(u) && inTerrain(s, u);
}

export function onBoard(s: GameState, p: Pt, r: number): boolean {
  return p.x >= r && p.y >= r && p.x <= s.map.width - r && p.y <= s.map.height - r;
}

/** Closest edge-to-edge distance between two units. */
export function unitDistance(a: UnitState, b: UnitState): number {
  let best = Infinity;
  for (const m of alive(a)) for (const n of alive(b)) best = Math.min(best, edgeDist(m, n));
  return best;
}

export function engagedWith(s: GameState, u: UnitState): UnitState[] {
  if (isDestroyed(u)) return [];
  return enemiesOf(s, u.owner).filter((e) => unitDistance(u, e) <= ENGAGEMENT_RANGE + EPS);
}
export const isEngaged = (s: GameState, u: UnitState) => engagedWith(s, u).length > 0;

export function coherencyBroken(u: UnitState): Model[] {
  const ms = alive(u);
  if (ms.length <= 1) return [];
  const need = ms.length >= 7 ? 2 : 1;
  return ms.filter((m) => ms.filter((o) => o !== m && edgeDist(m, o) <= 2 + EPS).length < need);
}

export function belowHalfStrength(u: UnitState): boolean {
  const ms = alive(u);
  if (u.startingModels === 1) return ms.length === 1 && ms[0].wounds < ms[0].maxWounds / 2;
  return ms.length < u.startingModels / 2;
}

/** Below starting strength: lost a model, or a lone model has lost wounds. */
export function belowStartingStrength(u: UnitState): boolean {
  const ms = alive(u);
  if (ms.length < u.startingModels) return true;
  return u.startingModels === 1 && ms.length === 1 && ms[0].wounds < ms[0].maxWounds;
}

/** How far the Contagion army rule reaches this battle round (0 if that army doesn't have it). */
export function contagionRange(s: GameState, p: PlayerId): number {
  const fx = s.armies[p].effects;
  if (!fx?.contagion) return 0;
  const base = s.round <= 1 ? 3 : s.round === 2 ? 6 : 9;
  return base + (fx.contagionBonus ?? 0);
}

/** Is this unit within contagion range of an enemy army that has the rule? */
export function inContagion(s: GameState, u: UnitState): boolean {
  const enemy = other(u.owner);
  const range = contagionRange(s, enemy);
  if (!range || isDestroyed(u)) return false;
  return s.units.some((e) => e.owner === enemy && e.deployed && !isDestroyed(e) && unitDistance(u, e) <= range + EPS);
}

/** Attack modifiers from detachments and army rules. */
function ruleContext(s: GameState, attacker: UnitState, target: UnitState, w: Weapon): Partial<AttackContext> {
  const fx = s.armies[attacker.owner].effects ?? {};
  const notes: string[] = [];
  const ctx: Partial<AttackContext> = { notes };
  if (fx.rerollHitOnes === 'all' || fx.rerollHitOnes === w.type) ctx.rerollHitOnes = true;
  if (fx.hitBonusBelowStartingStrength && belowStartingStrength(attacker)) {
    ctx.hitModifier = 1;
    notes.push('martyrs +1');
  }
  if (fx.torrentStrengthBonus && hasKw(w, 'torrent')) ctx.strengthBonus = fx.torrentStrengthBonus;
  if (fx.woundBonusOnCharge && w.type === 'melee' && attacker.charged) ctx.woundModifier = 1;
  if (fx.sustainedRanged && w.type === 'ranged') ctx.extraSustained = fx.sustainedRanged;
  if (inContagion(s, target)) ctx.toughnessMod = -1;
  return ctx;
}

export function objectiveControl(s: GameState): { id: number; oc: [number, number]; owner: PlayerId | null }[] {
  return s.map.objectives.map((o) => {
    const oc: [number, number] = [0, 0];
    for (const u of s.units) {
      if (!u.deployed || u.battleShocked) continue;
      for (const m of alive(u)) if (dist(m, o) - m.r - OBJECTIVE_RADIUS <= OBJECTIVE_RANGE + EPS) oc[u.owner] += u.def.oc;
    }
    const owner = oc[0] > oc[1] ? 0 : oc[1] > oc[0] ? 1 : null;
    return { id: o.id, oc, owner };
  });
}

// ---------------------------------------------------------------- deployment

function formation(n: number, r: number, cx: number, cy: number): Pt[] {
  const perRow = Math.min(5, n);
  const gap = 2 * r + 0.5;
  const rows = Math.ceil(n / perRow);
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / perRow);
    const col = i % perRow;
    const inRow = Math.min(perRow, n - row * perRow);
    pts.push({ x: cx + (col - (inRow - 1) / 2) * gap, y: cy + (row - (rows - 1) / 2) * gap });
  }
  return pts;
}

function inZone(s: GameState, p: PlayerId, pt: Pt, r: number): boolean {
  const z = s.map.deployZones[p];
  return pt.x - r >= z.x - EPS && pt.y - r >= z.y - EPS && pt.x + r <= z.x + z.w + EPS && pt.y + r <= z.y + z.h + EPS;
}

export function deployUnit(state: GameState, unitId: string, x: number, y: number): Result {
  if (state.phase !== 'deployment') return fail('Not in deployment.');
  const s = clone(state);
  const u = getUnit(s, unitId);
  if (u.owner !== s.deployingPlayer) return fail("It's not your turn to deploy.");
  if (u.deployed) return fail('Unit already deployed — drag its models to adjust.');
  const maxR = Math.max(...u.models.map((m) => m.r));
  const pts = formation(u.models.length, maxR, x, y);
  // shift formation into the deployment zone if it spills out
  const z = s.map.deployZones[u.owner];
  const minX = Math.min(...pts.map((p) => p.x)) - maxR, maxX = Math.max(...pts.map((p) => p.x)) + maxR;
  const minY = Math.min(...pts.map((p) => p.y)) - maxR, maxY = Math.max(...pts.map((p) => p.y)) + maxR;
  const dx = minX < z.x ? z.x - minX : maxX > z.x + z.w ? z.x + z.w - maxX : 0;
  const dy = minY < z.y ? z.y - minY : maxY > z.y + z.h ? z.y + z.h - maxY : 0;
  u.models.forEach((m, i) => { m.x = pts[i].x + dx; m.y = pts[i].y + dy; });
  for (const m of u.models) {
    if (!inZone(s, u.owner, m, m.r) || terrainBlocks(s, u, m, m.r) || modelOverlaps(s, m, new Set(u.models.map((x) => x.id))))
      return fail("Can't deploy there — models would overlap terrain, other units, or leave your zone.");
  }
  u.deployed = true;
  addLog(s, `Deployed ${u.def.name}.`, u.owner);
  const otherLeft = s.units.some((x) => x.owner !== u.owner && !x.deployed);
  if (otherLeft) s.deployingPlayer = other(u.owner);
  return ok(s);
}

export function allDeployed(s: GameState) {
  return s.units.every((u) => u.deployed);
}

// ---------------------------------------------------------------- moving models (shared validation)

export function moveAllowance(u: UnitState): number {
  return u.def.move + (u.moveMode === 'advance' ? u.advanceRoll ?? 0 : 0);
}

/** Path from origin for one model, honouring Fly. */
export function movePath(s: GameState, u: UnitState, from: Pt, to: Pt, r: number) {
  if (canFly(u) || canEnterRuins(u)) return { path: [from, to], length: dist(from, to) };
  return shortestPath(from, to, r, s.map.buildings, s.map);
}

/** Check a proposed new position for one model. Returns an error message or null. */
export function checkModelPosition(s: GameState, u: UnitState, m: Model, to: Pt, ignore: Set<string>): string | null {
  if (!onBoard(s, to, m.r)) return 'Off the board.';
  if (terrainBlocks(s, u, to, m.r)) return `${u.def.keywords.includes('Monster') ? 'Monsters' : 'Vehicles'} can't enter ruins.`;
  if (modelOverlaps(s, { ...to, r: m.r, id: m.id }, ignore)) return 'Overlaps another model.';
  if (s.phase === 'deployment') {
    if (!inZone(s, u.owner, to, m.r)) return 'Outside your deployment zone.';
    return null;
  }
  const origin = s.moveOrigins[m.id] ?? m;
  const p = movePath(s, u, origin, to, m.r);
  if (!p) return 'No path.';
  const allow = moveAllowance(u);
  if (p.length > allow + 0.01) return `Too far (${p.length.toFixed(1)}" / ${allow}").`;
  for (const e of enemiesOf(s, u.owner))
    for (const em of alive(e)) if (dist(to, em) - m.r - em.r <= ENGAGEMENT_RANGE) return 'Within engagement range of an enemy.';
  return null;
}

/** Move a set of models of one unit at once (used for drag in deployment & movement). */
export function moveModels(state: GameState, unitId: string, positions: { id: string; x: number; y: number }[]): Result {
  const s = clone(state);
  const u = getUnit(s, unitId);
  if (s.phase === 'deployment') {
    if (!u.deployed) return fail('Unit not deployed.');
  } else if (s.phase === 'movement') {
    if (u.owner !== s.activePlayer) return fail('Not your unit.');
    if (!u.moveMode || u.moved) return fail('Choose Move / Advance / Fall Back first.');
  } else return fail('You can only move models in the Movement phase.');

  const ignore = new Set(positions.map((p) => p.id));
  // apply all, then validate each against the others
  const prev = new Map(u.models.map((m) => [m.id, { x: m.x, y: m.y }]));
  for (const p of positions) {
    const m = u.models.find((x) => x.id === p.id)!;
    m.x = p.x; m.y = p.y;
  }
  for (const p of positions) {
    const m = u.models.find((x) => x.id === p.id)!;
    const others = new Set([...ignore].filter((id) => id !== m.id));
    // models in this batch must not overlap each other either
    for (const oid of others) {
      const o = u.models.find((x) => x.id === oid)!;
      if (dist(m, o) < m.r + o.r - 0.01) return fail('Models would overlap each other.');
    }
    const err = checkModelPosition(s, u, m, p, ignore);
    if (err) {
      for (const [id, pos] of prev) Object.assign(u.models.find((x) => x.id === id)!, pos);
      return fail(err);
    }
  }
  return ok(s);
}

// ---------------------------------------------------------------- turn & phase flow

export function startBattle(state: GameState): Result {
  if (!allDeployed(state)) return fail('Deploy every unit first.');
  const s = clone(state);
  s.round = 1;
  s.activePlayer = s.firstPlayer;
  addLog(s, '=== Battle round 1 ===');
  startTurn(s);
  return ok(s);
}

function startTurn(s: GameState) {
  s.phase = 'command';
  s.turnNumber += 1;
  s.moveOrigins = {};
  s.pendingCharge = undefined;
  s.fight = undefined;
  for (const u of s.units) {
    Object.assign(u, {
      moved: false, advanced: false, fellBack: false, remainedStationary: true, shot: false,
      chargeAttempted: false, charged: false, fought: false, advanceRoll: undefined, moveMode: undefined, chargeTargets: undefined,
    });
  }
  addLog(s, `Player ${s.activePlayer + 1}'s turn — Command phase.`, s.activePlayer);
  s.cp[0] += 1;
  s.cp[1] += 1;
  // battle-shock: clear then test
  const tests: DieRoll[] = [];
  const texts: string[] = [];
  withDice(s, (d) => {
    for (const u of s.units.filter((x) => x.owner === s.activePlayer && x.deployed && !isDestroyed(x))) {
      u.battleShocked = false;
      if (!belowHalfStrength(u)) continue;
      const a = d.d6(), b = d.d6();
      const pass = a + b >= u.def.leadership;
      tests.push({ value: a, success: pass }, { value: b, success: pass });
      if (!pass) u.battleShocked = true;
      texts.push(`${u.def.name}: ${a}+${b}=${a + b} vs ${u.def.leadership}+ → ${pass ? 'passed' : 'BATTLE-SHOCKED'}`);
    }
  });
  if (texts.length) addLog(s, `Battle-shock tests: ${texts.join('; ')}`, s.activePlayer, [{ label: 'Battle-shock (2D6)', dice: tests }]);
}

function scoreObjectives(s: GameState) {
  if (s.round < 2) return;
  const held = objectiveControl(s).filter((o) => o.owner === s.activePlayer).length;
  const vp = Math.min(15, held * 5);
  s.vp[s.activePlayer] += vp;
  addLog(s, `Player ${s.activePlayer + 1} holds ${held} objective(s): +${vp} VP.`, s.activePlayer);
}

function checkWipeout(s: GameState) {
  for (const p of [0, 1] as PlayerId[]) {
    if (s.units.filter((u) => u.owner === p).every(isDestroyed)) {
      s.phase = 'gameOver';
      s.winner = other(p);
      addLog(s, `Player ${p + 1}'s army has been wiped out! Player ${other(p) + 1} wins.`);
    }
  }
}

export function endPhase(state: GameState): Result {
  const s = clone(state);
  switch (s.phase) {
    case 'command':
      scoreObjectives(s);
      s.phase = 'movement';
      break;
    case 'movement': {
      // any unit left mid-move snaps back to where it started and counts as stationary
      for (const u of s.units.filter((x) => x.moveMode && !x.moved && x.owner === s.activePlayer)) {
        for (const m of u.models) Object.assign(m, s.moveOrigins[m.id] ?? {});
        u.moveMode = undefined;
        addLog(s, `${u.def.name}'s unconfirmed move was cancelled.`, u.owner);
      }
      s.phase = 'shooting';
      break;
    }
    case 'shooting':
      s.phase = 'charge';
      break;
    case 'charge':
      s.phase = 'fight';
      s.fight = { chooser: s.activePlayer, step: 'fightsFirst' };
      normalizeFight(s);
      break;
    case 'fight': {
      if (s.activePlayer === s.firstPlayer) {
        s.activePlayer = other(s.activePlayer);
      } else {
        s.round += 1;
        if (s.round > s.maxRounds) {
          s.phase = 'gameOver';
          s.winner = s.vp[0] > s.vp[1] ? 0 : s.vp[1] > s.vp[0] ? 1 : 'draw';
          addLog(s, `Game over! Final score ${s.vp[0]} – ${s.vp[1]}.`);
          return ok(s);
        }
        s.activePlayer = s.firstPlayer;
        addLog(s, `=== Battle round ${s.round} ===`);
      }
      startTurn(s);
      return ok(s);
    }
    default:
      return fail('Nothing to end.');
  }
  addLog(s, `${s.phase[0].toUpperCase()}${s.phase.slice(1)} phase.`, s.activePlayer);
  return ok(s);
}

// ---------------------------------------------------------------- movement phase

export function moveOptions(s: GameState, u: UnitState): ('normal' | 'advance' | 'fallBack')[] {
  if (s.phase !== 'movement' || u.owner !== s.activePlayer || u.moved || u.moveMode || isDestroyed(u)) return [];
  return isEngaged(s, u) ? ['fallBack'] : ['normal', 'advance'];
}

export function startMove(state: GameState, unitId: string, mode: 'normal' | 'advance' | 'fallBack'): Result {
  const s = clone(state);
  const u = getUnit(s, unitId);
  if (!moveOptions(s, u).includes(mode)) return fail('That unit cannot make that move now.');
  const busy = s.units.find((x) => x.moveMode && !x.moved && x.owner === s.activePlayer);
  if (busy) return fail(`Finish moving ${busy.def.name} first.`);
  u.moveMode = mode;
  for (const m of alive(u)) s.moveOrigins[m.id] = { x: m.x, y: m.y };
  if (mode === 'advance') {
    const r = withDice(s, (d) => d.d6());
    u.advanceRoll = r;
    addLog(s, `${u.def.name} advances: rolled ${r} → may move ${u.def.move + r}".`, u.owner,
      [{ label: 'Advance (D6)', dice: [{ value: r, success: true }] }]);
  } else {
    addLog(s, `${u.def.name} ${mode === 'fallBack' ? 'falls back' : 'moves'} (up to ${u.def.move}").`, u.owner);
  }
  return ok(s);
}

export function confirmMove(state: GameState, unitId: string): Result {
  const s = clone(state);
  const u = getUnit(s, unitId);
  if (!u.moveMode || u.moved) return fail('Unit is not moving.');
  // a unit split up by casualties may already be out of coherency: it just must not get worse
  const atOrigin = structuredClone(u);
  for (const m of atOrigin.models) Object.assign(m, s.moveOrigins[m.id] ?? {});
  if (coherencyBroken(u).length > coherencyBroken(atOrigin).length)
    return fail('Unit is out of coherency (each model must be within 2" of another; 2 others for units of 7+).');
  if (u.moveMode === 'fallBack' && isEngaged(s, u)) return fail('Falling back units must end outside engagement range.');
  u.moved = true;
  u.remainedStationary = !alive(u).some((m) => {
    const o = s.moveOrigins[m.id];
    return o && dist(o, m) > 0.01;
  });
  u.advanced = u.moveMode === 'advance';
  u.fellBack = u.moveMode === 'fallBack';
  return ok(s);
}

export function cancelMove(state: GameState, unitId: string): Result {
  const s = clone(state);
  const u = getUnit(s, unitId);
  if (!u.moveMode || u.moved) return fail('Unit is not moving.');
  for (const m of u.models) {
    const o = s.moveOrigins[m.id];
    if (o) { m.x = o.x; m.y = o.y; }
  }
  // advancing is a commitment once rolled — keep the roll but allow repositioning from the start
  if (u.moveMode !== 'advance') u.moveMode = undefined;
  return ok(s);
}

// ---------------------------------------------------------------- shooting phase

export interface WeaponGroup {
  key: string;
  weapon: Weapon;
  modelIds: string[];
}

export function shootBlockedReason(s: GameState, u: UnitState): string | null {
  if (s.phase !== 'shooting') return 'Not the shooting phase.';
  if (u.owner !== s.activePlayer) return 'Not your unit.';
  if (isDestroyed(u)) return 'Destroyed.';
  if (u.shot) return 'Already shot this phase.';
  if (u.fellBack) return 'Fell back this turn.';
  if (shootingGroups(s, u).length === 0) return 'No weapons that can fire.';
  return null;
}

export function shootingGroups(s: GameState, u: UnitState): WeaponGroup[] {
  const engaged = isEngaged(s, u);
  const big = isVehicleOrMonster(u);
  const groups = new Map<string, WeaponGroup>();
  for (const m of alive(u)) {
    const rangedW = m.weapons.filter((w) => w.type === 'ranged');
    const hasNonPistol = rangedW.some((w) => !hasKw(w, 'pistol'));
    for (const w of rangedW) {
      const pistol = hasKw(w, 'pistol');
      if (u.advanced && !hasKw(w, 'assault') && !s.armies[u.owner].effects?.rangedAssault) continue;
      if (!big) {
        if (engaged && !pistol) continue;
        if (!engaged && pistol && hasNonPistol) continue;
      }
      const g = groups.get(w.name) ?? { key: w.name, weapon: w, modelIds: [] };
      g.modelIds.push(m.id);
      groups.set(w.name, g);
    }
  }
  return [...groups.values()];
}

interface TargetInfo {
  unitId: string;
  firers: FiringModel[];
  cover: boolean;
}

export function targetInfo(s: GameState, u: UnitState, g: WeaponGroup, target: UnitState): TargetInfo | null {
  if (target.owner === u.owner || isDestroyed(target) || !target.deployed) return null;
  const engaged = engagedWith(s, u);
  if (engaged.length && !isVehicleOrMonster(u) && !engaged.some((e) => e.id === target.id)) return null;
  // can't shoot into a combat your own side is part of (unless you're the one in it)
  if (!engaged.some((e) => e.id === target.id)) {
    const friendsEngaged = s.units.some((f) => f.owner === u.owner && f.id !== u.id && engagedWith(s, f).some((e) => e.id === target.id));
    if (friendsEngaged) return null;
  }
  const tModels = alive(target);
  const firers: FiringModel[] = [];
  const fullyVisible = new Set<string>();
  const hidden = isHidden(s, target);
  for (const id of g.modelIds) {
    const m = u.models.find((x) => x.id === id)!;
    if (!m.alive) continue;
    let inRange = false, half = false;
    for (const t of tModels) {
      const v = visibility(m, t, s.map.buildings);
      if (v === 'none') continue;
      if (v === 'full') fullyVisible.add(t.id);
      const d = edgeDist(m, t);
      if (hidden && d > HIDDEN_RANGE + EPS) continue; // hidden units can't be shot from beyond 15"
      if (d <= g.weapon.range + EPS) inRange = true;
      if (d <= g.weapon.range / 2 + EPS) half = true;
    }
    if (inRange) firers.push({ model: m, halfRange: half });
  }
  if (!firers.length) return null;
  // benefit of cover: in terrain (Infantry etc.), or sight partly blocked by terrain
  const obscured = tModels.filter((t) => !fullyVisible.has(t.id)).length;
  return { unitId: target.id, firers, cover: coverFromTerrain(s, target) || obscured > tModels.length / 2 };
}

export function validTargets(s: GameState, u: UnitState, g: WeaponGroup): TargetInfo[] {
  return enemiesOf(s, u.owner).map((e) => targetInfo(s, u, g, e)).filter((x): x is TargetInfo => !!x);
}

export function shoot(state: GameState, unitId: string, assignments: Record<string, string>): Result {
  const s = clone(state);
  const u = getUnit(s, unitId);
  const reason = shootBlockedReason(s, u);
  if (reason) return fail(reason);
  const groups = shootingGroups(s, u);
  const engaged = isEngaged(s, u);
  // compute all target info before any damage is dealt (attacks are simultaneous within a unit)
  const plans = groups
    .filter((g) => assignments[g.key])
    .map((g) => ({ g, target: getUnit(s, assignments[g.key]) }))
    .map((p) => ({ ...p, info: targetInfo(s, u, p.g, p.target) }));
  if (!plans.length) return fail('Assign at least one weapon to a target.');
  for (const p of plans) if (!p.info) return fail(`${p.g.weapon.name} cannot target ${p.target.def.name}.`);
  const allDice: DiceGroup[] = [];
  s.events = [];
  for (const p of plans) {
    if (isDestroyed(p.target)) {
      addLog(s, `${p.g.weapon.name}: ${p.target.def.name} already destroyed — shots lost.`, u.owner);
      continue;
    }
    const firers = p.info!.firers.filter((f) => f.model.alive);
    const before = new Set(alive(p.target).map((m) => m.id));
    const rules = ruleContext(s, u, p.target, p.g.weapon);
    const res = withDice(s, (d) =>
      resolveAttacks(p.g.weapon, firers, p.target, {
        ...rules,
        cover: p.info!.cover,
        remainedStationary: u.remainedStationary,
        hitModifier: (engaged && isVehicleOrMonster(u) && !hasKw(p.g.weapon, 'pistol') ? -1 : 0) + (rules.hitModifier ?? 0),
      }, d),
    );
    pushAttackEvent(s, p.g.weapon, firers.map((f) => f.model), p.target, before, res.attacks);
    const groupsLabelled = res.dice.map((g) => ({ ...g, label: `${p.g.weapon.name} — ${g.label}` }));
    allDice.push(...groupsLabelled);
    addLog(s, `${u.def.name} fires ${firers.length}× ${p.g.weapon.name} at ${p.target.def.name}${p.info!.cover ? ' (in cover)' : ''}: ${res.summary}.`,
      u.owner, groupsLabelled);
    if (isDestroyed(p.target)) addLog(s, `${p.target.def.name} is destroyed!`, u.owner);
  }
  s.lastDice = { title: `${u.def.name} shooting`, groups: allDice };
  u.shot = true;
  u.lastShotTurn = s.turnNumber;
  checkWipeout(s);
  return ok(s);
}

// ---------------------------------------------------------------- charge phase

export function chargeBlockedReason(s: GameState, u: UnitState): string | null {
  if (s.phase !== 'charge') return 'Not the charge phase.';
  if (u.owner !== s.activePlayer) return 'Not your unit.';
  if (isDestroyed(u)) return 'Destroyed.';
  if (u.chargeAttempted) return 'Already attempted a charge.';
  if (u.advanced) return 'Advanced this turn.';
  if (u.fellBack) return 'Fell back this turn.';
  if (isEngaged(s, u)) return 'Already in engagement range.';
  if (chargeTargets(s, u).length === 0) return 'No enemies within 12".';
  return null;
}

export function chargeTargets(s: GameState, u: UnitState): UnitState[] {
  return enemiesOf(s, u.owner).filter((e) => unitDistance(u, e) <= CHARGE_RANGE + EPS);
}

/**
 * Automatically move a unit's models toward a target unit, up to maxDist each,
 * preferring base contact. Used for charge moves and pile-in / consolidate.
 */
function autoClose(
  s: GameState, u: UnitState, target: UnitState, maxDist: number, keepExisting: boolean,
): Map<string, Pt> {
  const result = new Map<string, Pt>();
  const unitIds = new Set(u.models.map((m) => m.id));
  const placed: (Pt & { r: number })[] = [];
  for (const x of s.units) {
    if (!x.deployed) continue;
    for (const m of alive(x)) if (!unitIds.has(m.id)) placed.push(m);
  }
  const tModels = alive(target);
  const otherEnemies = enemiesOf(s, u.owner).filter((e) => e.id !== target.id).flatMap(alive);
  const nearest = (m: Pt) => Math.min(...tModels.map((t) => dist(m, t) - t.r));
  const ms = [...alive(u)].sort((a, b) => nearest(a) - nearest(b));

  const legal = (m: Model, p: Pt) =>
    onBoard(s, p, m.r) && !terrainBlocks(s, u, p, m.r) &&
    !placed.some((o) => dist(p, o) < m.r + o.r - 0.01) &&
    !otherEnemies.some((o) => dist(p, o) - m.r - o.r <= ENGAGEMENT_RANGE);
  const pathLen = (m: Model, p: Pt) => movePath(s, u, m, p, m.r)?.length ?? Infinity;

  for (const m of ms) {
    const inContact = tModels.some((t) => edgeDist(m, t) <= BASE_CONTACT);
    if (keepExisting && inContact) {
      result.set(m.id, { x: m.x, y: m.y });
      placed.push({ x: m.x, y: m.y, r: m.r });
      continue;
    }
    const candidates: { p: Pt; cost: number }[] = [];
    for (const t of tModels) {
      for (const [extra, penalty] of [[0.02, 0], [0.7, 3]] as const) {
        const rad = m.r + t.r + extra;
        for (let a = 0; a < 360; a += 15) {
          const p = { x: t.x + Math.cos((a * Math.PI) / 180) * rad, y: t.y + Math.sin((a * Math.PI) / 180) * rad };
          const straight = dist(m, p);
          if (straight > maxDist + 0.01) continue;
          candidates.push({ p, cost: straight + penalty });
        }
      }
    }
    candidates.sort((a, b) => a.cost - b.cost);
    let chosen: Pt | null = null;
    for (const c of candidates) {
      if (!legal(m, c.p)) continue;
      if (pathLen(m, c.p) > maxDist + 0.01) continue;
      chosen = c.p;
      break;
    }
    if (!chosen) {
      // can't reach engagement: move straight toward the closest target model as far as legal
      const t = tModels.reduce((a, b) => (dist(m, a) < dist(m, b) ? a : b));
      const d = dist(m, t);
      const maxAlong = Math.min(maxDist, Math.max(0, d - m.r - t.r - 0.02));
      for (let f = 1; f >= 0; f -= 0.1) {
        const step = maxAlong * f;
        const p = { x: m.x + ((t.x - m.x) / d) * step, y: m.y + ((t.y - m.y) / d) * step };
        if (step === 0 || (legal(m, p) && pathLen(m, p) <= maxDist + 0.01)) { chosen = p; break; }
      }
    }
    const p = chosen ?? { x: m.x, y: m.y };
    // a model that ends closer to an enemy is the rule for pile-in; don't move away
    if (nearest(p) > nearest(m) + 0.01) {
      result.set(m.id, { x: m.x, y: m.y });
      placed.push({ x: m.x, y: m.y, r: m.r });
    } else {
      result.set(m.id, p);
      placed.push({ ...p, r: m.r });
    }
  }
  return result;
}

export function charge(state: GameState, unitId: string, targetId: string): Result {
  const s = clone(state);
  const u = getUnit(s, unitId);
  const reason = chargeBlockedReason(s, u);
  if (reason) return fail(reason);
  const target = getUnit(s, targetId);
  if (!chargeTargets(s, u).some((t) => t.id === targetId)) return fail('Target is not within 12".');
  u.chargeAttempted = true;
  const [a, b] = withDice(s, (d) => [d.d6(), d.d6()]);
  const roll = a + b;
  const needed = Math.max(0, unitDistance(u, target) - ENGAGEMENT_RANGE);
  const positions = autoClose(s, u, target, roll, false);
  const success = alive(u).some((m) => {
    const p = positions.get(m.id)!;
    return alive(target).some((t) => dist(p, t) - m.r - t.r <= ENGAGEMENT_RANGE + EPS);
  });
  const dice: DiceGroup[] = [{ label: `Charge (2D6, need ~${Math.ceil(needed)})`, dice: [{ value: a, success }, { value: b, success }] }];
  if (success) {
    for (const m of alive(u)) Object.assign(m, positions.get(m.id));
    u.charged = true;
    u.chargeTargets = [target.id];
    addLog(s, `${u.def.name} charges ${target.def.name}: rolled ${a}+${b}=${roll} — SUCCESS!`, u.owner, dice, 'Charge roll');
  } else {
    addLog(s, `${u.def.name} charges ${target.def.name}: rolled ${a}+${b}=${roll} (needed ${needed.toFixed(1)}") — failed.`, u.owner, dice, 'Charge roll');
  }
  return ok(s);
}

// ---------------------------------------------------------------- fight phase

export function canFight(s: GameState, u: UnitState): boolean {
  return !isDestroyed(u) && u.deployed && !u.fought && (u.charged || isEngaged(s, u));
}

function fightPool(s: GameState, p: PlayerId, step: 'fightsFirst' | 'remaining'): UnitState[] {
  return s.units.filter((u) => u.owner === p && canFight(s, u) && (step === 'remaining' || u.charged));
}

function normalizeFight(s: GameState) {
  const f = s.fight;
  if (!f) return;
  if (f.step === 'fightsFirst') {
    if (fightPool(s, s.activePlayer, 'fightsFirst').length) { f.chooser = s.activePlayer; return; }
    f.step = 'remaining';
    f.chooser = other(s.activePlayer);
  }
  if (f.step === 'remaining') {
    if (fightPool(s, f.chooser, 'remaining').length) return;
    f.chooser = other(f.chooser);
    if (fightPool(s, f.chooser, 'remaining').length) return;
    f.step = 'done';
  }
}

export function fightableUnits(s: GameState): UnitState[] {
  if (s.phase !== 'fight' || !s.fight || s.fight.step === 'done') return [];
  return fightPool(s, s.fight.chooser, s.fight.step);
}

/** Enemy units a fighting unit may pick (in engagement range, or reachable by its 3" pile-in). */
export function fightTargets(s: GameState, u: UnitState): UnitState[] {
  return enemiesOf(s, u.owner).filter((e) => unitDistance(u, e) <= ENGAGEMENT_RANGE + PILE_IN + EPS);
}

function modelCanFightTarget(u: UnitState, m: Model, target: UnitState): boolean {
  const tms = alive(target);
  if (tms.some((t) => edgeDist(m, t) <= ENGAGEMENT_RANGE + EPS)) return true;
  // base contact with a friendly model that is itself in base contact with the target
  return alive(u).some((f) => f !== m && edgeDist(m, f) <= BASE_CONTACT && tms.some((t) => edgeDist(f, t) <= BASE_CONTACT));
}

export function fight(state: GameState, unitId: string, targetId: string): Result {
  const s = clone(state);
  const u = getUnit(s, unitId);
  if (!fightableUnits(s).some((x) => x.id === unitId)) return fail("That unit can't fight right now.");
  const target = getUnit(s, targetId);
  if (!fightTargets(s, u).some((t) => t.id === targetId)) return fail('Target is not close enough to fight.');

  // pile in
  for (const [id, p] of autoClose(s, u, target, PILE_IN, true)) Object.assign(u.models.find((m) => m.id === id)!, p);

  const attackers = alive(u).filter((m) => modelCanFightTarget(u, m, target));
  if (!attackers.length) {
    u.fought = true;
    addLog(s, `${u.def.name} piles in but can't reach ${target.def.name}.`, u.owner);
  } else {
    // each model uses its best melee weapon against this target
    const groups = new Map<string, { w: Weapon; ms: Model[] }>();
    for (const m of attackers) {
      const melee = m.weapons.filter((w) => w.type === 'melee');
      if (!melee.length) continue;
      const best = melee.reduce((a, b) => (expectedDamage(b, 1, target) > expectedDamage(a, 1, target) ? b : a));
      const g = groups.get(best.name) ?? { w: best, ms: [] };
      g.ms.push(m);
      groups.set(best.name, g);
    }
    const allDice: DiceGroup[] = [];
    s.events = [];
    for (const g of groups.values()) {
      if (isDestroyed(target)) break;
      const before = new Set(alive(target).map((m) => m.id));
      const rules = ruleContext(s, u, target, g.w);
      const res = withDice(s, (d) => resolveAttacks(g.w, g.ms.map((model) => ({ model, halfRange: false })), target,
        { ...rules, cover: false, remainedStationary: false, hitModifier: rules.hitModifier ?? 0 }, d));
      pushAttackEvent(s, g.w, g.ms, target, before, res.attacks);
      const labelled = res.dice.map((x) => ({ ...x, label: `${g.w.name} — ${x.label}` }));
      allDice.push(...labelled);
      addLog(s, `${u.def.name} attacks ${target.def.name} with ${g.ms.length}× ${g.w.name}: ${res.summary}.`, u.owner, labelled);
    }
    s.lastDice = { title: `${u.def.name} fights`, groups: allDice };
    if (isDestroyed(target)) addLog(s, `${target.def.name} is destroyed!`, u.owner);
    u.fought = true;
  }
  // consolidate toward the nearest enemy within 3"
  const near = enemiesOf(s, u.owner)
    .map((e) => ({ e, d: unitDistance(u, e) }))
    .filter((x) => x.d <= PILE_IN + ENGAGEMENT_RANGE)
    .sort((a, b) => a.d - b.d)[0];
  if (near && !isDestroyed(u)) {
    for (const [id, p] of autoClose(s, u, near.e, PILE_IN, true)) Object.assign(u.models.find((m) => m.id === id)!, p);
  }
  checkWipeout(s);
  if (s.phase === 'fight' && s.fight) {
    s.fight.chooser = s.fight.step === 'remaining' ? other(s.fight.chooser) : s.fight.chooser;
    normalizeFight(s);
  }
  return ok(s);
}

export function skipFight(state: GameState, unitId: string): Result {
  const s = clone(state);
  const u = getUnit(s, unitId);
  if (!fightableUnits(s).some((x) => x.id === unitId)) return fail("That unit can't fight right now.");
  if (fightTargets(s, u).length) return fail('This unit has enemies to fight.');
  u.fought = true;
  addLog(s, `${u.def.name} has no one to fight.`, u.owner);
  if (s.fight) {
    if (s.fight.step === 'remaining') s.fight.chooser = other(s.fight.chooser);
    normalizeFight(s);
  }
  return ok(s);
}

export function concede(state: GameState, p: PlayerId): Result {
  const s = clone(state);
  s.phase = 'gameOver';
  s.winner = other(p);
  addLog(s, `Player ${p + 1} concedes.`);
  return ok(s);
}
