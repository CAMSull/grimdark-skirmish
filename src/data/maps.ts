import type { Building, MapDef } from '../engine/types';

// Ruins (terrain areas). Point-symmetric around the board centre so both sides get the same terrain.
const W = 60;
const H = 44;
const half: Building[] = [
  { name: 'Ruined Hab', x: 8, y: 14, w: 7, h: 5 },
  { name: 'Shattered Chapel', x: 23, y: 13, w: 6, h: 4 },
  { name: 'Manufactorum', x: 36, y: 11, w: 5, h: 7 },
  { name: 'Ruined Bunker', x: 49, y: 15, w: 5, h: 4 },
  { name: 'Watchtower', x: 3, y: 3, w: 5, h: 4 },
  { name: 'Generator Ruin', x: 44, y: 4, w: 6, h: 4 },
];
const mirrored = half.map((b) => ({ ...b, x: W - b.x - b.w, y: H - b.y - b.h }));

export const RUINED_CITY: MapDef = {
  name: 'Ruined City',
  width: W,
  height: H,
  buildings: [...half, ...mirrored],
  objectives: [
    { id: 1, x: 30, y: 22 },
    { id: 2, x: 14, y: 22 },
    { id: 3, x: 46, y: 22 },
    { id: 4, x: 20, y: 6 },
    { id: 5, x: 40, y: 38 },
  ],
  // Player 1 deploys at the bottom, Player 2 at the top.
  deployZones: [
    { x: 0, y: 32, w: W, h: 12 },
    { x: 0, y: 0, w: W, h: 12 },
  ],
};
