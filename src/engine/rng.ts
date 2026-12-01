// Seeded RNG (mulberry32). The seed lives in GameState so the game is reproducible.

export function nextRandom(state: number): [number, number] {
  let t = (state + 0x6d2b79f5) | 0;
  const newState = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return [value, newState];
}

/** Mutable dice roller bound to a game state. */
export class Dice {
  constructor(public state: number) {}
  d6(): number {
    const [v, s] = nextRandom(this.state);
    this.state = s;
    return Math.floor(v * 6) + 1;
  }
  d3(): number {
    return Math.ceil(this.d6() / 2);
  }
}

/** Parse and roll an expression like "3", "D6", "2D6", "D3+1". */
export function rollExpr(expr: string, dice: Dice): number {
  const e = expr.trim().toUpperCase();
  const m = /^(\d*)D(3|6)(?:\+(\d+))?$/.exec(e);
  if (m) {
    const n = m[1] ? parseInt(m[1], 10) : 1;
    let total = 0;
    for (let i = 0; i < n; i++) total += m[2] === '3' ? dice.d3() : dice.d6();
    return total + (m[3] ? parseInt(m[3], 10) : 0);
  }
  const n = parseInt(e, 10);
  if (Number.isNaN(n)) throw new Error(`Bad dice expression: ${expr}`);
  return n;
}

/** Average value of a dice expression (used for UI / future bot). */
export function averageExpr(expr: string): number {
  const e = expr.trim().toUpperCase();
  const m = /^(\d*)D(3|6)(?:\+(\d+))?$/.exec(e);
  if (m) {
    const n = m[1] ? parseInt(m[1], 10) : 1;
    return n * (m[2] === '3' ? 2 : 3.5) + (m[3] ? parseInt(m[3], 10) : 0);
  }
  return parseInt(e, 10);
}
