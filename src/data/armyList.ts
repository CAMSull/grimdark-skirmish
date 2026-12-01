// Army lists: what the army builder edits and saves, and how a list becomes a playable ArmyDef.

import type { ArmyDef, UnitDef } from '../engine/types';
import { FACTIONS, getFaction, type Datasheet } from './factions';

export interface ArmyListEntry {
  datasheetId: string;
  models: number; // chosen unit size
}

export interface ArmyList {
  id: string;
  name: string;
  factionId: string;
  detachmentId: string;
  pointsLimit: number;
  units: ArmyListEntry[];
  premade?: boolean;
}

export const POINTS_LIMITS = [500, 1000, 1500, 2000];
export const MAX_COPIES = 3; // per datasheet, Battleline units allow more
export const MAX_COPIES_BATTLELINE = 6;

export function datasheetOf(list: ArmyList, e: ArmyListEntry): Datasheet | undefined {
  return getFaction(list.factionId)?.datasheets.find((d) => d.id === e.datasheetId);
}

export function entryPoints(list: ArmyList, e: ArmyListEntry): number {
  const ds = datasheetOf(list, e);
  return ds?.sizes.find((s) => s.models === e.models)?.points ?? 0;
}

export function listPoints(list: ArmyList): number {
  return list.units.reduce((a, e) => a + entryPoints(list, e), 0);
}

/** Problems that make a list illegal to play. Empty array = good to go. */
export function validateList(list: ArmyList): string[] {
  const errors: string[] = [];
  const faction = getFaction(list.factionId);
  if (!faction) return ['Unknown faction.'];
  if (!faction.detachments.some((d) => d.id === list.detachmentId)) errors.push('Choose a detachment.');
  if (!list.units.length) errors.push('Add some units.');
  const pts = listPoints(list);
  if (pts > list.pointsLimit) errors.push(`Over the points limit (${pts}/${list.pointsLimit}).`);
  const counts = new Map<string, number>();
  for (const e of list.units) counts.set(e.datasheetId, (counts.get(e.datasheetId) ?? 0) + 1);
  for (const [id, n] of counts) {
    const ds = faction.datasheets.find((d) => d.id === id);
    if (!ds) { errors.push(`Unknown unit ${id}.`); continue; }
    const max = ds.role === 'Battleline' ? MAX_COPIES_BATTLELINE : MAX_COPIES;
    if (n > max) errors.push(`Too many ${ds.name} (max ${max}).`);
  }
  if (!list.units.some((e) => datasheetOf(list, e)?.role === 'Character')) errors.push('Include at least one Character to lead the army.');
  return errors;
}

/** Make a unit of the chosen size from a datasheet template (the last model entry grows/shrinks). */
function buildUnit(ds: Datasheet, models: number, id: string, name: string, abbr: string): UnitDef {
  const t = structuredClone(ds.template);
  const fixed = t.models.slice(0, -1).reduce((a, m) => a + m.count, 0);
  const last = t.models[t.models.length - 1];
  last.count = Math.max(0, models - fixed);
  return { ...t, id, name, abbr, models: t.models.filter((m) => m.count > 0) };
}

/** Turn an army list into something the game engine can play. */
export function toArmyDef(list: ArmyList, useAltColor = false): ArmyDef {
  const faction = getFaction(list.factionId);
  if (!faction) throw new Error(`Unknown faction ${list.factionId}`);
  const detachment = faction.detachments.find((d) => d.id === list.detachmentId) ?? faction.detachments[0];
  const totals = new Map<string, number>();
  for (const e of list.units) totals.set(e.datasheetId, (totals.get(e.datasheetId) ?? 0) + 1);
  const seen = new Map<string, number>();
  const units: UnitDef[] = [];
  list.units.forEach((e, i) => {
    const ds = faction.datasheets.find((d) => d.id === e.datasheetId);
    if (!ds) return;
    const n = (seen.get(ds.id) ?? 0) + 1;
    seen.set(ds.id, n);
    const dup = (totals.get(ds.id) ?? 0) > 1;
    units.push(buildUnit(ds, e.models, `${ds.id}-${i}`, dup ? `${ds.name} ${n}` : ds.name, dup ? `${ds.abbr}${n}` : ds.abbr));
  });
  return {
    name: list.name,
    faction: faction.name,
    color: useAltColor ? faction.altColor : faction.color,
    units,
    detachmentName: detachment.name,
    effects: { ...faction.armyRule.effects, ...detachment.effects },
  };
}

// ------------------------------------------------------------------ ready-made armies

const pre = (id: string, name: string, factionId: string, detachmentId: string, units: [string, number][]): ArmyList => ({
  id: `premade-${id}`, name, factionId, detachmentId, pointsLimit: 1000, premade: true,
  units: units.map(([datasheetId, models]) => ({ datasheetId, models })),
});

export const PREMADE_LISTS: ArmyList[] = [
  pre('sm', 'Super Marines Strike Force', 'super-marines', 'strike-force',
    [['sm-captain', 1], ['sm-battle', 10], ['sm-battle', 5], ['sm-battle', 5], ['sm-heavy', 5], ['sm-assault', 10], ['sm-walker', 1], ['sm-walker', 1]]),
  pre('gs', 'Greenskin Warband', 'greenskins', 'war-horde',
    [['gs-boss', 1], ['gs-mob', 20], ['gs-mob', 20], ['gs-mob', 10], ['gs-lootas', 10], ['gs-nobs', 3], ['gs-nobs', 2], ['gs-truck', 1], ['gs-truck', 1]]),
  pre('bs', 'Battle Sisters Crusade', 'battle-sisters', 'hallowed-martyrs',
    [['bs-abbess', 1], ['bs-squad', 10], ['bs-squad', 10], ['bs-squad', 10], ['bs-dominion', 10], ['bs-penitent', 10], ['bs-heavy', 5], ['bs-winged', 5], ['bs-flametank', 1]]),
  pre('pl', 'Plague Legion Host', 'plague-legion', 'virulent-host',
    [['pl-lord', 1], ['pl-marines', 10], ['pl-marines', 5], ['pl-shamblers', 20], ['pl-shamblers', 10], ['pl-terminators', 5], ['pl-drone', 1], ['pl-crawler', 1]]),
];

// ------------------------------------------------------------------ saving (browser storage)

const STORAGE_KEY = 'grimdark-skirmish.armies.v1';

export function loadSavedLists(): ArmyList[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ArmyList[];
    return Array.isArray(parsed) ? parsed.filter((l) => getFaction(l.factionId)) : [];
  } catch {
    return [];
  }
}

export function saveLists(lists: ArmyList[]): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(lists.filter((l) => !l.premade)));
    return true;
  } catch {
    return false;
  }
}

export function newList(factionId = FACTIONS[0].id): ArmyList {
  const f = getFaction(factionId)!;
  return {
    id: `army-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    name: `New ${f.name} army`,
    factionId,
    detachmentId: f.detachments[0].id,
    pointsLimit: 1000,
    units: [],
  };
}
