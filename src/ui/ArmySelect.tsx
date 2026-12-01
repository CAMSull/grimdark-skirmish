import { useState } from 'react';
import { PREMADE_LISTS, listPoints, validateList, type ArmyList } from '../data/armyList';
import { getFaction } from '../data/factions';

interface Props {
  solo: boolean;
  saved: ArmyList[];
  onStart: (p1: ArmyList, p2: ArmyList) => void;
  onBuild: () => void;
  onBack: () => void;
}

/** Each side picks an army (saved or ready-made). In single player, side 2 is the bot. */
export function ArmySelect({ solo, saved, onStart, onBuild, onBack }: Props) {
  const all = [...saved, ...PREMADE_LISTS];
  const usable = all.filter((l) => validateList(l).length === 0);
  const [pick, setPick] = useState<[string | null, string | null]>([usable[0]?.id ?? null, usable[1]?.id ?? usable[0]?.id ?? null]);
  const chosen = pick.map((id) => all.find((l) => l.id === id) ?? null) as [ArmyList | null, ArmyList | null];

  const side = (i: 0 | 1) => (
    <section className="card select-side">
      <div className="card-title">{solo ? (i === 0 ? 'Your army' : 'Bot army') : `Player ${i + 1}`}</div>
      <div className="select-list">
        {all.map((l) => {
          const f = getFaction(l.factionId)!;
          const errs = validateList(l);
          const det = f.detachments.find((d) => d.id === l.detachmentId);
          return (
            <button
              key={l.id}
              className={`select-army ${pick[i] === l.id ? 'sel' : ''}`}
              disabled={errs.length > 0}
              title={errs.join('\n')}
              onClick={() => setPick(i === 0 ? [l.id, pick[1]] : [pick[0], l.id])}
              style={{ borderLeftColor: f.color }}
            >
              <b>{l.name}</b>
              <span className="small">{f.name} · {det?.name} · {listPoints(l)} pts{l.premade ? ' · ready-made' : ''}</span>
              {errs.length > 0 && <span className="small warn">Not ready: {errs[0]}</span>}
            </button>
          );
        })}
      </div>
    </section>
  );

  return (
    <div className="select-screen">
      <header className="topbar">
        <button className="ghost" onClick={onBack}>⟵ Menu</button>
        <div className="round">{solo ? 'Single player — choose armies' : '2 players — choose armies'}</div>
        <button className="ghost" onClick={onBuild}>Army Builder</button>
        <button style={{ marginLeft: 'auto' }} disabled={!chosen[0] || !chosen[1]} onClick={() => chosen[0] && chosen[1] && onStart(chosen[0], chosen[1])}>
          Start battle
        </button>
      </header>
      <div className="select-main">
        {side(0)}
        <div className="vs">VS</div>
        {side(1)}
      </div>
      <p className="muted small center">Map: Ruined City. Player 1 deploys second and takes the first turn.</p>
    </div>
  );
}
