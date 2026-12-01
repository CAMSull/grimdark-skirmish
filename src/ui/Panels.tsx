import { useEffect, useState } from 'react';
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

export function Datasheet({ unit, color, terrain }: { unit: UnitState; color: string; terrain?: string }) {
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
      {terrain && <div className="ds-terrain">{terrain}</div>}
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

function Die({ value, success, rerolled, rolling }: { value: number; success: boolean; rerolled?: boolean; rolling: boolean }) {
  const shown = rolling ? 1 + Math.floor(Math.random() * 6) : value;
  return (
    <span className={`die ${rolling ? 'rolling' : success ? 'ok' : 'bad'}`} title={rerolled ? 'rerolled' : undefined}>
      {shown}{rerolled && !rolling ? '↻' : ''}
    </span>
  );
}

const GROUP_DELAY = 450; // ms between hit → wound → save groups settling
const ROLL_MS = 500;

export function DiceTray({ dice, horizontal }: { dice?: { title: string; groups: DiceGroup[] }; horizontal?: boolean }) {
  // each new set of dice tumbles, then settles one group at a time
  const [startedAt, setStartedAt] = useState(0);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!dice) return;
    const t0 = performance.now();
    setStartedAt(t0);
    const total = ROLL_MS + GROUP_DELAY * dice.groups.length;
    const id = window.setInterval(() => {
      setTick((x) => x + 1);
      if (performance.now() - t0 > total) window.clearInterval(id);
    }, 70);
    return () => window.clearInterval(id);
  }, [dice]);

  if (!dice) return <div className={`dice-tray muted ${horizontal ? 'horizontal' : ''}`}>Dice rolls will appear here.</div>;
  const elapsed = performance.now() - startedAt;
  return (
    <div className={`dice-tray ${horizontal ? 'horizontal' : ''}`}>
      <div className="tray-head">
        <div className="tray-title">{dice.title}</div>
        <div className="muted small">Bright = passed, grey = failed</div>
      </div>
      {dice.groups.map((g, i) => {
        const settleAt = ROLL_MS + i * GROUP_DELAY;
        const visible = elapsed > i * GROUP_DELAY;
        const rolling = elapsed < settleAt;
        if (!visible) return null;
        return (
          <div key={i} className="dice-group">
            <div className="dg-label">
              {g.label} {!rolling && <span className="muted">→ {g.dice.filter((d) => d.success).length}/{g.dice.length}</span>}
            </div>
            <div className="dice">{g.dice.map((d, j) => <Die key={j} {...d} rolling={rolling} />)}</div>
          </div>
        );
      })}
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
