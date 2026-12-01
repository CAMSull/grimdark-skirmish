import { useState } from 'react';
import { GREENSKINS, SUPER_MARINES } from './data/armies';
import { RUINED_CITY } from './data/maps';
import { createGame } from './engine/game';
import type { GameState } from './engine/types';
import { GameScreen } from './ui/GameScreen';

export default function App() {
  const [game, setGame] = useState<GameState | null>(null);

  if (game) return <GameScreen key={game.rngState} initial={game} onExit={() => setGame(null)} />;

  return (
    <div className="home">
      <h1>GRIMDARK SKIRMISH</h1>
      <p className="muted">A tabletop wargame simulator</p>
      <div className="home-buttons">
        <button className="big" disabled title="Coming in Phase 4">Single Player <small>(coming soon)</small></button>
        <button className="big" onClick={() => setGame(createGame([SUPER_MARINES, GREENSKINS], RUINED_CITY))}>2 Player <small>(same screen)</small></button>
      </div>
      <p className="muted small">
        Phase 1 preview: <b style={{ color: SUPER_MARINES.color }}>{SUPER_MARINES.faction}</b> vs{' '}
        <b style={{ color: GREENSKINS.color }}>{GREENSKINS.faction}</b> on {RUINED_CITY.name}.
      </p>
    </div>
  );
}
