// Inside the arcade: what stands where, and which tiles you can't walk on.
// The stations (games, counters) live in @protoimsg/shared — they'll launch
// things — and the furniture around them lives here. The art is the arcade
// pack (arcadePack.ts) where it has the piece, else drawn (arcadeArt.ts) or
// from the OpenPixels sheet.

import { TOWN_ARCADE_LAYOUT } from '@protoimsg/shared';
import type { TownArcadeStationId, TownRect } from '@protoimsg/shared';
import { PACK, PACK_SCALE, type PackId } from './arcadePack';

const A = TOWN_ARCADE_LAYOUT;

/** A rect of the OpenPixels sheet in px: x, y, w, h. */
type SheetRect = readonly [x: number, y: number, w: number, h: number];

/** Furniture from the OpenPixels sheet (the café's and the plants). */
export const ARCADE_SHEET_ART = {
  cooler: [32, 160, 64, 64],
  plant: [227, 176, 27, 42],
  table: [192, 417, 63, 60],
  stoolRed: [486, 230, 20, 20],
  stoolGreen: [486, 294, 20, 20],
} as const satisfies Record<string, SheetRect>;

/** Furniture drawn for the arcade (see arcadeArt.ts). */
export type ArcadePaintedDecor = 'popcorn' | 'soda' | 'scoreboard' | 'restroomSign' | 'chalkboard';

/** Furniture from the arcade's own pack (arcadePack.ts). */
export type ArcadePackDecor = Extract<
  PackId,
  | 'cabinetBlack'
  | 'cabinetBlueIdle'
  | 'vending'
  | 'gumball'
  | 'trash'
  | 'mat'
  | 'door'
  | 'posterMushroom'
  | 'posterChomper'
  | 'posterPlumber'
  | 'posterFighter'
  | 'posterBomber'
>;

export type ArcadeDecorArt = keyof typeof ARCADE_SHEET_ART | ArcadePaintedDecor | ArcadePackDecor;

export interface ArcadeDecor {
  art: ArcadeDecorArt;
  /** Tiles it stands on; it's drawn centred on them, feet on the bottom row. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Walk over it (a sign on the wall, a mat) rather than around it. */
  open?: boolean;
  /** Lies flat on the floor, under everyone (a mat). */
  floor?: boolean;
}

const STOOLS = ['stoolRed', 'stoolGreen'] as const;

/** The pool waitlist's easel: two tiles between the pool table and the air hockey. */
/**
 * The arcade's games you can play from the town (walk up, press E): pool,
 * darts, and the Hopper and Hurdles cabinets (Hurdles where it's switched
 * on). The rest are scenery for now: skee-ball and basketball are being
 * reworked.
 */
/**
 * Hurdles is behind a flag (lib/config's HURDLES_ENABLED, read here directly:
 * config also probes `window`, which the town's tests run without).
 */
const HURDLES_ENABLED = import.meta.env.VITE_RUNNER_ENABLED === 'true';

export const ARCADE_PLAYABLE: ReadonlySet<TownArcadeStationId> = new Set<TownArcadeStationId>([
  'pool',
  'darts',
  'hopper',
  ...(HURDLES_ENABLED ? (['hurdles'] as const) : []),
]);

/**
 * Stations that get a label over them: the games you can play, and the
 * places you use (the restrooms' door, the counters). A game that isn't
 * playable yet is left unlabelled until it is.
 */
export function arcadeStationLabelled(id: TownArcadeStationId): boolean {
  return ARCADE_PLAYABLE.has(id) || id === 'restrooms' || id === 'concessions' || id === 'prizes';
}

export const POOL_CHALKBOARD = { x: 7, y: 9, w: 2, h: 1 } as const;
/** The board's writing area, in px from the easel art's top-left. */
export const CHALKBOARD_TEXT = { x: 6, y: 4, w: 52, h: 32 } as const;

/** Café tables beside the counter, a stool either side of each. */
const CAFE_TABLES: readonly TownRect[] = [
  { x: 18, y: 9, w: 2, h: 2 },
  { x: 22, y: 9, w: 2, h: 2 },
];

/** Posters on the back wall over the concessions, clear of the games' signs. */
const POSTERS: ReadonlyArray<readonly [ArcadePackDecor, number]> = [
  ['posterMushroom', 18],
  ['posterChomper', 19],
  ['posterPlumber', 21],
  ['posterFighter', 22],
  ['posterBomber', 24],
];

export const ARCADE_DECOR: readonly ArcadeDecor[] = [
  // Behind the concessions counter, against the back wall.
  { art: 'vending', x: 18, y: 3, w: 1, h: 1 },
  { art: 'cooler', x: 19, y: 2, w: 2, h: 2 },
  { art: 'popcorn', x: 22, y: 3, w: 1, h: 1 },
  { art: 'soda', x: 23, y: 3, w: 1, h: 1 },
  { art: 'trash', x: 24, y: 3, w: 1, h: 1 },
  // Another cabinet beside the restrooms (more games to come).
  { art: 'cabinetBlack', x: 5, y: 2, w: 1, h: 1 },
  // Mats in front of the cabinets.
  { art: 'mat', x: 7, y: 3, w: 3, h: 1, open: true, floor: true },
  { art: 'mat', x: 11, y: 3, w: 3, h: 1, open: true, floor: true },
  // On the wall: the high scores over the two games, posters, the restrooms.
  { art: 'scoreboard', x: 7, y: 0, w: 3, h: 1, open: true },
  ...POSTERS.map(([art, x]): ArcadeDecor => ({ art, x, y: 0, w: 1, h: 2, open: true })),
  { art: 'door', x: 2, y: 0, w: 1, h: 2, open: true },
  { art: 'restroomSign', x: 3, y: 0, w: 1, h: 1, open: true },
  { art: 'door', x: 4, y: 0, w: 1, h: 2, open: true },
  ...CAFE_TABLES.flatMap((t, i): ArcadeDecor[] => [
    { art: 'table', ...t },
    { art: STOOLS[i % 2] ?? 'stoolRed', x: t.x - 1, y: t.y + 1, w: 1, h: 1 },
    { art: STOOLS[(i + 1) % 2] ?? 'stoolGreen', x: t.x + t.w, y: t.y + 1, w: 1, h: 1 },
  ]),
  // By the prize counter: a gumball machine. A bin by the café and by the door.
  { art: 'gumball', x: 22, y: 14, w: 1, h: 1 },
  { art: 'trash', x: 17, y: 12, w: 1, h: 1 },
  { art: 'trash', x: 15, y: 16, w: 1, h: 1 },
  // Beside the pool table: the waitlist, chalked up on an easel (names drawn by the engine).
  { art: 'chalkboard', ...POOL_CHALKBOARD },
  // Green in the corners.
  { art: 'plant', x: 1, y: A.h - 2, w: 1, h: 1 },
  { art: 'plant', x: A.w - 2, y: A.h - 2, w: 1, h: 1 },
  { art: 'plant', x: 1, y: 2, w: 1, h: 1 },
];

/** Stations drawn with the pack's art, pieces left to right (null: a tile's gap). */
export const STATION_PACK: Partial<Record<TownArcadeStationId, readonly (PackId | null)[]>> = {
  hopper: ['cabinetBlue'],
  hurdles: ['cabinetOrange'],
  // A pair of side-on cabinets, seats facing in across a gap: race each other.
  racer: ['sideBlueR', null, 'sideBlueL'],
  concessions: ['counterL', 'counterM', 'counterM', 'counterM', 'counterM', 'counterM', 'counterR'],
};

/** How tall a station stands in world px (for its sign), drawn from the pack. */
export function stationPackHeight(id: TownArcadeStationId): number | null {
  const pieces = STATION_PACK[id];
  if (!pieces) return null;
  return Math.max(...pieces.map((p) => (p ? PACK[p][3] : 0))) * PACK_SCALE;
}

/**
 * Tiles the arcade's stations and furniture stand on: its stations, the
 * easel, and the furniture — the SCKR plan's (`planned`) when it has one,
 * else the pack's.
 */
export function arcadeBlocks(planned: ReadonlySet<string> | null = null): Set<string> {
  const out = new Set<string>();
  const block = (r: TownRect) => {
    for (let dx = 0; dx < r.w; dx++) {
      for (let dy = 0; dy < r.h; dy++) out.add(`${String(r.x + dx)},${String(r.y + dy)}`);
    }
  };
  for (const r of Object.values(A.stations)) block(r);
  block(POOL_CHALKBOARD);
  if (planned) for (const k of planned) out.add(k);
  else for (const d of ARCADE_DECOR) if (!d.open) block(d);
  return out;
}
