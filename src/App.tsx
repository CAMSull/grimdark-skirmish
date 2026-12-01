import { useState } from 'react';
import { loadSavedLists, saveLists, toArmyDef, type ArmyList } from './data/armyList';
import { RUINED_CITY } from './data/maps';
import { createGame } from './engine/game';
import type { GameState, PlayerId } from './engine/types';
import { ArmyBuilder } from './ui/ArmyBuilder';
import { ArmySelect } from './ui/ArmySelect';
import { GameScreen } from './ui/GameScreen';

type Screen =
  | { kind: 'home' }
  | { kind: 'select'; solo: boolean }
  | { kind: 'builder'; returnTo: Screen }
  | { kind: 'game'; game: GameState; bot?: PlayerId };

export default function App() {
  const [screen, setScreen] = useState<Screen>({ kind: 'home' });
  const [saved, setSaved] = useState<ArmyList[]>(() => loadSavedLists());
  const [storageWarning, setStorageWarning] = useState(false);

  const persist = (lists: ArmyList[]) => {
    setSaved(lists);
    setStorageWarning(!saveLists(lists));
  };

  if (screen.kind === 'game') {
    return <GameScreen key={screen.game.rngState} initial={screen.game} botPlayer={screen.bot} onExit={() => setScreen({ kind: 'home' })} />;
  }

  if (screen.kind === 'builder') {
    return (
      <>
        <ArmyBuilder
          saved={saved}
          onSave={(l) => persist(saved.some((x) => x.id === l.id) ? saved.map((x) => (x.id === l.id ? l : x)) : [...saved, l])}
          onDelete={(id) => persist(saved.filter((x) => x.id !== id))}
          onBack={() => setScreen(screen.returnTo)}
        />
        {storageWarning && <div className="toast">Couldn't save to this browser's storage — armies will be lost when you close the page.</div>}
      </>
    );
  }

  if (screen.kind === 'select') {
    return (
      <ArmySelect
        solo={screen.solo}
        saved={saved}
        onBack={() => setScreen({ kind: 'home' })}
        onBuild={() => setScreen({ kind: 'builder', returnTo: screen })}
        onStart={(a, b) => {
          const game = createGame([toArmyDef(a), toArmyDef(b, a.factionId === b.factionId)], RUINED_CITY);
          setScreen({ kind: 'game', game, bot: screen.solo ? 1 : undefined });
        }}
      />
    );
  }

  return (
    <div className="home">
      <h1>GRIMDARK SKIRMISH</h1>
      <p className="muted">A tabletop wargame simulator</p>
      <div className="home-buttons">
        <button className="big" onClick={() => setScreen({ kind: 'select', solo: true })}>Single Player <small>(vs bot)</small></button>
        <button className="big" onClick={() => setScreen({ kind: 'select', solo: false })}>2 Player <small>(same screen)</small></button>
      </div>
      <button className="ghost builder-btn" onClick={() => setScreen({ kind: 'builder', returnTo: { kind: 'home' } })}>
        Army Builder {saved.length > 0 && <span className="muted small">({saved.length} saved)</span>}
      </button>
      <p className="muted small">Factions: Super Marines · Greenskins · Battle Sisters · Plague Legion</p>
    </div>
  );
}
