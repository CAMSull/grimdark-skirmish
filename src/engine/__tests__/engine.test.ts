import { describe, expect, it } from 'vitest';
import { GREENSKINS, SUPER_MARINES } from '../../data/armies';
import { RUINED_CITY } from '../../data/maps';
import { resolveAttacks, saveTarget, woundTarget } from '../combat';
import {
  charge, confirmMove, coverFromTerrain, isHidden, createGame, deployUnit, endPhase, fight, fightableUnits, getUnit, moveModels, shoot,
  shootingGroups, startBattle, startMove, validTargets, type Result,
} from '../game';
import { circleOverlapsRect, segmentIntersectsRect, shortestPath, visibility } from '../geometry';
import { Dice } from '../rng';
import type { GameState } from '../types';

const must = (r: Result): GameState => {
  if (!r.ok) throw new Error(r.error);
  return r.state;
};

describe('wound / save tables', () => {
  it('wound chart', () => {
    expect(woundTarget(8, 4)).toBe(2);
    expect(woundTarget(5, 4)).toBe(3);
    expect(woundTarget(4, 4)).toBe(4);
    expect(woundTarget(4, 5)).toBe(5);
    expect(woundTarget(4, 8)).toBe(6);
  });
  it('saves with AP and invuln (cover no longer affects saves)', () => {
    expect(saveTarget(3, -1, undefined)).toBe(4);
    expect(saveTarget(3, -3, 4)).toBe(4);
    expect(saveTarget(6, -2, undefined)).toBe(7); // no save
  });
});

describe('geometry', () => {
  it('segment vs rect', () => {
    const r = { x: 10, y: 10, w: 5, h: 5 };
    expect(circleOverlapsRect({ x: 9.5, y: 12 }, 0.6, r)).toBe(true);
    expect(circleOverlapsRect({ x: 9, y: 12 }, 0.6, r)).toBe(false);
    expect(segmentIntersectsRect({ x: 0, y: 12 }, { x: 20, y: 12 }, r)).toBe(true);
    expect(segmentIntersectsRect({ x: 0, y: 0 }, { x: 20, y: 0 }, r)).toBe(false);
  });
  it('paths around a building are longer than straight lines', () => {
    const b = [{ x: 10, y: 0, w: 2, h: 20 }];
    const p = shortestPath({ x: 5, y: 10 }, { x: 17, y: 10 }, 0.5, b, { width: 60, height: 44 })!;
    expect(p.length).toBeGreaterThan(12);
    expect(p.path.length).toBeGreaterThan(2);
  });
  it('buildings block line of sight', () => {
    const m = (x: number, y: number) => ({ id: 'a', name: '', x, y, r: 0.6, wounds: 1, maxWounds: 1, weapons: [], alive: true });
    const bld = [{ name: 'x', x: 10, y: 5, w: 2, h: 10 }];
    expect(visibility(m(5, 10), m(17, 10), bld)).toBe('none');
    expect(visibility(m(5, 20), m(17, 20), bld)).toBe('full');
  });
  it('you can see into and out of a ruin, but not through one', () => {
    const m = (x: number, y: number) => ({ id: 'a', name: '', x, y, r: 0.6, wounds: 1, maxWounds: 1, weapons: [], alive: true });
    const bld = [{ name: 'x', x: 10, y: 5, w: 4, h: 10 }];
    expect(visibility(m(5, 10), m(11, 10), bld)).not.toBe('none'); // target inside
    expect(visibility(m(11, 10), m(20, 10), bld)).not.toBe('none'); // shooter inside
    expect(visibility(m(5, 10), m(20, 10), bld)).toBe('none'); // straight through
  });
});

describe('attack resolution', () => {
  it('kills about the expected number of models over many trials', () => {
    const g = createGame([SUPER_MARINES, GREENSKINS], RUINED_CITY, 42);
    const mob = g.units.find((u) => u.def.id === 'gs-mob-a')!;
    const bolter = SUPER_MARINES.units[1].models[1].weapons[0];
    const dice = new Dice(7);
    let total = 0;
    const N = 2000;
    for (let i = 0; i < N; i++) {
      const t = structuredClone(mob);
      const firers = Array.from({ length: 5 }, (_, k) => ({ model: t.models[k], halfRange: false }));
      total += resolveAttacks(bolter, firers, t, { cover: false, remainedStationary: false, hitModifier: 0 }, dice).modelsSlain;
    }
    // 10 shots × 2/3 hit × 1/2 wound (S4 v T5 = 5+ → 1/3!) ... compute: hit 2/3, wound 1/3, save 5+ at AP-1 → 6+ → 5/6 fail
    const expected = 10 * (2 / 3) * (1 / 3) * (5 / 6);
    expect(total / N).toBeGreaterThan(expected * 0.9);
    expect(total / N).toBeLessThan(expected * 1.1);
  });
});

describe('full turn flow', () => {
  it('deploys, moves, shoots, charges and fights', () => {
    let s = createGame([SUPER_MARINES, GREENSKINS], RUINED_CITY, 123);
    // alternate deployment: P2 first
    const p1 = s.units.filter((u) => u.owner === 0);
    const p2 = s.units.filter((u) => u.owner === 1);
    const spots = [6, 16, 27, 37, 47, 55];
    for (let i = 0; i < 6; i++) {
      if (p2[i]) s = must(deployUnit(s, p2[i].id, spots[i], 10));
      if (p1[i]) s = must(deployUnit(s, p1[i].id, spots[i], 34));
    }
    s = must(startBattle(s));
    expect(s.phase).toBe('command');
    s = must(endPhase(s)); // -> movement
    const squad = s.units.find((u) => u.def.id === 'sm-captain')!;
    s = must(startMove(s, squad.id, 'normal'));
    const moved = getUnit(s, squad.id).models.map((m) => ({ id: m.id, x: m.x - 0.5, y: m.y - 5.5 }));
    s = must(moveModels(s, squad.id, moved));
    s = must(confirmMove(s, squad.id));
    // too far should fail
    const heavy = s.units.find((u) => u.def.id === 'sm-heavy')!;
    s = must(startMove(s, heavy.id, 'normal'));
    const tooFar = moveModels(s, heavy.id, getUnit(s, heavy.id).models.map((m) => ({ id: m.id, x: m.x, y: m.y - 9 })));
    expect(tooFar.ok).toBe(false);
    s = must(confirmMove(s, heavy.id));
    s = must(endPhase(s)); // -> shooting
    const groups = shootingGroups(s, getUnit(s, heavy.id));
    expect(groups.length).toBeGreaterThan(0);
    const assignments: Record<string, string> = {};
    for (const g of groups) {
      const t = validTargets(s, getUnit(s, heavy.id), g)[0];
      if (t) assignments[g.key] = t.unitId;
    }
    if (Object.keys(assignments).length) s = must(shoot(s, heavy.id, assignments));
    s = must(endPhase(s)); // -> charge
    s = must(endPhase(s)); // -> fight
    expect(fightableUnits(s).length).toBe(0);
    s = must(endPhase(s)); // -> player 2 turn
    expect(s.activePlayer).toBe(1);
    expect(s.cp).toEqual([2, 2]);
  });

  it('a charge into base contact leads to a fight', () => {
    let s = createGame([SUPER_MARINES, GREENSKINS], RUINED_CITY, 99);
    // place two units manually close together
    const a = s.units.find((u) => u.def.id === 'sm-assault')!;
    const b = s.units.find((u) => u.def.id === 'gs-mob-a')!;
    a.models.forEach((m, i) => { m.x = 28 + i * 1.5; m.y = 26; });
    b.models.forEach((m, i) => { m.x = 25 + (i % 5) * 1.5; m.y = 19 + Math.floor(i / 5) * 1.5; });
    for (const u of s.units) u.deployed = u === a || u === b;
    // other units off board but "deployed=false" are ignored; mark them destroyed so the game runs
    for (const u of s.units) if (!u.deployed) { u.deployed = true; u.models.forEach((m) => { m.alive = false; }); }
    s.phase = 'charge';
    s.round = 1;
    let succeeded = false;
    for (let seed = 1; seed < 30 && !succeeded; seed++) {
      const t = { ...structuredClone(s), rngState: seed };
      const r = charge(t, a.id, b.id);
      if (r.ok && getUnit(r.state, a.id).charged) {
        s = r.state;
        succeeded = true;
      }
    }
    expect(succeeded).toBe(true);
    s = must(endPhase(s));
    expect(fightableUnits(s).map((u) => u.id)).toEqual([a.id]);
    const before = getUnit(s, b.id).models.filter((m) => m.alive).length;
    s = must(fight(s, a.id, b.id));
    expect(getUnit(s, b.id).models.filter((m) => m.alive).length).toBeLessThan(before);
    // now the defender strikes back
    expect(fightableUnits(s).map((u) => u.id)).toEqual([b.id]);
  });
});

describe('11th edition terrain', () => {
  const setup = () => {
    const s = createGame([SUPER_MARINES, GREENSKINS], RUINED_CITY, 5);
    for (const u of s.units) { u.deployed = true; u.models.forEach((m) => { m.alive = false; }); }
    const shooters = s.units.find((u) => u.def.id === 'sm-battle-a')!;
    const target = s.units.find((u) => u.def.id === 'gs-lootas')!;
    for (const u of [shooters, target]) u.models.forEach((m) => { m.alive = true; });
    const ruin = s.map.buildings[0];
    // gunners inside the first ruin, marines in the open below it
    target.models.forEach((m, i) => { m.x = ruin.x + 1 + i * 1.3; m.y = ruin.y + ruin.h / 2; });
    shooters.models.forEach((m, i) => { m.x = ruin.x + 1 + i * 1.3; m.y = ruin.y + ruin.h + 6; });
    s.phase = 'shooting'; s.activePlayer = 0; s.round = 2; s.turnNumber = 3;
    return { s, shooters, target };
  };

  it('infantry in ruins get cover (-1 to hit) and are hidden beyond 15"', () => {
    const { s, shooters, target } = setup();
    expect(coverFromTerrain(s, target)).toBe(true);
    expect(isHidden(s, target)).toBe(true);
    const g = shootingGroups(s, shooters)[0];
    const t = validTargets(s, shooters, g).find((x) => x.unitId === target.id)!;
    expect(t.cover).toBe(true);
    // move the shooters 20" away: hidden target can't be shot
    shooters.models.forEach((m) => { m.y += 14; });
    expect(validTargets(s, shooters, g).some((x) => x.unitId === target.id)).toBe(false);
    // once the gunners have shot recently, they are no longer hidden
    target.lastShotTurn = s.turnNumber - 1;
    expect(isHidden(s, target)).toBe(false);
  });

  it('cover shows up as a hit penalty, not a save bonus', () => {
    const { s, shooters, target } = setup();
    shooters.remainedStationary = false; // otherwise Heavy's +1 cancels the cover -1
    const r = shoot(s, shooters.id, { 'Bolt rifle': target.id });
    if (!r.ok) throw new Error(r.error);
    const labels = r.state.lastDice!.groups.map((g) => g.label).join(' | ');
    expect(labels).toContain('Hit (3+; cover −1)');
    expect(labels).not.toMatch(/Save \(\d\+, cover/);
  });

  it('infantry can walk into ruins, vehicles cannot', () => {
    let s = createGame([SUPER_MARINES, GREENSKINS], RUINED_CITY, 5);
    for (const u of s.units) { u.deployed = true; u.models.forEach((m, i) => { m.x = 2 + i * 1.5 + (u.owner ? 0 : 0); m.y = u.owner ? 1 : 43; }); }
    const ruin = s.map.buildings[1];
    const cap = s.units.find((u) => u.def.id === 'sm-captain')!;
    const walker = s.units.find((u) => u.def.id === 'sm-walker')!;
    cap.models[0].x = ruin.x + ruin.w / 2; cap.models[0].y = ruin.y + ruin.h + 3;
    walker.models[0].x = ruin.x + ruin.w / 2 + 10; walker.models[0].y = ruin.y + ruin.h + 3;
    s.phase = 'movement'; s.activePlayer = 0; s.round = 1;
    s = must(startMove(s, cap.id, 'normal'));
    s = must(moveModels(s, cap.id, [{ id: cap.models[0].id, x: ruin.x + ruin.w / 2, y: ruin.y + ruin.h / 2 }]));
    s = must(confirmMove(s, cap.id));
    s = must(startMove(s, walker.id, 'normal'));
    const r = moveModels(s, walker.id, [{ id: walker.models[0].id, x: ruin.x + ruin.w / 2, y: ruin.y + ruin.h / 2 }]);
    expect(r.ok).toBe(false);
  });
});
