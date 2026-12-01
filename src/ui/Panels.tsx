import type { DiceGroup, GameState, UnitState, Weapon } from '../engine/types';
import { alive } from '../engine/game';

function kwText(w: Weapon): string {
  return w.keywords
    .map((k) => {
      switch (k.kind) {
        case 'sustainedHits': return `Sustained Hits ${k.value}`;
        case 'rapidFire': return `Rapid Fire ${k.value}`;
        case 'melta': return `Melta ${k.value}`;
        case 'lethalHits': return 'Lethal Hits';
        case 'devastatingWounds': return 'Devastating Wounds';
        case 'twinLinked': return 'Twin-linked';
        default: return k.kind[0].toUpperCase() + k.kind.slice(1);
      }
    })
    .join(', ');
}

export function Datasheet({ unit, color }: { unit: UnitState; color: string }) {
  const d = unit.def;
  const ms = alive(unit);
  const weapons = new Map<string, { w: Weapon; n: number }>();
  for (const m of ms) for (const w of m.weapons) {
    const e = weapons.get(w.name) ?? { w, n: 0 };
    e.n++;
    weapons.set(w.name, e);
  }
  const woundsLeft = ms.reduce((a, m) => a + m.wounds, 0);
  const woundsMax = unit.models.reduce((a, m) => a + m.maxWounds, 0);
  return (
    <div className="datasheet">
      <div className="ds-title" style={{ borderColor: color }}>
        <span>{d.name}</span>
        <span className="muted">{ms.length}/{unit.startingModels} models · {woundsLeft}/{woundsMax} W</span>
      </div>
      <div className="ds-kw muted">{d.keywords.join(' · ')}{unit.battleShocked ? ' · ⚠ Battle-shocked' : ''}</div>
      <table className="stats">
        <thead><tr><th>M</th><th>T</th><th>Sv</th><th>W</th><th>Ld</th><th>OC</th>{d.invuln && <th>Inv</th>}{d.feelNoPain && <th>FNP</th>}</tr></thead>
        <tbody><tr>
          <td>{d.move}"</td><td>{d.toughness}</td><td>{d.save}+</td><td>{d.wounds}</td><td>{d.leadership}+</td><td>{d.oc}</td>
          {d.invuln && <td>{d.invuln}++</td>}{d.feelNoPain && <td>{d.feelNoPain}+</td>}
        </tr></tbody>
      </table>
      <table className="weapons">
        <thead><tr><th>Weapon</th><th>Rng</th><th>A</th><th>Skill</th><th>S</th><th>AP</th><th>D</th></tr></thead>
        <tbody>
          {[...weapons.values()].map(({ w, n }) => (
            <tr key={w.name} title={kwText(w)}>
              <td>{n > 1 ? `${n}× ` : ''}{w.name}{w.keywords.length > 0 && <div className="wkw">{kwText(w)}</div>}</td>
              <td>{w.type === 'melee' ? 'Melee' : `${w.range}"`}</td>
              <td>{w.attacks}</td>
              <td>{w.skill ? `${w.skill}+` : 'N/A'}</td>
              <td>{w.strength}</td>
              <td>{w.ap}</td>
              <td>{w.damage}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Die({ value, success, rerolled }: { value: number; success: boolean; rerolled?: boolean }) {
  return <span className={`die ${success ? 'ok' : 'bad'}`} title={rerolled ? 'rerolled' : undefined}>{value}{rerolled ? '↻' : ''}</span>;
}

export function DiceTray({ dice }: { dice?: { title: string; groups: DiceGroup[] } }) {
  if (!dice) return <div className="dice-tray muted">Dice rolls will appear here.</div>;
  return (
    <div className="dice-tray">
      <div className="tray-title">{dice.title}</div>
      <div className="muted small" style={{ marginBottom: 6 }}>Bright dice passed their roll; grey dice failed.</div>
      {dice.groups.map((g, i) => (
        <div key={i} className="dice-group">
          <div className="dg-label">
            {g.label} <span className="muted">→ {g.dice.filter((d) => d.success).length}/{g.dice.length}</span>
          </div>
          <div className="dice">{g.dice.map((d, j) => <Die key={j} {...d} />)}</div>
        </div>
      ))}
    </div>
  );
}

export function Log({ state }: { state: GameState }) {
  const colors = [state.armies[0].color, state.armies[1].color];
  return (
    <div className="log">
      {[...state.log].reverse().map((e) => (
        <div key={e.id} className="log-entry" style={{ borderLeftColor: e.player !== undefined ? colors[e.player] : '#666' }}>
          {e.text}
        </div>
      ))}
    </div>
  );
}
