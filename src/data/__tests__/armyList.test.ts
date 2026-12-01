import { describe, expect, it } from 'vitest';
import { botStep } from '../../bot/bot';
import { resolveAttacks } from '../../engine/combat';
import { contagionRange, createGame, inContagion, shootingGroups, startBattle } from '../../engine/game';
import { Dice } from '../../engine/rng';
import type { GameState, PlayerId } from '../../engine/types';
import { PREMADE_LISTS, listPoints, newList, toArmyDef, validateList } from '../armyList';
import { FACTIONS } from '../factions';
import { RUINED_CITY } from '../maps';

const byFaction = (id: string) => PREMADE_LISTS.find((l) => l.factionId === id)!;

describe('army lists', () => {
  it('every ready-made army is legal and close to 1000 points', () => {
    for (const l of PREMADE_LISTS) {
      expect(validateList(l), l.name).toEqual([]);
      expect(listPoints(l)).toBeGreaterThan(900);
      expect(listPoints(l)).toBeLessThanOrEqual(1000);
    }
  });

  it('every datasheet size builds a unit with the right number of models', () => {
    for (const f of FACTIONS) for (const ds of f.datasheets) for (const size of ds.sizes) {
      const l = { ...newList(f.id), units: [{ datasheetId: ds.id, models: size.models }] };
      const army = toArmyDef(l);
      const total = army.units[0].models.reduce((a, m) => a + m.count, 0);
      expect(total, `${ds.name} x${size.models}`).toBe(size.models);
    }
  });

  it('catches illegal lists', () => {
    const l = newList('battle-sisters');
    expect(validateList(l)).toContain('Add some units.');
    l.units = Array.from({ length: 4 }, () => ({ datasheetId: 'bs-heavy', models: 5 }));
    const errs = validateList(l);
    expect(errs.some((e) => e.includes('Too many Heavy Sisters'))).toBe(true);
    expect(errs.some((e) => e.includes('Character'))).toBe(true);
  });

  it('numbers duplicate units so they can be told apart', () => {
    const a = toArmyDef(byFaction('battle-sisters'));
    const squads = a.units.filter((u) => u.name.startsWith('Sister Squad'));
    expect(squads.map((u) => u.abbr)).toEqual(['SS1', 'SS2', 'SS3']);
  });
});

describe('faction rules', () => {
  it('Contagion: -1 Toughness within range, range grows each round', () => {
    const s = createGame([toArmyDef(byFaction('battle-sisters')), toArmyDef(byFaction('plague-legion'))], RUINED_CITY, 3);
    for (const u of s.units) u.deployed = true;
    const sisters = s.units.find((u) => u.owner === 0 && u.def.name.startsWith('Sister Squad'))!;
    const rot = s.units.find((u) => u.owner === 1 && u.def.name.startsWith('Rot Marines'))!;
    s.units.forEach((u, i) => u.models.forEach((m, j) => { m.x = 3 + j * 1.4; m.y = u.owner ? 1 + (i % 3) : 43 - (i % 3); }));
    sisters.models.forEach((m, j) => { m.x = 20 + j * 1.4; m.y = 30; });
    rot.models.forEach((m, j) => { m.x = 20 + j * 1.4; m.y = 25; }); // ~3.7" apart edge to edge
    s.round = 1;
    expect(contagionRange(s, 1)).toBe(6); // 3 + Virulent Host bonus
    expect(inContagion(s, sisters)).toBe(true);
    expect(contagionRange(s, 0)).toBe(0);
    expect(inContagion(s, rot)).toBe(false);
  });

  it('Contagion lowers toughness in the wound roll', () => {
    const s = createGame([toArmyDef(byFaction('battle-sisters')), toArmyDef(byFaction('plague-legion'))], RUINED_CITY, 3);
    const target = s.units.find((u) => u.def.name.startsWith('Sister Squad'))!;
    const w = { name: 'Test', type: 'ranged' as const, range: 24, attacks: '20', skill: 2, strength: 3, ap: 0, damage: '1', keywords: [] };
    const firer = { model: s.units[0].models[0], halfRange: false };
    const plain = resolveAttacks(w, [firer], structuredClone(target), { cover: false, remainedStationary: false, hitModifier: 0 }, new Dice(1));
    const sick = resolveAttacks(w, [firer], structuredClone(target), { cover: false, remainedStationary: false, hitModifier: 0, toughnessMod: -1 }, new Dice(1));
    expect(plain.dice[1].label).toContain('Wound (4+');
    expect(sick.dice[1].label).toContain('Wound (3+; T2, contagion');
  });

  it('re-roll hit rolls of 1 shows rerolled dice', () => {
    const s = createGame([toArmyDef(byFaction('super-marines')), toArmyDef(byFaction('greenskins'))], RUINED_CITY, 3);
    const w = { name: 'Test', type: 'ranged' as const, range: 24, attacks: '60', skill: 3, strength: 4, ap: 0, damage: '1', keywords: [] };
    const res = resolveAttacks(w, [{ model: s.units[0].models[0], halfRange: false }], structuredClone(s.units[8]),
      { cover: false, remainedStationary: false, hitModifier: 0, rerollHitOnes: true }, new Dice(9));
    expect(res.dice[0].dice.some((d) => d.rerolled)).toBe(true);
    expect(res.dice[0].label).toContain('re-roll 1s');
  });

  it('Vanguard / Inexorable: ranged weapons can fire after advancing', () => {
    const list = { ...byFaction('plague-legion'), detachmentId: 'inexorable' };
    const s = createGame([toArmyDef(list), toArmyDef(byFaction('battle-sisters'))], RUINED_CITY, 3);
    const rot = s.units.find((u) => u.def.name.startsWith('Rot Marines'))!;
    s.phase = 'shooting'; s.activePlayer = 0;
    rot.deployed = true; rot.advanced = true;
    expect(shootingGroups(s, rot).some((g) => g.weapon.name === 'Plague boltgun')).toBe(true);
    const s2 = createGame([toArmyDef(byFaction('plague-legion')), toArmyDef(byFaction('battle-sisters'))], RUINED_CITY, 3);
    const rot2 = s2.units.find((u) => u.def.name.startsWith('Rot Marines'))!;
    s2.phase = 'shooting'; s2.activePlayer = 0; rot2.deployed = true; rot2.advanced = true;
    expect(shootingGroups(s2, rot2).some((g) => g.weapon.name === 'Plague boltgun')).toBe(false);
  });
});

describe('new factions in play', () => {
  it('bots play Battle Sisters vs Plague Legion (and mirror matches) to the end', () => {
    const pairs: [string, string][] = [['battle-sisters', 'plague-legion'], ['plague-legion', 'battle-sisters'], ['battle-sisters', 'battle-sisters']];
    for (const [a, b] of pairs) {
      let s: GameState = createGame([toArmyDef(byFaction(a)), toArmyDef(byFaction(b), a === b)], RUINED_CITY, 11);
      expect(s.armies[0].color === s.armies[1].color).toBe(false);
      let steps = 0;
      while (s.phase !== 'gameOver' && steps++ < 4000) {
        let acted = false;
        for (const p of [0, 1] as PlayerId[]) {
          const act = botStep(s, p);
          if (act) { s = act.state; acted = true; break; }
        }
        if (!acted && s.phase === 'deployment') {
          const r = startBattle(s);
          if (!r.ok) throw new Error(r.error);
          s = r.state;
          acted = true;
        }
        if (!acted) throw new Error(`stuck in ${s.phase}`);
      }
      expect(s.phase).toBe('gameOver');
      expect(s.log.some((l) => l.text.includes(' fires '))).toBe(true);
    }
  }, 120000);
});
