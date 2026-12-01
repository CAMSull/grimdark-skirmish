# Grimdark Skirmish

A browser-based tabletop wargame simulator (sci-fi skirmish rules in the style of the current 40k edition).

## Run it

```bash
npm install
npm run dev        # open http://localhost:5173
npm test           # engine tests (npx vitest run)
```

## Phase 1 (done)
- One map (Ruined City), two hard-coded armies (Super Marines vs Greenskins)
- 2-player hot-seat: alternate deployment, 5 battle rounds, Command → Movement → Shooting → Charge → Fight
- Movement with pathing around buildings, Advance (D6), Fall Back, engagement range, unit coherency
- Shooting with range and line of sight, cover, hit → wound → save → damage, invulnerable saves, Feel No Pain
- Weapon keywords: Assault, Heavy, Pistol, Rapid Fire X, Sustained Hits X, Lethal Hits, Devastating Wounds, Torrent, Twin-linked, Blast, Melta X
- 2D6 charges with automatic charge moves, fight order (chargers first, then alternating), pile in / consolidate
- Battle-shock tests, objective control (OC), 5 VP per held objective from round 2
- Dice bar under the board (always visible), battle log, right-click tape measure
- Animations: models glide when moving/charging, tracers/lascannon beams/flamers/blasts when shooting, melee lunges, slashes, sparks and recoil, casualties fade out, dice tumble

### Controls
- **Click** a unit to select it. **Drag** a model to move it; **Shift-drag** moves the whole unit.
  While moving, a white outline shows how far the unit can reach, and dragging past it stops the model at the limit
  (measured along the real path around buildings, so near terrain it can stop short of the circle).
- Each base shows a short unit code (e.g. WW = War Walker); hover a model to see the full unit name.
  Gold rings mark characters and squad leaders. Codes are the `abbr` field in `src/data/armies.ts`.
- **Right-click drag** measures distance.
- When shooting, click an enemy unit to point every weapon that can reach it at that unit, or pick targets per weapon in the side panel.

## Project layout
```
src/engine/    rules engine — pure TypeScript, no UI (types, geometry/LOS/pathing, combat, game flow)
src/data/      factions/datasheets, army lists, maps (plain data, edit freely)
src/bot/       single-player AI
src/ui/        React UI + canvas board
```
The engine never touches the UI: every action is `(state, …) => { ok, state } | { ok: false, error }`,
and dice use a seeded RNG stored in the state. The bot (Phase 4) and online play will build on this.

## Armies and the army builder
Four factions (generic names, approximate stats — all plain data in `src/data/factions.ts`):

| Faction | Army rule | Detachments |
|---|---|---|
| Super Marines | — | Strike Force (re-roll hit 1s) · Vanguard Spearhead (shoot after advancing) |
| Greenskins | — | War Horde (+1 to wound in melee on the charge) · Dakka Crew (ranged Sustained Hits 1) |
| Battle Sisters | Shield of Faith (6+ invulnerable save) | Hallowed Martyrs (+1 to hit when below starting strength) · Bringers of Flame (ranged re-roll hit 1s, Torrent +1 S) |
| Plague Legion | Contagion (enemies within 3"/6"/9" in rounds 1/2/3+ get -1 Toughness) | Virulent Host (+3" contagion) · Inexorable Advance (shoot after advancing) |

**Army Builder** (home screen): pick a faction, detachment and points limit (500–2000), add units in the sizes
each datasheet allows, and save. Lists must have a Character, stay within points, and have at most 3 of a datasheet
(6 for Battleline) to be used in a battle. Saved armies live in this browser's storage. Each faction also has a
ready-made ~1000 pt army. Before each game both sides (or you and the bot) pick an army.

## Single player bot
Pick **Single Player** on the home screen, then choose your army and the bot's army.
The bot (`src/bot/bot.ts`) is rules-based: it only uses the same engine actions a human can, one at a time,
scoring its options each step:
- **Deployment:** spreads units across the zone; melee and fast units forward, gunners into ruins.
- **Movement:** classes each unit as melee or shooter. Melee units close on the nearest enemy; shooters take
  objectives, hold ones they're on, and heavy weapons settle into ruins. Advances only when it won't need to
  charge/shoot. Falls back from fights it's losing with shooting units.
- **Shooting:** assigns each weapon to the target where its expected damage is worth the most (finishing
  off units, killing dangerous ones), accounting for cover and avoiding obvious overkill.
- **Charges:** weighs the 2D6 odds of making it against the damage it would deal and take.
- **Fights:** picks the fighter/target pair with the best expected damage.
It doesn't plan several turns ahead, screen, or bait, so expect a decent but beatable opponent.

## Terrain (11th edition style ruins)
Each ruin is a **terrain area** (the dashed footprint); the walls drawn inside are just decoration.

Confirmed 11th edition rules (from published rules summaries):
- **Benefit of cover is -1 to hit** for ranged attacks (no longer +1 to the save). Infantry/Beasts/Swarms get it when
  every model is at least partly within a terrain area; any unit gets it when sight to it is partly blocked by terrain.
- **Hidden:** Infantry/Beasts/Swarms in terrain that did not shoot this player turn or the previous one cannot be
  shot from more than 15" away (dotted cyan ring on the board).
- Hit modifiers are capped at ±1, so e.g. Heavy's +1 cancels cover's -1.

**Assumptions — not yet verified against the 11th edition rulebook**, please correct if your book differs:
- Infantry (and Fly units) move freely into and through ruins; Vehicles and Monsters can't enter them.
- Sight is blocked when drawn *through* a ruin's terrain area, but not into or out of an area the observer or
  target is (partly) within.
- Not modelled yet: objectives as terrain features, climbing / upper floors, plunging fire.

## Simplifications in Phase 1 (to revisit)
- Moving through enemy engagement range mid-path isn't checked; only the end position is.
- "Partly blocked sight" cover: granted when most of the target's models aren't fully visible to the shooters.
- Wounds go to an already-wounded model first, otherwise the defending unit's last model (the defender doesn't choose yet).
- Melee: each model uses its best weapon against the target automatically.
- No characters leading units, stratagems, or detachment rules yet.
