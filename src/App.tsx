import { useState } from 'react';
import type { PlayerId } from './engine/types';
import { GREENSKINS, SUPER_MARINES } from './data/armies';
import { RUINED_CITY } from './data/maps';
import { createGame } from './engine/game';
import type { GameState } from './engine/types';
import { GameScreen } from './ui/GameScreen';

export default function App() {
  const [game, setGame] = useState<GameState | null>(null);
  const [bot, setBot] = useState<PlayerId | undefined>(undefined);
  const [playAs, setPlayAs] = useState<PlayerId>(0);
  const armies = [SUPER_MARINES, GREENSKINS] as const;

  if (game) return <GameScreen key={game.rngState} initial={game} botPlayer={bot} onExit={() => setGame(null)} />;

  const start = (botPlayer?: PlayerId) => {
    setBot(botPlayer);
    setGame(createGame([SUPER_MARINES, GREENSKINS], RUINED_CITY));
  };

  return (
    <div className="home">
      <h1>GRIMDARK SKIRMISH</h1>
      <p className="muted">A tabletop wargame simulator</p>
      <div className="home-buttons">
        <div className="solo">
          <button className="big" onClick={() => start(playAs === 0 ? 1 : 0)}>Single Player <small>(vs bot)</small></button>
          <div className="play-as">
            Play as{' '}
            {armies.map((a, i) => (
              <button key={a.faction} className={playAs === i ? 'sel' : 'ghost'} style={playAs === i ? { background: a.color, color: '#fff' } : {}}
                onClick={() => setPlayAs(i as PlayerId)}>{a.faction}</button>
            ))}
          </div>
        </div>
        <button className="big" onClick={() => start(undefined)}>2 Player <small>(same screen)</small></button>
      </div>
      <p className="muted small">
        Current matchup: <b style={{ color: SUPER_MARINES.color }}>{SUPER_MARINES.faction}</b> vs{' '}
        <b style={{ color: GREENSKINS.color }}>{GREENSKINS.faction}</b> on {RUINED_CITY.name}.
      </p>
    </div>
  );
}
