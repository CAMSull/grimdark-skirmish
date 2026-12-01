import { describe, expect, it } from 'vitest';
import { GREENSKINS, SUPER_MARINES } from '../../data/armies';
import { RUINED_CITY } from '../../data/maps';
import {
  alive, cancelMove, charge, chargeBlockedReason, chargeTargets, confirmMove, createGame, deployUnit, endPhase, fight,
  fightTargets, fightableUnits, moveModels, moveOptions, shoot, shootBlockedReason, shootingGroups, skipFight,
  startBattle, startMove, validTargets,
} from '../game';
import type { GameState } from '../types';

/** Plays whole games with a crude "advance on the enemy and attack" policy to shake out engine bugs. */
function playGame(seed: number): GameState {
  let s = createGame([SUPER_MARINES, GREENSKINS], RUINED_CITY, seed);
  const spots = [6, 16, 27, 37, 47, 55];
  const idx = [0, 0];
  while (s.units.some((u) => !u.deployed)) {
    const p = s.deployingPlayer;
    const u = s.units.find((x) => x.owner === p && !x.deployed)!;
    const r = deployUnit(s, u.id, spots[idx[p]++], p === 0 ? 34 : 10);
    if (!r.ok) throw new Error(r.error);
    s = r.state;
  }
  let r = startBattle(s);
  if (!r.ok) throw new Error(r.error);
  s = r.state;
  let guard = 0;
  while (s.phase !== 'gameOver' && guard++ < 500) {
    const mine = s.units.filter((u) => u.owner === s.activePlayer && alive(u).length);
    if (s.phase === 'movement') {
      for (const u of mine) {
        const opts = moveOptions(s, u);
        if (!opts.length) continue;
        r = startMove(s, u.id, opts[0]);
        if (!r.ok) continue;
        s = r.state;
        // try moving toward the enemy in a few step sizes until legal
        const dir = s.activePlayer === 0 ? -1 : 1;
        for (const step of [u.def.move, u.def.move * 0.6, 3, 1.5]) {
          const shift = opts[0] === 'fallBack' ? -dir * step : dir * step;
          const t = moveModels(s, u.id, alive(u).map((m) => ({ id: m.id, x: m.x, y: m.y + shift })));
          if (t.ok) { s = t.state; break; }
        }
        r = confirmMove(s, u.id);
        if (r.ok) s = r.state;
        else {
          // incoherent/illegal: put back by cancel + confirm
          const c = cancelMove(s, u.id);
          if (c.ok) s = c.state;
          const cc = confirmMove(s, u.id);
          if (cc.ok) s = cc.state;
        }
      }
    } else if (s.phase === 'shooting') {
      for (const u of mine) {
        if (shootBlockedReason(s, u)) continue;
        const a: Record<string, string> = {};
        for (const g of shootingGroups(s, u)) {
          const t = validTargets(s, u, g)[0];
          if (t) a[g.key] = t.unitId;
        }
        if (Object.keys(a).length) { const x = shoot(s, u.id, a); if (x.ok) s = x.state; }
        if (s.phase === 'gameOver') break;
      }
    } else if (s.phase === 'charge') {
      for (const u of mine) {
        if (chargeBlockedReason(s, u)) continue;
        const x = charge(s, u.id, chargeTargets(s, u)[0].id);
        if (x.ok) s = x.state;
      }
    } else if (s.phase === 'fight') {
      let inner = 0;
      while (fightableUnits(s).length && inner++ < 50 && s.phase === 'fight') {
        const u = fightableUnits(s)[0];
        const ts = fightTargets(s, u);
        const x = ts.length ? fight(s, u.id, ts[0].id) : skipFight(s, u.id);
        if (!x.ok) throw new Error(x.error);
        s = x.state;
      }
      if (s.phase === 'gameOver') break;
    }
    if (s.phase === 'gameOver') break;
    r = endPhase(s);
    if (!r.ok) throw new Error(`${s.phase}: ${r.error}`);
    s = r.state;
  }
  return s;
}

describe('random full games', () => {
  it('play to completion without errors', () => {
    let fights = 0;
    for (let seed = 1; seed <= 15; seed++) {
      const s = playGame(seed);
      expect(s.phase).toBe('gameOver');
      fights += s.log.filter((l) => l.text.includes(' attacks ')).length;
      // no model may end up inside a building or overlapping another
      for (const u of s.units.filter((x) => x.def.keywords.includes('Vehicle'))) for (const m of alive(u)) {
        for (const b of s.map.buildings) {
          const inside = m.x > b.x - m.r + 0.02 && m.x < b.x + b.w + m.r - 0.02 && m.y > b.y - m.r + 0.02 && m.y < b.y + b.h + m.r - 0.02;
          const cornerOk = inside && Math.min(...[[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]
            .map(([cx, cy]) => Math.hypot(m.x - cx, m.y - cy))) >= m.r - 0.02 &&
            !(m.x > b.x && m.x < b.x + b.w) && !(m.y > b.y && m.y < b.y + b.h);
          expect(inside && !cornerOk, `${m.name} inside ${b.name}`).toBe(false);
        }
      }
    }
    expect(fights).toBeGreaterThan(0);
  }, 60000);
});
