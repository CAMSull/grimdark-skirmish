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
- Dice tray, battle log, right-click tape measure
- Animations: models glide when moving/charging, tracers/lascannon beams/flamers/blasts when shooting, sparks in melee, casualties fade out, dice tumble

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
src/data/      armies and maps (plain data, edit freely)
src/ui/        React UI + canvas board
```
The engine never touches the UI: every action is `(state, …) => { ok, state } | { ok: false, error }`,
and dice use a seeded RNG stored in the state. The bot (Phase 4) and online play will build on this.

## Simplifications in Phase 1 (to revisit)
- Buildings block movement and sight completely (infantry can't enter ruins yet).
- Moving through enemy engagement range mid-path isn't checked; only the end position is.
- Cover: a unit gets +1 to its armour save if most of its models aren't fully visible to the shooters.
- Wounds go to an already-wounded model first, otherwise the defending unit's last model (the defender doesn't choose yet).
- Melee: each model uses its best weapon against the target automatically.
- No characters leading units, stratagems, or detachment rules yet.
