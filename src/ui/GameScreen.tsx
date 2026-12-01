import { useEffect, useMemo, useRef, useState } from 'react';
import { botStep } from '../bot/bot';
import {
  PHASES, alive, allDeployed, cancelMove, canFight, charge, chargeBlockedReason, chargeTargets, coherencyBroken,
  confirmMove, coverFromTerrain, deployUnit, inContagion, isHidden, endPhase, fight, fightTargets, fightableUnits, getUnit, isDestroyed, moveAllowance,
  moveModels, moveOptions, objectiveControl, shoot, shootBlockedReason, shootingGroups, skipFight, startBattle,
  startMove, validTargets, type Result,
} from '../engine/game';
import type { Pt } from '../engine/geometry';
import type { GameState, PlayerId, UnitState } from '../engine/types';
import { Board } from './Board';
import { DiceTray, Datasheet, Log } from './Panels';

const DICE_BAR_HEIGHT = 150;

const PHASE_HELP: Record<string, string> = {
  deployment: 'Pick a unit from your list, then click inside your shaded zone to place it. Drag models to adjust (Shift-drag moves the whole unit).',
  command: 'Both players gain 1 CP. Units below half strength took Battle-shock tests. From round 2 you score 5 VP per objective you control (max 15).',
  movement: 'Select a unit and choose Move, Advance or Fall Back. Drag models — distance is measured from where each started. Shift-drag moves the whole unit. Infantry can move through ruins; vehicles must go around. Confirm when done.',
  shooting: 'Select a unit, then click an enemy (or use the dropdowns) to assign weapons. Press Fire. Infantry in ruins are in cover (-1 to hit) and Hidden (can\'t be shot from beyond 15") unless they shot this or last turn.',
  charge: 'Select a unit, click an enemy within 12", then Charge. 2D6 is rolled and models move in automatically if it succeeds.',
  fight: 'Units that charged fight first, then players alternate. Select a highlighted unit, click an enemy, then Fight. Models pile in and consolidate 3" automatically.',
};

export function GameScreen({ initial, onExit, botPlayer }: { initial: GameState; onExit: () => void; botPlayer?: PlayerId }) {
  const [s, setS] = useState(initial);
  const [botLabel, setBotLabel] = useState<string | null>(null);
  const nextDelay = useRef(600); // pause before the bot's next action (longer after attacks so animations finish)
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [assign, setAssign] = useState<Record<string, string>>({});
  const [targetId, setTargetId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  if (import.meta.env.DEV) Object.assign(window, { __game: s, __setGame: setS }); // debugging/test hook (dev only)

  const colors = [s.armies[0].color, s.armies[1].color];
  const me: PlayerId = s.phase === 'deployment' ? s.deployingPlayer : s.activePlayer;
  // whose decision is it right now? (in the fight phase players alternate picking units)
  const decider: PlayerId = s.phase === 'fight' && s.fight && s.fight.step !== 'done' ? s.fight.chooser : me;
  const solo = botPlayer !== undefined;
  const human: PlayerId = solo ? (botPlayer === 0 ? 1 : 0) : me;
  const botTurn = solo && s.phase !== 'gameOver' && (s.phase === 'deployment'
    ? s.deployingPlayer === botPlayer && s.units.some((u) => u.owner === botPlayer && !u.deployed)
    : decider === botPlayer);
  const playerName = (p: PlayerId) => (solo ? (p === botPlayer ? 'Bot' : 'You') : `Player ${p + 1}`);

  // ---------------------------------------------------------- bot driver
  useEffect(() => {
    if (!botTurn || botPlayer === undefined) { setBotLabel(null); return; }
    const t = window.setTimeout(() => {
      const a = botStep(s, botPlayer);
      if (!a) { setBotLabel(null); return; }
      const attacked = a.state.nextEventId > s.nextEventId;
      nextDelay.current = attacked ? 2600 : /done$/.test(a.label) ? 350 : 750;
      setBotLabel(a.label);
      setS(a.state);
    }, nextDelay.current);
    return () => window.clearTimeout(t);
  }, [s, botTurn, botPlayer]);
  const selected = selectedId ? getUnit(s, selectedId) : null;
  const inspected = inspectId ? getUnit(s, inspectId) : null;

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 3500);
  };
  const apply = (r: Result): boolean => {
    if (!r.ok) { flash(r.error); return false; }
    nextDelay.current = r.state.nextEventId > s.nextEventId ? 2600 : 600;
    setS(r.state);
    return true;
  };
  const select = (id: string | null) => {
    setSelectedId(id);
    setAssign({});
    setTargetId(null);
  };

  // ---------------------------------------------------------- highlights
  const highlights = useMemo(() => {
    const h = new Map<string, string>();
    if (s.phase === 'fight') for (const u of fightableUnits(s)) h.set(u.id, '#facc15');
    if (!selected || selected.owner !== me) return h;
    if (s.phase === 'shooting' && !shootBlockedReason(s, selected)) {
      for (const g of shootingGroups(s, selected)) for (const t of validTargets(s, selected, g)) h.set(t.unitId, '#ef4444');
    }
    if (s.phase === 'charge' && !chargeBlockedReason(s, selected)) for (const t of chargeTargets(s, selected)) h.set(t.id, '#f97316');
    if (s.phase === 'fight' && fightableUnits(s).some((u) => u.id === selected.id)) for (const t of fightTargets(s, selected)) h.set(t.id, '#ef4444');
    if (targetId) h.set(targetId, '#ffffff');
    for (const id of Object.values(assign)) if (id) h.set(id, '#ffffff');
    return h;
  }, [s, selected, me, targetId, assign]);

  // ---------------------------------------------------------- board input
  const onClickUnit = (id: string) => {
    const u = getUnit(s, id);
    setInspectId(id);
    if (botTurn) return; // look but don't touch while the bot plays
    const fightPicker = s.phase === 'fight' ? s.fight?.chooser : undefined;
    const owner = fightPicker ?? me;
    if (u.owner === owner) {
      if (id !== selectedId) select(id);
      return;
    }
    // enemy clicked: use as a target where it makes sense
    if (!selected) return;
    if (s.phase === 'shooting' && !shootBlockedReason(s, selected)) {
      const next: Record<string, string> = { ...assign };
      let any = false;
      for (const g of shootingGroups(s, selected)) {
        if (validTargets(s, selected, g).some((t) => t.unitId === id)) { next[g.key] = id; any = true; }
      }
      if (!any) flash(`No weapons can target ${u.def.name} (range or line of sight).`);
      setAssign(next);
    } else if (s.phase === 'charge' || s.phase === 'fight') {
      setTargetId(id);
    }
  };

  const onClickBoard = (p: Pt) => {
    if (!botTurn && s.phase === 'deployment' && selected && !selected.deployed) {
      if (apply(deployUnit(s, selected.id, p.x, p.y))) select(null);
      return;
    }
    setInspectId(null);
  };

  const canDrag = (u: UnitState) => {
    if (botTurn || (solo && u.owner === botPlayer)) return false;
    if (s.phase === 'deployment') return u.deployed;
    if (s.phase === 'movement') return u.owner === s.activePlayer && !!u.moveMode && !u.moved;
    return false;
  };

  const doEndPhase = () => {
    if (apply(endPhase(s))) select(null);
  };

  // ---------------------------------------------------------- render
  const ocs = objectiveControl(s);
  const armyUnits = s.units.filter((u) => u.owner === (solo ? human : s.phase === 'fight' && s.fight ? s.fight.chooser : me));

  return (
    <div className="game">
      <header className="topbar">
        <button className="ghost" onClick={onExit}>⟵ Menu</button>
        <div className="round">{s.phase === 'deployment' ? 'Deployment' : `Round ${s.round}/${s.maxRounds}`}</div>
        <div className="turn" style={{ color: colors[me] }}>
          {solo ? (me === botPlayer ? "Bot's turn" : 'Your turn') : `Player ${me + 1}`} · {s.armies[me].faction}
        </div>
        {s.phase !== 'deployment' && s.phase !== 'gameOver' && (
          <div className="phases">
            {PHASES.map((p) => <span key={p} className={p === s.phase ? 'phase on' : 'phase'}>{p}</span>)}
          </div>
        )}
        <div className="score">
          {[0, 1].map((p) => (
            <span key={p} style={{ color: colors[p] }}>{solo ? playerName(p as PlayerId) : `P${p + 1}`}: {s.vp[p]} VP · {s.cp[p]} CP</span>
          ))}
          <span className="muted">Obj: {ocs.map((o) => <b key={o.id} style={{ color: o.owner === null ? '#888' : colors[o.owner] }}>{o.id}</b>)}</span>
        </div>
        {botTurn ? (
          <span className="bot-badge">🤖 Bot is playing…</span>
        ) : s.phase === 'deployment' ? (
          <button disabled={!allDeployed(s)} onClick={() => { if (apply(startBattle(s))) select(null); }}>Begin Battle</button>
        ) : s.phase !== 'gameOver' && (
          <button
            disabled={s.phase === 'fight' && s.fight?.step !== 'done'}
            title={s.phase === 'fight' && s.fight?.step !== 'done' ? 'All eligible units must fight first' : ''}
            onClick={doEndPhase}
          >
            End {s.phase} phase
          </button>
        )}
      </header>

      <div className="main">
        <div className="board-col">
        <Board
          state={s}
          reservedHeight={DICE_BAR_HEIGHT}
          selectedId={selectedId}
          highlights={highlights}
          canDrag={canDrag}
          onClickUnit={onClickUnit}
          onClickBoard={onClickBoard}
          onDragCommit={(uid, pos) => apply(moveModels(s, uid, pos))}
        />
        <div className="dice-bar" style={{ height: DICE_BAR_HEIGHT }}><DiceTray dice={s.lastDice} horizontal /></div>
        </div>

        <aside className="side">
          {botTurn && (
            <section className="card bot-card">
              <b>🤖 Bot ({s.armies[botPlayer!].faction})</b>
              <p>{botLabel ?? 'Thinking…'}</p>
            </section>
          )}
          <section className="card help">
            <b>{s.phase === 'fight' && s.fight && s.fight.step !== 'done' ? `Fight — ${playerName(s.fight.chooser)} ${solo && s.fight.chooser !== botPlayer ? 'pick' : 'picks'}` : s.phase.toUpperCase()}</b>
            <p>{PHASE_HELP[s.phase] ?? ''}</p>
            <p className="muted small">Right-click and drag anywhere to measure.</p>
            <p className="muted small">
              {[0, 1].map((p) => s.armies[p].detachmentName && (
                <span key={p} style={{ display: 'block' }}><b style={{ color: colors[p] }}>{playerName(p as PlayerId)}:</b> {s.armies[p].faction} — {s.armies[p].detachmentName}</span>
              ))}
            </p>
          </section>

          <section className="card">
            <div className="card-title">{solo ? 'Your units' : `Player ${(armyUnits[0]?.owner ?? me) + 1} units`}</div>
            <div className="roster">
              {armyUnits.map((u) => (
                <button
                  key={u.id}
                  className={`roster-item ${u.id === selectedId ? 'sel' : ''} ${isDestroyed(u) ? 'dead' : ''}`}
                  disabled={isDestroyed(u)}
                  onClick={() => { select(u.id); setInspectId(u.id); }}
                >
                  <span>{u.def.name}</span>
                  <span className="chips">{statusChips(s, u)}</span>
                </button>
              ))}
            </div>
          </section>

          {selected && (
            <section className="card">
              <Datasheet unit={selected} color={colors[selected.owner]} terrain={terrainNote(s, selected)} />
              {renderActions()}
            </section>
          )}
          {inspected && inspected.id !== selectedId && (
            <section className="card">
              <div className="card-title muted">Inspecting</div>
              <Datasheet unit={inspected} color={colors[inspected.owner]} terrain={terrainNote(s, inspected)} />
            </section>
          )}

          <section className="card"><div className="card-title">Battle log</div><Log state={s} /></section>
        </aside>
      </div>

      {toast && <div className="toast" onClick={() => setToast(null)}>{toast}</div>}

      {s.phase === 'gameOver' && (
        <div className="overlay">
          <div className="modal">
            <h2>{s.winner === 'draw' ? 'Draw!' : solo ? (s.winner === botPlayer ? 'The bot wins!' : 'You win!') : `Player ${(s.winner as number) + 1} wins!`}</h2>
            <p>{s.armies[0].faction} {s.vp[0]} – {s.vp[1]} {s.armies[1].faction}</p>
            <button onClick={onExit}>Back to menu</button>
          </div>
        </div>
      )}
    </div>
  );

  // ---------------------------------------------------------- per-phase actions for the selected unit
  function renderActions() {
    if (!selected || botTurn) return null;
    const u = selected;
    if (solo && u.owner === botPlayer) return null;
    if (s.phase === 'deployment') {
      return u.deployed
        ? <p className="muted small">Deployed. Drag its models to adjust.</p>
        : u.owner === s.deployingPlayer
          ? <p className="hint">Click inside your deployment zone to place this unit.</p>
          : <p className="muted small">Waiting for Player {s.deployingPlayer + 1} to deploy.</p>;
    }
    if (u.owner !== s.activePlayer && s.phase !== 'fight') return null;

    if (s.phase === 'movement') {
      const opts = moveOptions(s, u);
      if (u.moved) return <p className="muted small">Already moved{u.advanced ? ' (advanced)' : u.fellBack ? ' (fell back)' : ''}.</p>;
      if (u.moveMode) {
        const broken = coherencyBroken(u).length;
        return (
          <div className="actions">
            <p className="hint">
              {u.moveMode === 'advance' ? 'Advancing' : u.moveMode === 'fallBack' ? 'Falling back' : 'Moving'} — up to {moveAllowance(u)}" per model.
              {broken > 0 && <span className="warn"> {broken} model(s) out of coherency.</span>}
            </p>
            <button onClick={() => apply(confirmMove(s, u.id))}>Confirm move</button>
            <button className="ghost" onClick={() => apply(cancelMove(s, u.id))}>Reset positions</button>
          </div>
        );
      }
      return (
        <div className="actions">
          {opts.includes('normal') && <button onClick={() => apply(startMove(s, u.id, 'normal'))}>Move ({u.def.move}")</button>}
          {opts.includes('advance') && <button onClick={() => apply(startMove(s, u.id, 'advance'))}>Advance (+D6")</button>}
          {opts.includes('fallBack') && <button onClick={() => apply(startMove(s, u.id, 'fallBack'))}>Fall back</button>}
          {opts.length === 0 && <p className="muted small">Can't move.</p>}
        </div>
      );
    }

    if (s.phase === 'shooting') {
      const reason = shootBlockedReason(s, u);
      if (reason) return <p className="muted small">{reason}</p>;
      const groups = shootingGroups(s, u);
      return (
        <div className="actions">
          {groups.map((g) => {
            const targets = validTargets(s, u, g);
            return (
              <label key={g.key} className="assign">
                <span>{g.modelIds.length}× {g.weapon.name} <span className="muted">({g.weapon.range}")</span></span>
                <select value={assign[g.key] ?? ''} onChange={(e) => setAssign({ ...assign, [g.key]: e.target.value })}>
                  <option value="">— hold fire —</option>
                  {targets.map((t) => (
                    <option key={t.unitId} value={t.unitId}>
                      {getUnit(s, t.unitId).def.name} ({t.firers.length} in range{t.cover ? ', cover' : ''})
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          <button disabled={!Object.values(assign).some(Boolean)} onClick={() => { if (apply(shoot(s, u.id, assign))) setAssign({}); }}>Fire!</button>
        </div>
      );
    }

    if (s.phase === 'charge') {
      const reason = chargeBlockedReason(s, u);
      if (reason) return <p className="muted small">{u.charged ? 'Charged successfully.' : reason}</p>;
      const ts = chargeTargets(s, u);
      return (
        <div className="actions">
          <div className="targets">
            {ts.map((t) => (
              <button key={t.id} className={t.id === targetId ? 'sel' : 'ghost'} onClick={() => setTargetId(t.id)}>{t.def.name}</button>
            ))}
          </div>
          <button disabled={!targetId} onClick={() => { if (targetId && apply(charge(s, u.id, targetId))) setTargetId(null); }}>Charge!</button>
        </div>
      );
    }

    if (s.phase === 'fight') {
      if (!canFight(s, u)) return <p className="muted small">{u.fought ? 'Already fought.' : 'Not in combat.'}</p>;
      if (!fightableUnits(s).some((x) => x.id === u.id)) return <p className="muted small">Waiting for its turn to fight.</p>;
      const ts = fightTargets(s, u);
      if (!ts.length) return <button onClick={() => apply(skipFight(s, u.id))}>No enemies — skip</button>;
      return (
        <div className="actions">
          <div className="targets">
            {ts.map((t) => (
              <button key={t.id} className={t.id === targetId ? 'sel' : 'ghost'} onClick={() => setTargetId(t.id)}>{t.def.name}</button>
            ))}
          </div>
          <button disabled={!targetId} onClick={() => { if (targetId && apply(fight(s, u.id, targetId))) select(null); }}>Fight!</button>
        </div>
      );
    }
    return null;
  }
}

function terrainNote(s: GameState, u: UnitState): string | undefined {
  if (s.phase === 'deployment' || isDestroyed(u)) return undefined;
  const notes: string[] = [];
  if (isHidden(s, u)) notes.push('Hidden in ruins: in cover (-1 to hit) and can\'t be shot from beyond 15".');
  else if (coverFromTerrain(s, u)) notes.push('In ruins: in cover (-1 to hit). Not hidden — it shot recently.');
  if (inContagion(s, u)) notes.push('In contagion range: -1 Toughness.');
  return notes.length ? notes.join(' ') : undefined;
}

function statusChips(s: GameState, u: UnitState): string {
  if (isDestroyed(u)) return '☠';
  const c: string[] = [];
  if (s.phase === 'deployment') return u.deployed ? '✓' : '';
  if (u.battleShocked) c.push('⚠');
  if (isHidden(s, u)) c.push('HID');
  else if (coverFromTerrain(s, u)) c.push('CVR');
  if (u.moved) c.push(u.advanced ? 'ADV' : u.fellBack ? 'FB' : 'MV');
  if (u.shot) c.push('SH');
  if (u.charged) c.push('CH');
  if (u.fought) c.push('FT');
  c.push(`${alive(u).length}/${u.startingModels}`);
  return c.join(' ');
}
