// Core data types for the rules engine. The engine is pure data + functions:
// no rendering code lives here, so the same code can drive a bot or a network game later.

export type PlayerId = 0 | 1;

export type WeaponKeyword =
  | { kind: 'assault' }
  | { kind: 'heavy' }
  | { kind: 'pistol' }
  | { kind: 'torrent' }
  | { kind: 'blast' }
  | { kind: 'lethalHits' }
  | { kind: 'devastatingWounds' }
  | { kind: 'twinLinked' }
  | { kind: 'sustainedHits'; value: number }
  | { kind: 'rapidFire'; value: number }
  | { kind: 'melta'; value: number };

export interface Weapon {
  name: string;
  type: 'ranged' | 'melee';
  range: number; // inches; 0 for melee
  attacks: string; // "2", "D6", "D3+1", "2D6"
  skill: number; // BS / WS, e.g. 3 means 3+
  strength: number;
  ap: number; // 0, -1, -2 ...
  damage: string; // "1", "D6", "D3+1"
  keywords: WeaponKeyword[];
}

export type UnitKeyword = 'Infantry' | 'Beast' | 'Swarm' | 'Character' | 'Vehicle' | 'Monster' | 'Walker' | 'Fly';

export interface ModelDef {
  name: string;
  count: number;
  baseRadius: number; // inches
  wounds?: number; // overrides unit W (e.g. sergeant / boss)
  weapons: Weapon[];
}

export interface UnitDef {
  id: string;
  name: string;
  abbr?: string; // short code drawn on each base, e.g. WW
  keywords: UnitKeyword[];
  move: number;
  toughness: number;
  save: number;
  invuln?: number;
  wounds: number;
  leadership: number; // e.g. 6 means 6+
  oc: number;
  feelNoPain?: number;
  models: ModelDef[];
}

/** Rules effects a detachment (or army rule) can switch on. All optional; the engine reads them in combat. */
export interface DetachmentEffects {
  rerollHitOnes?: 'ranged' | 'melee' | 'all';
  hitBonusBelowStartingStrength?: boolean; // +1 to hit while the unit is below starting strength
  rangedAssault?: boolean; // every ranged weapon counts as Assault (shoot after advancing)
  torrentStrengthBonus?: number; // +S for Torrent weapons
  woundBonusOnCharge?: boolean; // +1 to wound with melee attacks on the turn the unit charged
  sustainedRanged?: number; // ranged weapons gain Sustained Hits X
  contagion?: boolean; // enemies within contagion range get -1 Toughness
  contagionBonus?: number; // extra inches of contagion range
}

export interface ArmyDef {
  name: string;
  faction: string;
  color: string;
  units: UnitDef[];
  detachmentName?: string;
  effects?: DetachmentEffects; // detachment + army rule effects combined
}

export interface Model {
  id: string;
  name: string;
  x: number;
  y: number;
  r: number;
  wounds: number;
  maxWounds: number;
  weapons: Weapon[];
  alive: boolean;
}

export interface UnitState {
  id: string;
  owner: PlayerId;
  def: UnitDef;
  models: Model[];
  startingModels: number;
  deployed: boolean;
  // per-turn flags
  moved: boolean;
  advanced: boolean;
  fellBack: boolean;
  remainedStationary: boolean;
  shot: boolean;
  chargeAttempted: boolean;
  charged: boolean;
  fought: boolean;
  advanceRoll?: number;
  moveMode?: 'normal' | 'advance' | 'fallBack';
  chargeTargets?: string[];
  // persistent-ish
  battleShocked: boolean;
  lastShotTurn?: number; // GameState.turnNumber when this unit last shot (for Hidden)
}

export type Phase = 'deployment' | 'command' | 'movement' | 'shooting' | 'charge' | 'fight' | 'gameOver';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A ruin's terrain area (footprint). Ruins are dense terrain. */
export interface Building extends Rect {
  name: string;
}

export interface Objective {
  id: number;
  x: number;
  y: number;
}

export interface MapDef {
  name: string;
  width: number;
  height: number;
  buildings: Building[];
  objectives: Objective[];
  deployZones: [Rect, Rect];
}

export interface DieRoll {
  value: number;
  success: boolean;
  rerolled?: boolean;
}

export interface DiceGroup {
  label: string; // e.g. "Hit rolls (3+)"
  dice: DieRoll[];
}

export interface LogEntry {
  id: number;
  player?: PlayerId;
  text: string;
  dice?: DiceGroup[];
}

export interface FightState {
  // who picks the next unit to fight, and which step we're in
  chooser: PlayerId;
  step: 'fightsFirst' | 'remaining' | 'done';
}

export interface GameState {
  map: MapDef;
  armies: [ArmyDef, ArmyDef];
  units: UnitState[];
  phase: Phase;
  activePlayer: PlayerId;
  firstPlayer: PlayerId;
  round: number;
  maxRounds: number;
  turnNumber: number; // counts player turns from 1
  cp: [number, number];
  vp: [number, number];
  log: LogEntry[];
  nextLogId: number;
  rngState: number;
  // deployment
  deployingPlayer: PlayerId;
  // movement snapshot: positions at start of the unit's move
  moveOrigins: Record<string, { x: number; y: number }>;
  // charge
  pendingCharge?: { unitId: string; targetIds: string[]; roll: number };
  fight?: FightState;
  winner?: PlayerId | 'draw';
  lastDice?: { title: string; groups: DiceGroup[] };
  // visual events from the most recent action (for animations); ids only ever increase
  events: AttackEvent[];
  nextEventId: number;
}

export interface AttackEvent {
  id: number;
  kind: 'ranged' | 'melee';
  style: 'bolt' | 'beam' | 'flame' | 'blast' | 'melee';
  attacks: number;
  from: { id: string; x: number; y: number }[];
  targets: { id: string; x: number; y: number; r: number }[];
  slain: string[];
}
