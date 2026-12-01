import type { Building, MapDef } from '../engine/types';

// Point-symmetric layout around the board centre so both sides get the same terrain.
const W = 60;
const H = 44;
const half: Building[] = [
  { name: 'Ruined Hab', x: 8, y: 14, w: 6, h: 4 },
  { name: 'Shattered Chapel', x: 24, y: 14, w: 5, h: 3 },
  { name: 'Manufactorum', x: 36, y: 12, w: 4, h: 6 },
  { name: 'Bunker', x: 49, y: 15, w: 4, h: 3 },
  { name: 'Watchtower', x: 4, y: 4, w: 4, h: 3 },
  { name: 'Generator', x: 44, y: 5, w: 5, h: 3 },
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
