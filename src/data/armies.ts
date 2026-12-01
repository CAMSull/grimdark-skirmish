import type { ArmyDef, Weapon, WeaponKeyword } from '../engine/types';

// Hard-coded armies for Phase 1. Stats are in the style of the tabletop game but
// with generic names. Edit freely — everything here is plain data.

export const kw = {
  assault: { kind: 'assault' } as WeaponKeyword,
  heavy: { kind: 'heavy' } as WeaponKeyword,
  pistol: { kind: 'pistol' } as WeaponKeyword,
  torrent: { kind: 'torrent' } as WeaponKeyword,
  blast: { kind: 'blast' } as WeaponKeyword,
  lethal: { kind: 'lethalHits' } as WeaponKeyword,
  devastating: { kind: 'devastatingWounds' } as WeaponKeyword,
  twin: { kind: 'twinLinked' } as WeaponKeyword,
  sustained: (value: number): WeaponKeyword => ({ kind: 'sustainedHits', value }),
  rapid: (value: number): WeaponKeyword => ({ kind: 'rapidFire', value }),
  melta: (value: number): WeaponKeyword => ({ kind: 'melta', value }),
};

export const ranged = (
  name: string, range: number, attacks: string, skill: number, strength: number, ap: number, damage: string,
  keywords: WeaponKeyword[] = [],
): Weapon => ({ name, type: 'ranged', range, attacks, skill, strength, ap, damage, keywords });

export const melee = (
  name: string, attacks: string, skill: number, strength: number, ap: number, damage: string,
  keywords: WeaponKeyword[] = [],
): Weapon => ({ name, type: 'melee', range: 0, attacks, skill, strength, ap, damage, keywords });

// ---------------- Super Marines ----------------
const boltRifle = ranged('Bolt rifle', 24, '2', 3, 4, -1, '1', [kw.assault, kw.heavy]);
const heavyBoltPistol = ranged('Heavy bolt pistol', 18, '1', 3, 4, -1, '1', [kw.pistol]);
const marineCCW = melee('Close combat weapon', '3', 3, 4, 0, '1');

export const SUPER_MARINES: ArmyDef = {
  name: 'Super Marines Strike Force',
  faction: 'Super Marines',
  color: '#3b82f6',
  units: [
    {
      id: 'sm-captain', abbr: 'CPT', name: 'Captain', keywords: ['Infantry', 'Character'],
      move: 6, toughness: 4, save: 3, invuln: 4, wounds: 5, leadership: 6, oc: 1,
      models: [{
        name: 'Captain', count: 1, baseRadius: 0.8,
        weapons: [
          ranged('Master-crafted bolt rifle', 24, '2', 2, 4, -1, '2', [kw.assault, kw.heavy]),
          melee('Power sword', '6', 2, 5, -2, '2'),
        ],
      }],
    },
    {
      id: 'sm-battle-a', abbr: 'BSA', name: 'Battle Squad Alpha', keywords: ['Infantry'],
      move: 6, toughness: 4, save: 3, wounds: 2, leadership: 6, oc: 2,
      models: [
        { name: 'Sergeant', count: 1, baseRadius: 0.63, weapons: [boltRifle, melee('Power fist', '3', 3, 8, -2, '2')] },
        { name: 'Battle Brother', count: 4, baseRadius: 0.63, weapons: [boltRifle, marineCCW] },
      ],
    },
    {
      id: 'sm-battle-b', abbr: 'BSB', name: 'Battle Squad Bravo', keywords: ['Infantry'],
      move: 6, toughness: 4, save: 3, wounds: 2, leadership: 6, oc: 2,
      models: [
        { name: 'Sergeant', count: 1, baseRadius: 0.63, weapons: [boltRifle, melee('Power sword', '4', 3, 5, -2, '1')] },
        { name: 'Battle Brother', count: 4, baseRadius: 0.63, weapons: [boltRifle, marineCCW] },
      ],
    },
    {
      id: 'sm-heavy', abbr: 'HF', name: 'Heavy Fire Squad', keywords: ['Infantry'],
      move: 5, toughness: 4, save: 3, wounds: 2, leadership: 6, oc: 1,
      models: [
        { name: 'Sergeant', count: 1, baseRadius: 0.63, weapons: [boltRifle, marineCCW] },
        { name: 'Heavy Gunner (bolter)', count: 2, baseRadius: 0.63, weapons: [ranged('Heavy bolter', 36, '3', 4, 5, -1, '2', [kw.heavy, kw.sustained(1)]), marineCCW] },
        { name: 'Heavy Gunner (lascannon)', count: 2, baseRadius: 0.63, weapons: [ranged('Lascannon', 48, '1', 4, 12, -3, 'D6+1', [kw.heavy]), marineCCW] },
      ],
    },
    {
      id: 'sm-assault', abbr: 'JA', name: 'Jump Assault Squad', keywords: ['Infantry', 'Fly'],
      move: 12, toughness: 4, save: 3, wounds: 2, leadership: 6, oc: 1,
      models: [
        { name: 'Sergeant', count: 1, baseRadius: 0.63, weapons: [heavyBoltPistol, melee('Thunder hammer', '3', 4, 8, -2, '2', [kw.devastating])] },
        { name: 'Assault Marine', count: 4, baseRadius: 0.63, weapons: [heavyBoltPistol, melee('Chainsword', '4', 3, 4, -1, '1')] },
      ],
    },
    {
      id: 'sm-walker', abbr: 'WW', name: 'War Walker', keywords: ['Vehicle', 'Walker'],
      move: 6, toughness: 9, save: 2, wounds: 8, leadership: 6, oc: 3,
      models: [{
        name: 'War Walker', count: 1, baseRadius: 1.2,
        weapons: [
          ranged('Rotary cannon', 24, '6', 3, 6, 0, '1', [kw.devastating]),
          ranged('Heavy flamer', 12, 'D6', 0, 5, -1, '1', [kw.torrent, kw.twin]),
          melee('Walker fist', '5', 3, 12, -2, '3'),
        ],
      }],
    },
  ],
};

// ---------------- Greenskins ----------------
const slugga = ranged('Slugga', 12, '1', 5, 4, 0, '1', [kw.pistol]);
const choppa = melee('Choppa', '3', 3, 4, -1, '1');

const brutes = (id: string, abbr: string, name: string, bossWeapon: ReturnType<typeof melee>) => ({
  id, abbr, name, keywords: ['Infantry'] as ArmyDef['units'][number]['keywords'],
  move: 6, toughness: 5, save: 5, wounds: 1, leadership: 7, oc: 2,
  models: [
    { name: 'Boss Brute', count: 1, baseRadius: 0.63, wounds: 2, weapons: [slugga, bossWeapon] },
    { name: 'Brute', count: 9, baseRadius: 0.63, weapons: [slugga, choppa] },
  ],
});

export const GREENSKINS: ArmyDef = {
  name: 'Greenskin Warband',
  faction: 'Greenskins',
  color: '#65a30d',
  units: [
    {
      id: 'gs-boss', abbr: 'BB', name: 'Big Boss', keywords: ['Infantry', 'Character'],
      move: 6, toughness: 6, save: 4, invuln: 5, wounds: 6, leadership: 6, oc: 1, feelNoPain: 6,
      models: [{
        name: 'Big Boss', count: 1, baseRadius: 1.0,
        weapons: [
          ranged('Kustom shoota', 18, '4', 5, 4, 0, '1', [kw.rapid(2)]),
          melee('Huge choppa', '5', 2, 8, -2, '2', [kw.sustained(1)]),
        ],
      }],
    },
    brutes('gs-mob-a', 'BMR', 'Brute Mob (Red)', melee('Power klaw', '3', 3, 9, -2, '2')),
    brutes('gs-mob-b', 'BMY', 'Brute Mob (Yellow)', melee('Big choppa', '3', 3, 7, -1, '2')),
    {
      id: 'gs-lootas', abbr: 'LG', name: 'Looted Gunners', keywords: ['Infantry'],
      move: 6, toughness: 5, save: 6, wounds: 1, leadership: 7, oc: 1,
      models: [{
        name: 'Gunner', count: 5, baseRadius: 0.63,
        weapons: [ranged('Scrap cannon', 48, '2', 5, 8, -1, '2', [kw.heavy]), melee('Close combat weapon', '2', 3, 4, 0, '1')],
      }],
    },
    {
      id: 'gs-nobs', abbr: 'IN', name: 'Iron-Clad Nobs', keywords: ['Infantry'],
      move: 5, toughness: 6, save: 2, wounds: 3, leadership: 7, oc: 1,
      models: [{
        name: 'Iron-Clad Nob', count: 3, baseRadius: 0.8,
        weapons: [ranged('Kustom shoota', 18, '4', 5, 4, 0, '1', [kw.rapid(2)]), melee('Power klaw', '3', 4, 9, -2, '2')],
      }],
    },
    {
      id: 'gs-truck', abbr: 'ST', name: 'Scrap Truck', keywords: ['Vehicle'],
      move: 12, toughness: 8, save: 4, wounds: 10, leadership: 7, oc: 2,
      models: [{
        name: 'Scrap Truck', count: 1, baseRadius: 2.0,
        weapons: [ranged('Big shoota', 36, '3', 5, 5, 0, '1', [kw.rapid(2)]), melee('Spiked ram', '4', 4, 6, 0, '1')],
      }],
    },
  ],
};
