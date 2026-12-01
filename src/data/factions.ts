// Faction catalogue for the army builder: datasheets with points and unit sizes, plus detachments.
// Names are generic and stats are approximations in the style of the tabletop game — edit freely.

import type { DetachmentEffects, UnitDef } from '../engine/types';
import { GREENSKINS, SUPER_MARINES, kw, melee, ranged } from './armies';

export type BattlefieldRole = 'Character' | 'Battleline' | 'Infantry' | 'Vehicle' | 'Monster';

export interface UnitSize {
  models: number;
  points: number;
}

export interface Datasheet {
  id: string;
  name: string;
  abbr: string;
  role: BattlefieldRole;
  sizes: UnitSize[];
  /** Unit template. The LAST model entry is the one whose count grows or shrinks with unit size. */
  template: UnitDef;
}

export interface Detachment {
  id: string;
  name: string;
  description: string;
  effects: DetachmentEffects;
}

export interface Faction {
  id: string;
  name: string;
  color: string;
  altColor: string; // used if both players pick this faction
  armyRule: { name: string; description: string; effects?: DetachmentEffects };
  detachments: Detachment[];
  datasheets: Datasheet[];
}

const tpl = (def: Omit<UnitDef, 'id' | 'name'>): UnitDef => ({ id: '', name: '', ...def });
const fromExisting = (army: typeof SUPER_MARINES, id: string): UnitDef => {
  const u = army.units.find((x) => x.id === id);
  if (!u) throw new Error(`missing template ${id}`);
  return u;
};

// =============================================================== Super Marines
const SUPER_MARINES_FACTION: Faction = {
  id: 'super-marines',
  name: 'Super Marines',
  color: SUPER_MARINES.color,
  altColor: '#0ea5e9',
  armyRule: { name: 'Angels of Death', description: 'Elite, well-armoured warriors. (No extra rule in this version.)' },
  detachments: [
    { id: 'strike-force', name: 'Strike Force', description: 'Re-roll hit rolls of 1 for all attacks.', effects: { rerollHitOnes: 'all' } },
    { id: 'vanguard', name: 'Vanguard Spearhead', description: 'Ranged weapons count as Assault: units can shoot after advancing.', effects: { rangedAssault: true } },
  ],
  datasheets: [
    { id: 'sm-captain', name: 'Captain', abbr: 'CPT', role: 'Character', sizes: [{ models: 1, points: 80 }], template: fromExisting(SUPER_MARINES, 'sm-captain') },
    { id: 'sm-battle', name: 'Battle Squad', abbr: 'BS', role: 'Battleline', sizes: [{ models: 5, points: 80 }, { models: 10, points: 160 }], template: fromExisting(SUPER_MARINES, 'sm-battle-a') },
    { id: 'sm-heavy', name: 'Heavy Fire Squad', abbr: 'HF', role: 'Infantry', sizes: [{ models: 5, points: 120 }], template: fromExisting(SUPER_MARINES, 'sm-heavy') },
    { id: 'sm-assault', name: 'Jump Assault Squad', abbr: 'JA', role: 'Infantry', sizes: [{ models: 5, points: 90 }, { models: 10, points: 180 }], template: fromExisting(SUPER_MARINES, 'sm-assault') },
    { id: 'sm-walker', name: 'War Walker', abbr: 'WW', role: 'Vehicle', sizes: [{ models: 1, points: 135 }], template: fromExisting(SUPER_MARINES, 'sm-walker') },
  ],
};

// =============================================================== Greenskins
const GREENSKINS_FACTION: Faction = {
  id: 'greenskins',
  name: 'Greenskins',
  color: GREENSKINS.color,
  altColor: '#15803d',
  armyRule: { name: 'Mob Rule', description: 'Big, tough, numerous. (No extra rule in this version.)' },
  detachments: [
    { id: 'war-horde', name: 'War Horde', description: '+1 to wound with melee attacks on the turn a unit charged.', effects: { woundBonusOnCharge: true } },
    { id: 'dakka-crew', name: 'Dakka Crew', description: 'Ranged weapons gain Sustained Hits 1.', effects: { sustainedRanged: 1 } },
  ],
  datasheets: [
    { id: 'gs-boss', name: 'Big Boss', abbr: 'BB', role: 'Character', sizes: [{ models: 1, points: 75 }], template: fromExisting(GREENSKINS, 'gs-boss') },
    { id: 'gs-mob', name: 'Brute Mob', abbr: 'BM', role: 'Battleline', sizes: [{ models: 10, points: 85 }, { models: 20, points: 170 }], template: fromExisting(GREENSKINS, 'gs-mob-a') },
    { id: 'gs-lootas', name: 'Looted Gunners', abbr: 'LG', role: 'Infantry', sizes: [{ models: 5, points: 80 }, { models: 10, points: 160 }], template: fromExisting(GREENSKINS, 'gs-lootas') },
    { id: 'gs-nobs', name: 'Iron-Clad Nobs', abbr: 'IN', role: 'Infantry', sizes: [{ models: 2, points: 65 }, { models: 3, points: 100 }, { models: 6, points: 200 }], template: fromExisting(GREENSKINS, 'gs-nobs') },
    { id: 'gs-truck', name: 'Scrap Truck', abbr: 'ST', role: 'Vehicle', sizes: [{ models: 1, points: 65 }], template: fromExisting(GREENSKINS, 'gs-truck') },
  ],
};

// =============================================================== Battle Sisters
const bolter = ranged('Boltgun', 24, '2', 3, 4, 0, '1', [kw.rapid(1)]);
const sisterCCW = melee('Close combat weapon', '1', 4, 3, 0, '1');
const flamer = ranged('Flamer', 12, 'D6', 0, 4, 0, '1', [kw.torrent]);
const meltagun = ranged('Meltagun', 12, '1', 3, 9, -4, 'D6', [kw.melta(2)]);
const SISTER = { toughness: 3, save: 3, invuln: 6, leadership: 7 } as const;

const BATTLE_SISTERS: Faction = {
  id: 'battle-sisters',
  name: 'Battle Sisters',
  color: '#dc2626',
  altColor: '#e11d48',
  armyRule: {
    name: 'Shield of Faith',
    description: 'Every Battle Sisters unit has a 6+ invulnerable save (built into the datasheets).',
  },
  detachments: [
    { id: 'hallowed-martyrs', name: 'Hallowed Martyrs', description: '+1 to hit while a unit is below its starting strength.', effects: { hitBonusBelowStartingStrength: true } },
    { id: 'bringers-of-flame', name: 'Bringers of Flame', description: 'Ranged attacks re-roll hit rolls of 1, and Torrent weapons get +1 Strength.', effects: { rerollHitOnes: 'ranged', torrentStrengthBonus: 1 } },
  ],
  datasheets: [
    {
      id: 'bs-abbess', name: 'Abbess', abbr: 'AB', role: 'Character', sizes: [{ models: 1, points: 65 }],
      template: tpl({
        keywords: ['Infantry', 'Character'], move: 6, ...SISTER, invuln: 4, wounds: 5, oc: 1,
        models: [{ name: 'Abbess', count: 1, baseRadius: 0.8, weapons: [
          ranged('Inferno pistol', 6, '1', 2, 8, -4, 'D3', [kw.pistol, kw.melta(2)]),
          ranged('Bolt pistol', 12, '1', 2, 4, 0, '1', [kw.pistol]),
          melee('Blessed blade', '5', 2, 5, -2, '2'),
        ] }],
      }),
    },
    {
      id: 'bs-squad', name: 'Sister Squad', abbr: 'SS', role: 'Battleline', sizes: [{ models: 10, points: 105 }],
      template: tpl({
        keywords: ['Infantry'], move: 6, ...SISTER, wounds: 1, oc: 2,
        models: [
          { name: 'Sister Superior', count: 1, baseRadius: 0.63, wounds: 2, weapons: [bolter, melee('Power weapon', '3', 3, 5, -2, '1')] },
          { name: 'Sister (flamer)', count: 1, baseRadius: 0.63, weapons: [flamer, sisterCCW] },
          { name: 'Sister (meltagun)', count: 1, baseRadius: 0.63, weapons: [meltagun, sisterCCW] },
          { name: 'Battle Sister', count: 7, baseRadius: 0.63, weapons: [bolter, sisterCCW] },
        ],
      }),
    },
    {
      id: 'bs-dominion', name: 'Dominion Squad', abbr: 'DS', role: 'Infantry', sizes: [{ models: 5, points: 80 }, { models: 10, points: 150 }],
      template: tpl({
        keywords: ['Infantry'], move: 7, ...SISTER, wounds: 1, oc: 1,
        models: [
          { name: 'Dominion Superior', count: 1, baseRadius: 0.63, wounds: 2, weapons: [bolter, sisterCCW] },
          { name: 'Dominion (meltagun)', count: 4, baseRadius: 0.63, weapons: [meltagun, sisterCCW] },
          { name: 'Dominion Sister', count: 0, baseRadius: 0.63, weapons: [bolter, sisterCCW] },
        ],
      }),
    },
    {
      id: 'bs-heavy', name: 'Heavy Sisters', abbr: 'HS', role: 'Infantry', sizes: [{ models: 5, points: 115 }],
      template: tpl({
        keywords: ['Infantry'], move: 6, ...SISTER, wounds: 1, oc: 1,
        models: [
          { name: 'Heavy Superior', count: 1, baseRadius: 0.63, wounds: 2, weapons: [bolter, sisterCCW] },
          { name: 'Sister (multi-melta)', count: 2, baseRadius: 0.63, weapons: [ranged('Multi-melta', 18, '2', 4, 9, -4, 'D6', [kw.heavy, kw.melta(2)]), sisterCCW] },
          { name: 'Sister (heavy bolter)', count: 2, baseRadius: 0.63, weapons: [ranged('Heavy bolter', 36, '3', 4, 5, -1, '2', [kw.heavy, kw.sustained(1)]), sisterCCW] },
        ],
      }),
    },
    {
      id: 'bs-penitent', name: 'Penitent Sisters', abbr: 'PS', role: 'Infantry', sizes: [{ models: 5, points: 75 }, { models: 10, points: 150 }],
      template: tpl({
        keywords: ['Infantry'], move: 7, toughness: 3, save: 6, invuln: 6, feelNoPain: 5, wounds: 1, leadership: 7, oc: 1,
        models: [
          { name: 'Penitent Overseer', count: 1, baseRadius: 0.63, wounds: 2, weapons: [ranged('Bolt pistol', 12, '1', 3, 4, 0, '1', [kw.pistol]), melee('Scourge', '4', 3, 4, -1, '1')] },
          { name: 'Penitent Sister', count: 4, baseRadius: 0.63, weapons: [melee('Penitent greatblade', '3', 3, 7, -3, '2')] },
        ],
      }),
    },
    {
      id: 'bs-winged', name: 'Winged Sisters', abbr: 'WS', role: 'Infantry', sizes: [{ models: 5, points: 75 }, { models: 10, points: 150 }],
      template: tpl({
        keywords: ['Infantry', 'Fly'], move: 12, ...SISTER, wounds: 1, oc: 1,
        models: [
          { name: 'Winged Superior', count: 1, baseRadius: 0.63, wounds: 2, weapons: [ranged('Twin bolt pistols', 12, '2', 3, 4, 0, '1', [kw.pistol]), melee('Power weapon', '3', 3, 5, -2, '1')] },
          { name: 'Winged Sister', count: 4, baseRadius: 0.63, weapons: [ranged('Twin bolt pistols', 12, '2', 3, 4, 0, '1', [kw.pistol]), sisterCCW] },
        ],
      }),
    },
    {
      id: 'bs-paragon', name: 'Paragon Walkers', abbr: 'PW', role: 'Vehicle', sizes: [{ models: 3, points: 210 }],
      template: tpl({
        keywords: ['Vehicle', 'Walker'], move: 8, toughness: 6, save: 2, invuln: 4, wounds: 4, leadership: 7, oc: 2,
        models: [{ name: 'Paragon Walker', count: 3, baseRadius: 1.0, weapons: [
          ranged('Heavy bolter', 36, '3', 3, 5, -1, '2', [kw.sustained(1)]),
          melee('Paragon war blade', '4', 3, 7, -2, '2'),
        ] }],
      }),
    },
    {
      id: 'bs-flametank', name: 'Flame Tank', abbr: 'FT', role: 'Vehicle', sizes: [{ models: 1, points: 115 }],
      template: tpl({
        keywords: ['Vehicle'], move: 10, toughness: 9, save: 3, invuln: 6, wounds: 10, leadership: 7, oc: 2,
        models: [{ name: 'Flame Tank', count: 1, baseRadius: 2.0, weapons: [
          ranged('Immolation flamers', 12, '2D6', 0, 5, -1, '1', [kw.torrent]),
          ranged('Heavy bolter', 36, '3', 3, 5, -1, '2', [kw.sustained(1)]),
          melee('Armoured hull', '3', 4, 6, 0, '1'),
        ] }],
      }),
    },
  ],
};

// =============================================================== Plague Legion
const plagueBolter = ranged('Plague boltgun', 24, '2', 3, 4, 0, '1', [kw.rapid(1), kw.lethal]);
const plagueKnife = melee('Plague knife', '3', 3, 4, 0, '1', [kw.lethal]);
const ROT = { toughness: 5, save: 3, leadership: 6 } as const;

const PLAGUE_LEGION: Faction = {
  id: 'plague-legion',
  name: 'Plague Legion',
  color: '#a16207',
  altColor: '#65a30d',
  armyRule: {
    name: 'Contagion',
    description: 'Enemy units within contagion range of a Plague Legion unit get -1 Toughness. Range grows each battle round: 3" in round 1, 6" in round 2, 9" from round 3.',
    effects: { contagion: true },
  },
  detachments: [
    { id: 'virulent-host', name: 'Virulent Host', description: 'Contagion range is 3" larger.', effects: { contagionBonus: 3 } },
    { id: 'inexorable', name: 'Inexorable Advance', description: 'Ranged weapons count as Assault: units can shoot after advancing.', effects: { rangedAssault: true } },
  ],
  datasheets: [
    {
      id: 'pl-lord', name: 'Plague Lord', abbr: 'PL', role: 'Character', sizes: [{ models: 1, points: 100 }],
      template: tpl({
        keywords: ['Infantry', 'Character'], move: 5, toughness: 6, save: 2, invuln: 4, wounds: 6, leadership: 6, oc: 1,
        models: [{ name: 'Plague Lord', count: 1, baseRadius: 0.8, weapons: [melee('Plaguereaper', '5', 2, 8, -2, '3', [kw.lethal])] }],
      }),
    },
    {
      id: 'pl-marines', name: 'Rot Marines', abbr: 'RM', role: 'Battleline', sizes: [{ models: 5, points: 90 }, { models: 10, points: 180 }],
      template: tpl({
        keywords: ['Infantry'], move: 5, ...ROT, wounds: 2, oc: 2,
        models: [
          { name: 'Rot Champion', count: 1, baseRadius: 0.63, weapons: [plagueBolter, melee('Plague sword', '4', 3, 5, -2, '1', [kw.lethal])] },
          { name: 'Rot Marine (spewer)', count: 1, baseRadius: 0.63, weapons: [ranged('Plague spewer', 12, 'D6', 0, 5, -1, '1', [kw.torrent]), plagueKnife] },
          { name: 'Rot Marine (blight launcher)', count: 1, baseRadius: 0.63, weapons: [ranged('Blight launcher', 24, '2', 3, 6, -1, '2', [kw.blast]), plagueKnife] },
          { name: 'Rot Marine', count: 2, baseRadius: 0.63, weapons: [plagueBolter, plagueKnife] },
        ],
      }),
    },
    {
      id: 'pl-shamblers', name: 'Shamblers', abbr: 'SH', role: 'Battleline', sizes: [{ models: 10, points: 50 }, { models: 20, points: 100 }],
      template: tpl({
        keywords: ['Infantry'], move: 4, toughness: 3, save: 7, feelNoPain: 5, wounds: 1, leadership: 8, oc: 1,
        models: [{ name: 'Shambler', count: 10, baseRadius: 0.63, weapons: [melee('Improvised weapon', '2', 4, 3, 0, '1')] }],
      }),
    },
    {
      id: 'pl-terminators', name: 'Blight Terminators', abbr: 'BT', role: 'Infantry', sizes: [{ models: 5, points: 185 }],
      template: tpl({
        keywords: ['Infantry'], move: 4, toughness: 6, save: 2, invuln: 4, wounds: 3, leadership: 6, oc: 1,
        models: [{ name: 'Blight Terminator', count: 5, baseRadius: 0.8, weapons: [
          ranged('Combi-bolter', 24, '2', 3, 4, 0, '1', [kw.rapid(2), kw.lethal]),
          melee('Bubotic blade', '3', 3, 5, -2, '1', [kw.lethal]),
        ] }],
      }),
    },
    {
      id: 'pl-shroud', name: 'Shroud Guard', abbr: 'SG', role: 'Infantry', sizes: [{ models: 3, points: 120 }],
      template: tpl({
        keywords: ['Infantry'], move: 4, toughness: 6, save: 2, invuln: 4, wounds: 3, leadership: 6, oc: 1,
        models: [{ name: 'Shroud Guard', count: 3, baseRadius: 0.8, weapons: [
          ranged('Plaguespurt gauntlet', 12, 'D6', 0, 3, 0, '1', [kw.torrent]),
          melee('Manreaper', '3', 2, 8, -2, '3', [kw.sustained(1)]),
        ] }],
      }),
    },
    {
      id: 'pl-drone', name: 'Bloat Drone', abbr: 'BD', role: 'Vehicle', sizes: [{ models: 1, points: 90 }],
      template: tpl({
        keywords: ['Vehicle', 'Fly'], move: 10, toughness: 9, save: 3, wounds: 10, leadership: 6, oc: 3,
        models: [{ name: 'Bloat Drone', count: 1, baseRadius: 1.5, weapons: [
          ranged('Plague spitters', 12, 'D6', 0, 6, -1, '1', [kw.torrent, kw.twin]),
          melee('Plague probe', '4', 3, 6, -1, '2'),
        ] }],
      }),
    },
    {
      id: 'pl-crawler', name: 'Plague Crawler', abbr: 'PC', role: 'Vehicle', sizes: [{ models: 1, points: 180 }],
      template: tpl({
        keywords: ['Vehicle'], move: 10, toughness: 11, save: 2, wounds: 12, leadership: 6, oc: 4,
        models: [{ name: 'Plague Crawler', count: 1, baseRadius: 2.2, weapons: [
          ranged('Plagueburst mortar', 48, 'D6', 4, 8, -1, '2', [kw.blast]),
          ranged('Entropy cannon', 36, '1', 3, 10, -3, 'D6+1'),
          melee('Armoured hull', '4', 4, 8, 0, '1'),
        ] }],
      }),
    },
  ],
};

export const FACTIONS: Faction[] = [SUPER_MARINES_FACTION, GREENSKINS_FACTION, BATTLE_SISTERS, PLAGUE_LEGION];
export const getFaction = (id: string) => FACTIONS.find((f) => f.id === id);
