import { expect, it } from 'vitest';
import { GREENSKINS, SUPER_MARINES } from '../../data/armies';
import { RUINED_CITY } from '../../data/maps';
import { alive, charge, createGame, endPhase, fight, getUnit } from '../game';
import type { GameState } from '../types';

function overlaps(s: GameState): string[] {
  const ms = s.units.flatMap((u) => alive(u).map((m) => ({ ...m, u: u.def.abbr })));
  const out: string[] = [];
  for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) {
    const d = Math.hypot(ms[i].x - ms[j].x, ms[i].y - ms[j].y);
    if (d < ms[i].r + ms[j].r - 0.02) out.push(`${ms[i].u}/${ms[i].id} ~ ${ms[j].u}/${ms[j].id} d=${d.toFixed(2)}`);
  }
  return out;
}

it('charge, pile-in and consolidate never overlap models', () => {
  for (let seed = 1; seed <= 40; seed++) {
    let s = createGame([SUPER_MARINES, GREENSKINS], RUINED_CITY, seed);
    const place = (u: GameState['units'][number], x0: number, y0: number) =>
      u.models.forEach((m, i) => { m.x = x0 + (i % 5) * 1.6; m.y = y0 + Math.floor(i / 5) * 1.6; });
    s.units.forEach((u, i) => { u.deployed = true; place(u, 3 + (i % 6) * 9, u.owner === 0 ? 40 : 3); });
    const jump = s.units.find((u) => u.def.id === 'sm-assault')!;
    const mob = s.units.find((u) => u.def.id === 'gs-mob-b')!;
    place(mob, 26, 19);
    place(jump, 26.5, 24.5);
    s.phase = 'charge'; s.round = 1; s.activePlayer = 0;
    const r = charge(s, jump.id, mob.id);
    if (!r.ok) throw new Error(r.error);
    s = r.state;
    expect(overlaps(s), `after charge seed ${seed}`).toEqual([]);
    if (!getUnit(s, jump.id).charged) continue;
    const e = endPhase(s); if (!e.ok) throw new Error(e.error); s = e.state;
    const f = fight(s, jump.id, mob.id); if (!f.ok) throw new Error(f.error); s = f.state;
    expect(overlaps(s), `after fight seed ${seed}`).toEqual([]);
  }
});
