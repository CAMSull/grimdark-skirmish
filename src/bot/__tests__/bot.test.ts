import { describe, expect, it } from 'vitest';
import { GREENSKINS, SUPER_MARINES } from '../../data/armies';
import { RUINED_CITY } from '../../data/maps';
import { alive, createGame, startBattle } from '../../engine/game';
import type { GameState, PlayerId } from '../../engine/types';
import { _internal, botStep } from '../bot';

/** Bot plays both sides until the game ends. */
function botVsBot(seed: number): { s: GameState; steps: number; labels: string[] } {
  let s = createGame([SUPER_MARINES, GREENSKINS], RUINED_CITY, seed);
  const labels: string[] = [];
  let steps = 0;
  while (s.phase !== 'gameOver' && steps < 3000) {
    steps++;
    let acted = false;
    for (const p of [0, 1] as PlayerId[]) {
      const a = botStep(s, p);
      if (a) { s = a.state; labels.push(`P${p + 1}: ${a.label}`); acted = true; break; }
    }
    if (!acted && s.phase === 'deployment') {
      const r = startBattle(s);
      if (!r.ok) throw new Error(r.error);
      s = r.state;
      acted = true;
    }
    if (!acted) throw new Error(`Stuck in ${s.phase} (active P${s.activePlayer + 1}, fight ${JSON.stringify(s.fight)})`);
  }
  return { s, steps, labels };
}

describe('bot', () => {
  it('knows which units are melee and which are shooters', () => {
    const s = createGame([SUPER_MARINES, GREENSKINS], RUINED_CITY, 1);
    const roleOf = (id: string) => _internal.role(s.units.find((u) => u.def.id === id)!);
    expect(roleOf('sm-assault')).toBe('melee');
    expect(roleOf('gs-mob-a')).toBe('melee');
    expect(roleOf('sm-heavy')).toBe('shooter');
    expect(roleOf('sm-battle-a')).toBe('shooter');
    expect(roleOf('sm-captain')).toBe('melee');
    expect(roleOf('gs-lootas')).toBe('shooter');
    expect(_internal.p2d6(7)).toBeCloseTo(21 / 36);
  });

  it('plays complete games against itself without getting stuck', () => {
    let fights = 0, shots = 0, charges = 0, wins = [0, 0, 0];
    for (let seed = 1; seed <= 8; seed++) {
      const { s, labels } = botVsBot(seed);
      expect(s.phase).toBe('gameOver');
      fights += labels.filter((l) => l.includes(' fights ')).length;
      shots += labels.filter((l) => l.includes(' shoots ')).length;
      charges += labels.filter((l) => l.includes(' charges ')).length;
      wins[s.winner === 'draw' ? 2 : (s.winner as number)]++;
      if (seed === 1) {
        console.log(labels.slice(0, 60).join('\n'));
        console.log('final VP', s.vp, 'models left', s.units.map((u) => alive(u).length));
      }
    }
    console.log({ fights, shots, charges, wins });
    expect(shots).toBeGreaterThan(20);
    expect(charges).toBeGreaterThan(0);
  }, 120000);
});
