import { Dice, averageExpr, rollExpr } from './rng';
import type { DiceGroup, DieRoll, Model, UnitState, Weapon } from './types';

export function hasKw(w: Weapon, kind: Weapon['keywords'][number]['kind']): boolean {
  return w.keywords.some((k) => k.kind === kind);
}
export function kwValue(w: Weapon, kind: 'sustainedHits' | 'rapidFire' | 'melta'): number {
  const k = w.keywords.find((x) => x.kind === kind) as { value: number } | undefined;
  return k ? k.value : 0;
}

export function woundTarget(strength: number, toughness: number): number {
  if (strength >= toughness * 2) return 2;
  if (strength > toughness) return 3;
  if (strength === toughness) return 4;
  if (strength * 2 <= toughness) return 6;
  return 5;
}

/** The number needed on a D6 to save, or 7 if no save is possible. (Cover no longer affects saves in 11th.) */
export function saveTarget(save: number, ap: number, invuln: number | undefined): number {
  let armour = save - ap; // ap is negative or 0
  armour = Math.max(armour, 2);
  const best = invuln ? Math.min(armour, invuln) : armour;
  return best > 6 ? 7 : best;
}

export interface FiringModel {
  model: Model;
  halfRange: boolean;
}

export interface AttackContext {
  cover: boolean; // benefit of cover: -1 to hit (ranged)
  remainedStationary: boolean;
  hitModifier: number; // extra situational modifier (e.g. -1 for big guns in engagement)
  // detachment / army rule effects (all optional)
  rerollHitOnes?: boolean;
  strengthBonus?: number;
  toughnessMod?: number; // e.g. -1 from Contagion
  woundModifier?: number; // e.g. +1 on the charge
  extraSustained?: number;
  notes?: string[]; // labels for the hit roll (e.g. "Martyrs +1")
}

export interface AttackResult {
  dice: DiceGroup[];
  summary: string;
  modelsSlain: number;
  damageDealt: number;
  attacks: number;
}

const passes = (roll: number, need: number) => roll !== 1 && (roll === 6 || roll >= need);

function allocate(target: UnitState): Model | undefined {
  const alive = target.models.filter((m) => m.alive);
  return alive.find((m) => m.wounds < m.maxWounds) ?? alive[alive.length - 1];
}

/** Apply `dmg` damage to one model (with Feel No Pain). Returns damage actually lost and whether it died. */
function applyDamage(
  model: Model,
  dmg: number,
  fnp: number | undefined,
  dice: Dice,
  fnpRolls: DieRoll[],
): { lost: number; slain: boolean } {
  let lost = 0;
  for (let i = 0; i < dmg; i++) {
    if (fnp) {
      const r = dice.d6();
      const ok = r >= fnp;
      fnpRolls.push({ value: r, success: ok });
      if (ok) continue;
    }
    lost++;
  }
  const applied = Math.min(lost, model.wounds);
  model.wounds -= applied;
  if (model.wounds <= 0) {
    model.alive = false;
    return { lost: applied, slain: true };
  }
  return { lost: applied, slain: false };
}

/**
 * Resolve one weapon profile's attacks from a set of models against a target unit.
 * Mutates the target unit's models.
 */
export function resolveAttacks(
  weapon: Weapon,
  firers: FiringModel[],
  target: UnitState,
  ctx: AttackContext,
  dice: Dice,
): AttackResult {
  const groups: DiceGroup[] = [];
  const t = target.def;
  const strength = weapon.strength + (ctx.strengthBonus ?? 0);
  const toughness = Math.max(1, t.toughness + (ctx.toughnessMod ?? 0));
  const targetAliveAtStart = target.models.filter((m) => m.alive).length;

  // 1. Number of attacks
  let attacks = 0;
  for (const f of firers) {
    attacks += rollExpr(weapon.attacks, dice);
    if (f.halfRange) attacks += kwValue(weapon, 'rapidFire');
    if (hasKw(weapon, 'blast')) attacks += Math.floor(targetAliveAtStart / 5);
  }

  // 2. Hit rolls
  let hits = 0;
  let autoWounds = 0; // lethal hits
  let hitMod = ctx.hitModifier;
  const modNotes: string[] = [];
  if (ctx.hitModifier) modNotes.push(`${ctx.hitModifier > 0 ? '+' : '−'}${Math.abs(ctx.hitModifier)}`);
  if (hasKw(weapon, 'heavy') && ctx.remainedStationary) { hitMod += 1; modNotes.push('Heavy +1'); }
  if (ctx.cover && weapon.type === 'ranged') { hitMod -= 1; modNotes.push('cover −1'); }
  for (const n of ctx.notes ?? []) modNotes.push(n);
  if (ctx.rerollHitOnes) modNotes.push('re-roll 1s');
  hitMod = Math.max(-1, Math.min(1, hitMod));
  const hitNeed = weapon.skill - hitMod;
  if (hasKw(weapon, 'torrent')) {
    hits = attacks;
  } else {
    const rolls: DieRoll[] = [];
    for (let i = 0; i < attacks; i++) {
      let r = dice.d6();
      let rerolled = false;
      if (r === 1 && ctx.rerollHitOnes) { r = dice.d6(); rerolled = true; }
      const ok = passes(r, hitNeed);
      rolls.push({ value: r, success: ok, rerolled });
      if (!ok) continue;
      if (r === 6 && hasKw(weapon, 'lethalHits')) autoWounds++;
      else hits++;
      if (r === 6) hits += kwValue(weapon, 'sustainedHits') + (ctx.extraSustained ?? 0);
    }
    groups.push({ label: `Hit (${weapon.skill}+${modNotes.length ? `; ${modNotes.join(', ')}` : ''})`, dice: rolls });
  }

  // 3. Wound rolls
  const wMod = Math.max(-1, Math.min(1, ctx.woundModifier ?? 0));
  const wNeed = woundTarget(strength, toughness) - wMod;
  const wRolls: DieRoll[] = [];
  let wounds = autoWounds;
  let devastating = 0;
  for (let i = 0; i < hits; i++) {
    let r = dice.d6();
    let rerolled = false;
    if (!passes(r, wNeed) && hasKw(weapon, 'twinLinked')) {
      r = dice.d6();
      rerolled = true;
    }
    const ok = passes(r, wNeed);
    wRolls.push({ value: r, success: ok, rerolled });
    if (!ok) continue;
    if (r === 6 && hasKw(weapon, 'devastatingWounds')) devastating++;
    else wounds++;
  }
  const wNotes = [
    strength !== weapon.strength ? `S${strength}` : '',
    toughness !== t.toughness ? `T${toughness}, contagion` : '',
    wMod ? `${wMod > 0 ? '+' : '−'}1` : '',
  ].filter(Boolean);
  if (hits > 0) groups.push({ label: `Wound (${wNeed}+${wNotes.length ? `; ${wNotes.join(', ')}` : ''})${autoWounds ? ` +${autoWounds} lethal` : ''}`, dice: wRolls });

  // 4. Saves + damage, one at a time
  const sNeed = saveTarget(t.save, weapon.ap, t.invuln);
  const sRolls: DieRoll[] = [];
  const fnpRolls: DieRoll[] = [];
  let slain = 0;
  let damageDealt = 0;
  const meltaBonus = (k: number) => (firers.some((f) => f.halfRange) ? k : 0);
  for (let i = 0; i < wounds; i++) {
    const model = allocate(target);
    if (!model) break;
    const r = dice.d6();
    const saved = sNeed <= 6 && passes(r, sNeed);
    sRolls.push({ value: r, success: saved });
    if (saved) continue;
    const dmg = rollExpr(weapon.damage, dice) + meltaBonus(kwValue(weapon, 'melta'));
    const res = applyDamage(model, dmg, t.feelNoPain, dice, fnpRolls);
    damageDealt += res.lost;
    if (res.slain) slain++;
  }
  if (wounds > 0)
    groups.push({
      label: sNeed > 6 ? 'Save (none possible)' : `Save (${sNeed}+)`,
      dice: sRolls,
    });

  // 5. Devastating wounds → mortal wounds, which spill over
  for (let i = 0; i < devastating; i++) {
    let mortals = rollExpr(weapon.damage, dice);
    while (mortals > 0) {
      const model = allocate(target);
      if (!model) break;
      const take = Math.min(mortals, model.wounds);
      const res = applyDamage(model, take, t.feelNoPain, dice, fnpRolls);
      damageDealt += res.lost;
      if (res.slain) slain++;
      mortals -= take;
    }
  }
  if (fnpRolls.length) groups.push({ label: `Feel No Pain (${t.feelNoPain}+)`, dice: fnpRolls.map((d) => ({ ...d })) });

  const parts = [`${attacks} attacks`];
  if (!hasKw(weapon, 'torrent')) parts.push(`${hits + autoWounds} hits`);
  parts.push(`${wounds + devastating} wounds`);
  if (devastating) parts.push(`${devastating} devastating`);
  parts.push(`${damageDealt} damage`);
  parts.push(`${slain} slain`);
  return { dice: groups, summary: parts.join(', '), modelsSlain: slain, damageDealt, attacks };
}

/** Expected damage of one attack sequence — used to pick melee weapons and, later, by the bot. */
export function expectedDamage(weapon: Weapon, models: number, target: UnitState, cover = false): number {
  const p = (need: number) => (need > 6 ? 0 : Math.max(1, 7 - Math.max(2, need)) / 6);
  const a = averageExpr(weapon.attacks) * models;
  const hit = hasKw(weapon, 'torrent') ? 1 : p(weapon.skill + (cover && weapon.type === 'ranged' ? 1 : 0));
  const wound = p(woundTarget(weapon.strength, target.def.toughness));
  const unsaved = 1 - p(saveTarget(target.def.save, weapon.ap, target.def.invuln));
  const perHit = Math.min(averageExpr(weapon.damage), target.models.find((m) => m.alive)?.maxWounds ?? 1);
  return a * hit * wound * unsaved * perHit;
}
