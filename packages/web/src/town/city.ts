// The town square's streets and buildings, composed from the OpenPixels
// sheet (the same one as the rest of town, see openpixels.ts). Pure data —
// which sheet tile goes where — so the engine draws it and tests can check
// it against the layout in @protoimsg/shared.

import { TOWN_SQUARE_LAYOUT, TOWN_STATION_STAIRS } from '@protoimsg/shared';
import type { TownBuildingId, TownRect } from '@protoimsg/shared';
import { carRect, type CarArt, type ParkedCar } from './cars';
import type { TrafficLoop } from './traffic';

/** A tile of the sheet by (column, row); `flip` mirrors it left–right. */
export type Cell = readonly [col: number, row: number, flip?: boolean];

const S = TOWN_SQUARE_LAYOUT;

// ── Ground ──────────────────────────────────────────────────────────────

const WALK: Cell = [12, 0]; // sidewalk paving
const WALK_CURB: Cell = [11, 0]; // sidewalk along a street (curb on its lower edge)
const STREET_TOP: Cell = [8, 27];
const STREET_BOTTOM: Cell = [8, 28];
const AVENUE_LEFT: Cell = [8, 26];
const AVENUE_RIGHT: Cell = [9, 26];
/** Plain asphalt, 2×2: junctions and the car lot. */
const JUNCTION: readonly (readonly Cell[])[] = [
  [
    [10, 27],
    [11, 27],
  ],
  [
    [10, 28],
    [11, 28],
  ],
];
/** Zebra crossings: across a street (one column), across an avenue (one row). */
const CROSS_STREET_TOP: Cell = [9, 27];
const CROSS_STREET_BOTTOM: Cell = [9, 28];
const CROSS_AVENUE: readonly Cell[] = [
  [8, 25],
  [9, 25],
];
const PLAZA: Cell = [14, 16];
const SOIL: Cell = [5, 15];

/** The nursery's beds: three rows of soil across its garden, paths between. */
const GARDEN_ROWS = [1, 4, 7];
function gardenRow(x: number, y: number): boolean {
  const g = S.garden;
  return x > g.x && x < g.x + g.w - 1 && GARDEN_ROWS.some((r) => y === g.y + r);
}

function inRect(r: TownRect, x: number, y: number): boolean {
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

export interface GroundTile {
  x: number;
  y: number;
  cell: Cell;
}

/** Rows of sidewalk along each street: one above it, one below. */
function sidewalkRows(): number[] {
  return S.streets.flatMap((s) => [s.y - 1, s.y + s.h]);
}

/** Columns of sidewalk either side of each avenue. */
function sidewalkCols(): number[] {
  return S.avenues.flatMap((a) => [a.x - 1, a.x + a.w]);
}

/** The ground tile at (x, y) in the square, if it isn't grass. */
function groundAt(x: number, y: number): Cell | null {
  for (const st of S.streets) {
    if (!inRect(st, x, y)) continue;
    const row = y - st.y;
    // Where an avenue meets the street: plain asphalt.
    const avenue = S.avenues.find((a) => x >= a.x && x < a.x + a.w);
    if (avenue && (avenue.y === st.y + st.h || avenue.y + avenue.h === st.y)) {
      return JUNCTION[row]?.[(x - avenue.x) % 2] ?? null;
    }
    // Zebra crossings beside each junction, and where the gate paths cross.
    const crossing =
      S.avenues.some((a) => x === a.x - 1 || x === a.x + a.w) ||
      S.paths.some((p) => st === S.streets[0] && x >= p.x && x < p.x + p.w);
    if (crossing) return row === 0 ? CROSS_STREET_TOP : CROSS_STREET_BOTTOM;
    return row === 0 ? STREET_TOP : STREET_BOTTOM;
  }
  for (const a of S.avenues) {
    if (!inRect(a, x, y)) continue;
    const col = x - a.x;
    // The avenue cuts through the sidewalk rows; zebras just inside them.
    if (y === a.y + 1 || y === a.y + a.h - 2) return CROSS_AVENUE[col] ?? null;
    return col === 0 ? AVENUE_LEFT : AVENUE_RIGHT;
  }
  if (sidewalkRows().includes(y)) return WALK_CURB;
  if (S.paths.some((p) => inRect(p, x, y))) return WALK;
  if (inRect(STATION_FORECOURT, x, y)) return WALK;
  const top = S.streets[0].y + S.streets[0].h;
  const bottom = S.streets[1].y - 1;
  if (y > top && y < bottom && sidewalkCols().includes(x)) return WALK;
  if (inRect(S.plaza, x, y)) return S.lawns.some((l) => inRect(l, x, y)) ? null : PLAZA;
  if (gardenRow(x, y)) return SOIL;
  if (inRect(S.carLot, x, y)) {
    return JUNCTION[(y - S.carLot.y) % 2]?.[(x - S.carLot.x) % 2] ?? null;
  }
  // Sidewalk in front of the buildings beside the plaza (the lot and garden begin below it).
  if (y === S.carLot.y - 1 && (x < S.avenues[0].x || x >= S.avenues[1].x + S.avenues[1].w)) {
    return WALK;
  }
  return null;
}

/** Every non-grass ground tile in the square. */
export function squareGround(): GroundTile[] {
  const out: GroundTile[] = [];
  for (let y = 0; y < S.h; y++) {
    for (let x = 0; x < S.w; x++) {
      const cell = groundAt(x, y);
      if (cell) out.push({ x, y, cell });
    }
  }
  return out;
}

/** Paved (street, sidewalk, plaza, lot): nothing grows here. */
export function isPaved(x: number, y: number): boolean {
  return groundAt(x, y) !== null;
}

// ── Buildings ───────────────────────────────────────────────────────────

export interface BuildingArt {
  /** Rows top to bottom, each as wide as the building; null leaves a gap. */
  rows: readonly (readonly (Cell | null)[])[];
  /** Rows from the top that are roof (drawn untinted). */
  roofRows: number;
  /** Colour multiplied into the walls, giving one facade many looks. */
  tint?: number;
}

/** A corrugated roof `w` wide, two rows deep (its vent unit on the right). */
function roof(w: number): Cell[][] {
  return [24, 25].map((r) =>
    Array.from({ length: w }, (_, i): Cell => {
      if (i === 0) return [0, r];
      if (i === w - 1) return [3, r];
      return [i % 2 === 1 ? 1 : 2, r];
    }),
  );
}

/** A row mirrored about the building's centre: the left half, then it flipped. */
function mirrored(left: readonly Cell[], w: number): Cell[] {
  const half = left.slice(0, Math.floor(w / 2));
  const right = [...half].reverse().map(([c, r, f]): Cell => [c, r, !f]);
  const mid = w % 2 === 1 ? [left[half.length] ?? left[half.length - 1]] : [];
  return [...half, ...(mid.filter(Boolean) as Cell[]), ...right];
}

/** A long band of windows across a blue wall. */
function windowBand(w: number): Cell[] {
  return mirrored(
    Array.from({ length: w }, (_, i): Cell => (i === 0 ? [0, 23] : [1, 23])),
    w,
  );
}

/** A floor of separate windows on a blue wall. */
function windowRow(w: number): Cell[] {
  return mirrored(
    Array.from({ length: w }, (_, i): Cell => (i === 0 ? [0, 26] : i === 1 ? [1, 26] : [2, 26])),
    w,
  );
}

/** The ground floor of a blue wall, glass double doors in the middle. */
function glassFront(w: number): Cell[] {
  const door = Math.floor(w / 2) - 1;
  return Array.from({ length: w }, (_, i): Cell => {
    if (i === door) return [7, 23];
    if (i === door + 1) return [8, 23];
    if (i === 0) return [4, 23];
    if (i === w - 1) return [6, 23];
    return [5, 23];
  });
}

/** The sheet's blue house (4 wide), rows 24–28: roof, two floors, door. */
const BLUE_HOUSE: Cell[][] = [24, 25, 26, 27, 28].map((r) => [0, 1, 2, 3].map((c): Cell => [c, r]));

/** The sheet's yellow shop (4 wide), rows 25–28: roof, then a floor with its door. */
const YELLOW_HOUSE: Cell[][] = [25, 26, 27, 28].map((r) => [4, 5, 6, 7].map((c): Cell => [c, r]));

/**
 * A storefront, two tiles a unit: flat roof (row 33), an upper floor
 * (row 34, repeated `floors` times) and the shop floor (row 35).
 */
function storefront(units: readonly number[], floors = 1): Cell[][] {
  const rows = [33, ...Array.from({ length: floors }, () => 34), 35];
  return rows.map((r) =>
    units.flatMap((c): Cell[] => [
      [c, r],
      [c + 1, r],
    ]),
  );
}

/** Storefront units by the column they start at. */
const AWNING = 7; // brown windows, striped awning
const OFFICE = 9; // white, dark glass

export const BUILDING_ART: Record<TownBuildingId, BuildingArt> = {
  townHall: {
    rows: [
      ...roof(10),
      windowBand(10),
      windowRow(10),
      windowBand(10),
      windowRow(10),
      glassFront(10),
    ],
    roofRows: 2,
  },
  arcade: {
    rows: [...roof(6), windowBand(6), windowRow(6), windowBand(6), glassFront(6)],
    roofRows: 2,
    tint: 0xf0a8ff,
  },
  theater: {
    rows: [...roof(6), windowBand(6), windowBand(6), windowRow(6), glassFront(6)],
    roofRows: 2,
    tint: 0xffb69c,
  },
  gallery: { rows: storefront([OFFICE, OFFICE], 2), roofRows: 1 },
  homeGoods: { rows: BLUE_HOUSE, roofRows: 2, tint: 0xffe2b0 },
  grocery: { rows: storefront([AWNING, AWNING, AWNING], 2), roofRows: 1 },
  petStore: { rows: YELLOW_HOUSE, roofRows: 2 },
  carDealer: {
    rows: [...roof(6), windowBand(6), glassFront(6)],
    roofRows: 2,
    tint: 0xd8e4ff,
  },
  // A garage door, then the office's glass front.
  mechanic: {
    rows: [33, 34, 35].map((r): Cell[] => [
      [11, r],
      [11, r],
      [12, r],
    ]),
    roofRows: 1,
  },
  nursery: { rows: YELLOW_HOUSE, roofRows: 2, tint: 0xc4f5b0 },
};

/** Where a building's door is: the middle of its front (bottom) row. */
export function buildingFront(id: TownBuildingId): { x: number; y: number } {
  const r = S.buildings[id];
  return { x: r.x + Math.floor(r.w / 2), y: r.y + r.h - 1 };
}

// ── Props: a garage's tires, the nursery's garden, trees ────────────────

export const PROP_ART = {
  toolChest: [960, 768, 16, 32],
  tires: [1000, 802, 16, 23],
  bush: [77, 590, 40, 40],
  tree: [0, 583, 64, 57],
  bigTree: [0, 480, 96, 96],
  fern: [576, 480, 32, 32],
  plant: [227, 176, 27, 42],
  flowers: [612, 644, 40, 44],
} as const satisfies Record<string, readonly [x: number, y: number, w: number, h: number]>;

export type PropArt = keyof typeof PROP_ART;

export interface Prop {
  art: PropArt;
  /** Tiles it covers (and blocks); it's drawn centred on them, feet on the bottom row. */
  x: number;
  y: number;
  w: number;
  h: number;
  flip?: boolean;
  /** Drawn smaller than the sheet's art. */
  scale?: number;
}

const L = S.carLot;
const G = S.garden;

export const SQUARE_PROPS: readonly Prop[] = [
  // Beside the garage: tires stacked by the door, the tool chest.
  { art: 'tires', x: 8, y: 17, w: 1, h: 1 },
  { art: 'toolChest', x: 8, y: 18, w: 1, h: 1 },
  // The nursery's garden: plants for sale along its beds, big trees at the back.
  ...GARDEN_ROWS.flatMap((r, i) =>
    Array.from(
      { length: 5 },
      (_, j): Prop => ({
        art: (['fern', 'bush', 'flowers'] as const)[(i + j) % 3] ?? 'fern',
        x: G.x + 2 + j * 2,
        y: G.y + r,
        w: 1,
        h: 1,
      }),
    ),
  ),
  { art: 'plant', x: S.buildings.nursery.x - 1, y: S.buildings.nursery.y + 3, w: 1, h: 1 },
  { art: 'plant', x: S.buildings.nursery.x + 4, y: S.buildings.nursery.y + 3, w: 1, h: 1 },
  // Shade on the plaza's lawns, and trees in town's quiet corners.
  ...S.lawns.map(
    (l, i): Prop => ({
      art: 'tree',
      x: i % 2 === 0 ? l.x + 1 : l.x + l.w - 3,
      y: l.y + 1,
      w: 2,
      h: 1,
    }),
  ),
  ...S.lawns.map(
    (l, i): Prop => ({
      art: 'bush',
      x: i % 2 === 0 ? l.x + l.w - 2 : l.x + 1,
      y: l.y + l.h - 2,
      w: 1,
      h: 1,
    }),
  ),
  { art: 'tree', x: 4, y: 34, w: 2, h: 1 },
  { art: 'bigTree', x: 13, y: 34, w: 3, h: 2 },
  { art: 'tree', x: 20, y: 35, w: 2, h: 1 },
  { art: 'bush', x: 34, y: 35, w: 1, h: 1 },
  { art: 'bigTree', x: 38, y: 34, w: 3, h: 2 },
  { art: 'tree', x: 48, y: 35, w: 2, h: 1 },
];

/** The dealer's showroom cars, two rows facing the lane between them. */
const LOT_CARS: readonly CarArt[] = [
  'redConvertible',
  'silverSports',
  'yellowSports',
  'blueSports',
  'purpleMuscle',
  'orangeMuscle',
  'whiteSports',
  'redRoadster',
  'silverCoupe',
  'orangeStripes',
];

/**
 * Cars parked around the square: on the dealer's lot, in at the mechanic,
 * and the food trucks along the plaza's south edge. Everything else on the
 * roads is driving (SQUARE_TRAFFIC).
 */
export const SQUARE_CARS: readonly ParkedCar[] = [
  ...LOT_CARS.map(
    (art, i): ParkedCar => ({
      art,
      x: L.x + 1 + (i % 5) * 2,
      y: i < 5 ? L.y + 1 : L.y + 5,
      facing: i < 5 ? 'down' : 'up',
    }),
  ),
  // Pulled in at the garage, waiting on its repairs.
  { art: 'rusty', x: 12, y: 17, facing: 'up' },
  // Lunch on the plaza: food trucks either side of the fountain's path.
  { art: 'iceCream', x: S.plaza.x + 2, y: S.plaza.y + S.plaza.h - 1, facing: 'right' },
  { art: 'taco', x: S.plaza.x + 7, y: S.plaza.y + S.plaza.h - 1, facing: 'right' },
  { art: 'pizza', x: S.plaza.x + 13, y: S.plaza.y + S.plaza.h - 1, facing: 'right' },
  { art: 'foodTruck', x: S.plaza.x + 18, y: S.plaza.y + S.plaza.h - 1, facing: 'right' },
];

const [WEST_AVE, EAST_AVE] = S.avenues;
const [MAIN, SOUTH] = S.streets;

/**
 * Traffic: two laps round the plaza's block, one each way, each in its own
 * lane (driving on the right), so the two never meet. Clockwise on the
 * inner lanes — east on Main, down the east avenue, west on South, up the
 * west avenue — and anticlockwise on the outer ones.
 */
export const SQUARE_TRAFFIC: readonly TrafficLoop[] = [
  {
    corners: [
      [WEST_AVE.x + 1, MAIN.y + 1],
      [EAST_AVE.x, MAIN.y + 1],
      [EAST_AVE.x, SOUTH.y],
      [WEST_AVE.x + 1, SOUTH.y],
    ],
    cars: [
      'taxi',
      'blueHatch',
      'schoolBus',
      'maroonSedan',
      'redSedan',
      'silverSedan',
      'mini',
      'blueBeetle',
    ],
  },
  {
    corners: [
      [EAST_AVE.x + 1, MAIN.y],
      [WEST_AVE.x, MAIN.y],
      [WEST_AVE.x, SOUTH.y + 1],
      [EAST_AVE.x + 1, SOUTH.y + 1],
    ],
    cars: [
      'beigeSedan',
      'vwVan',
      'navySedan',
      'greenSuv',
      'movingTruck',
      'copperHatch',
      'purpleWagon',
      'woodPickup',
    ],
  },
];

/**
 * The nursery's greenhouse, right beside it (scenery: its glass roof rises
 * a row above these tiles, which it stands on).
 */
export const GREENHOUSE: TownRect = {
  x: S.buildings.nursery.x + S.buildings.nursery.w + 1,
  y: S.buildings.nursery.y,
  w: 4,
  h: 4,
};

/** Paving around the top of Downtown Station's stairs, off Second Street's sidewalk. */
export const STATION_FORECOURT: TownRect = { x: 24, y: 33, w: 8, h: 3 };

/**
 * Streetlamps round the dealer's lot: its corners, and halfway down its far
 * side (the near side, by the avenue, is the way in).
 */
export const LOT_LAMPS: readonly TownRect[] = [
  { x: L.x, y: L.y, w: 1, h: 1 },
  { x: L.x + L.w - 1, y: L.y, w: 1, h: 1 },
  { x: L.x, y: L.y + Math.floor(L.h / 2), w: 1, h: 1 },
  { x: L.x, y: L.y + L.h - 1, w: 1, h: 1 },
  { x: L.x + L.w - 1, y: L.y + L.h - 1, w: 1, h: 1 },
];

/** Downtown Station's network map, beside its stairs on the other side. */
export const STATION_MAP: TownRect = {
  x: TOWN_STATION_STAIRS.x + TOWN_STATION_STAIRS.w,
  y: TOWN_STATION_STAIRS.y,
  w: 2,
  h: 1,
};

/** Downtown Station's sign, beside the top of its stairs. */
export const STATION_SIGN: TownRect = {
  x: TOWN_STATION_STAIRS.x - 1,
  y: TOWN_STATION_STAIRS.y,
  w: 1,
  h: 1,
};

/** Tiles the square's buildings and props stand on (not walkable). */
export function cityBlocks(): Set<string> {
  const out = new Set<string>();
  const block = (r: TownRect) => {
    for (let dx = 0; dx < r.w; dx++) {
      for (let dy = 0; dy < r.h; dy++) out.add(`${String(r.x + dx)},${String(r.y + dy)}`);
    }
  };
  for (const r of Object.values(S.buildings)) block(r);
  block(GREENHOUSE);
  block(TOWN_STATION_STAIRS);
  block(STATION_SIGN);
  block(STATION_MAP);
  for (const r of LOT_LAMPS) block(r);
  for (const p of SQUARE_PROPS) block(p);
  for (const c of SQUARE_CARS) block(carRect(c));
  return out;
}
