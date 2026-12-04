import { Container, Graphics, Sprite } from 'pixi.js';
import {
  TOWN_BUILDING_IDS,
  TOWN_SQUARE_LAYOUT,
  TOWN_STATION_STAIRS,
  TOWN_TILE,
} from '@protoimsg/shared';
import type { TownBuildingId, TownRect } from '@protoimsg/shared';
import {
  GREENHOUSE,
  SQUARE_PROPS,
  LOT_LAMPS,
  STATION_FORECOURT,
  STATION_MAP,
  STATION_SIGN,
  type PropArt,
} from './city';
import { gateSlotAt } from './map';
import type { SckrArt, SckrKit, SckrObject, SckrKitStamp } from './sckr';

// The town square in the Cute SCKR art (Modern City, Modern Park, Modern
// City Buildings): the same streets, plaza, buildings and gates as the
// layout in @protoimsg/shared, so collision, doors and the server don't
// change — only how it looks. Drawn at the art's 1:1 zoom, like homes.

const S = TOWN_SQUARE_LAYOUT;
const T = TOWN_TILE;
const GROUND_Z = -10000;
const rowZ = (ty: number): number => (ty + 1) * T - 1;

function inRect(r: TownRect, x: number, y: number): boolean {
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

// ── Ground ──────────────────────────────────────────────────────────────

const onRoad = (x: number, y: number): boolean =>
  S.streets.some((r) => inRect(r, x, y)) ||
  S.avenues.some((r) => inRect(r, x, y)) ||
  inRect(S.carLot, x, y);

/** The nursery's beds: three rows of soil across its garden. */
const GARDEN_ROWS = [1, 4, 7];
const onSoil = (x: number, y: number): boolean => {
  const g = S.garden;
  return x > g.x && x < g.x + g.w - 1 && GARDEN_ROWS.some((r) => y === g.y + r);
};

const GATE_FIRST = Math.min(...S.gateSlots);
const GATE_LAST = Math.max(...S.gateSlots) + 1;

/** Sidewalks: along both sides of each street and avenue, the gate walk, the paths, the shop fronts. */
function onWalk(x: number, y: number): boolean {
  if (onRoad(x, y)) return false;
  if (S.streets.some((st) => y === st.y - 1 || y === st.y + st.h)) return true;
  const top = S.streets[0].y + S.streets[0].h;
  const bottom = S.streets[1].y;
  if (y > top && y < bottom && S.avenues.some((a) => x === a.x - 1 || x === a.x + a.w)) return true;
  if (S.paths.some((p) => inRect(p, x, y))) return true;
  if (inRect(STATION_FORECOURT, x, y)) return true;
  if (y > S.fenceY && y <= S.fenceY + 2 && x >= GATE_FIRST && x <= GATE_LAST) return true;
  // In front of the buildings beside the plaza (the lot and garden begin below).
  const [west, east] = S.avenues;
  return y === S.carLot.y - 1 && (x < west.x || x >= east.x + east.w);
}

const onPlaza = (x: number, y: number): boolean =>
  inRect(S.plaza, x, y) && !S.lawns.some((l) => inRect(l, x, y)) && !onWalk(x, y);

/** Lane lines and zebra crossings, stamped onto the ground. */
export function markings(): SckrKitStamp[] {
  const out: SckrKitStamp[] = [];
  const C = 48;
  const [main] = S.streets;
  const crossesStreet = (x: number, st: TownRect): boolean =>
    S.avenues.some((a) => x === a.x - 1 || x === a.x + a.w) ||
    (st === main && S.paths.some((p) => x >= p.x && x < p.x + p.w));
  for (const st of S.streets) {
    for (let x = st.x; x < st.x + st.w; x++) {
      if (S.avenues.some((a) => x >= a.x && x < a.x + a.w)) continue; // the junction
      if (crossesStreet(x, st)) {
        out.push({ kit: 'sq.zebraStreet', x: x * C, y: st.y * C + 2 });
      } else {
        out.push({ kit: 'sq.lineH', x: x * C, y: (st.y + 1) * C - 6 });
      }
    }
  }
  for (const a of S.avenues) {
    // Its first and last rows cross the streets' sidewalks: plain road there.
    for (let i = 1; i < a.h - 1; i++) {
      const y = (a.y + i) * C;
      if (i === 1 || i === a.h - 2) out.push({ kit: 'sq.zebraAvenue', x: a.x * C + 10, y: y + 4 });
      else out.push({ kit: 'sq.lineV', x: (a.x + 1) * C - 6, y });
    }
  }
  return out;
}

/**
 * The dealer's lot: a bay for each car on show, in two rows facing the
 * lane between them (the cars are at every other tile, see SQUARE_CARS).
 */
function lotBays(): Graphics {
  const L = S.carLot;
  const g = new Graphics();
  const line = 0xe6e6ea;
  const left = (L.x + 0.5) * T;
  const right = left + 5 * 2 * T; // five bays a row
  for (const [top, bottom, edge] of [
    [L.y + 0.5, L.y + 3, L.y + 0.5],
    [L.y + 5, L.y + 7.5, L.y + 7.5],
  ] as const) {
    for (let x = left; x <= right; x += 2 * T) {
      g.rect(x - 1, top * T, 2, (bottom - top) * T).fill({ color: line, alpha: 0.8 });
    }
    g.rect(left - 1, edge * T - 1, right - left + 2, 2).fill({ color: line, alpha: 0.8 });
  }
  g.zIndex = GROUND_Z + 1;
  return g;
}

// ── Buildings ───────────────────────────────────────────────────────────

/** Art px of bare space above a top-floor wall block's cornice. */
const WALL_TOP = 31;

type Wall = 'brick' | 'peach' | 'cream' | 'blue' | 'green';
/** A two-tile shop front (Modern City Buildings), or a one-tile door. */
type Unit = Extract<SckrKit, `sq.unit.${string}` | 'sq.civic' | 'sq.doorWood'>;

export interface Facade {
  /** Rows of flat roof seen from above. */
  roofRows: number;
  wall: Wall;
  /** The ground floor, left to right (2 tiles each; the doors 1). */
  ground?: readonly Unit[];
  /** A whole storefront (4×3) on the ground floor instead, centred. */
  front?: SckrKit;
  /** On the roof: what stands there, by tile column. */
  rooftop?: readonly (readonly [SckrObject, number])[];
}

/** How each building looks (exported for tests). */
export const SQUARE_FACADES: Record<TownBuildingId, Facade> = {
  townHall: {
    roofRows: 1,
    wall: 'cream',
    ground: ['sq.unit.0.10', 'sq.unit.0.6', 'sq.civic', 'sq.unit.0.6', 'sq.unit.0.10'],
    rooftop: [
      ['sq.ac', 1],
      ['sq.ac', 8],
    ],
  },
  arcade: {
    roofRows: 2,
    wall: 'blue',
    ground: ['sq.unit.0.10', 'sq.unit.2.6', 'sq.unit.0.10'],
    rooftop: [
      ['sq.ac2', 1],
      ['sq.ac', 4],
    ],
  },
  theater: {
    roofRows: 2,
    wall: 'brick',
    ground: ['sq.unit.6.8', 'sq.unit.4.10', 'sq.unit.6.8'],
    rooftop: [
      ['sq.solar', 1],
      ['sq.solar', 2],
      ['sq.ac', 4],
    ],
  },
  homeGoods: {
    roofRows: 1,
    wall: 'peach',
    ground: ['sq.unit.6.8', 'sq.unit.2.8'],
    rooftop: [['sq.ac', 2]],
  },
  gallery: {
    roofRows: 2,
    wall: 'green',
    ground: ['sq.unit.10.0', 'sq.unit.2.6'],
    rooftop: [['sq.solar', 1]],
  },
  grocery: {
    roofRows: 1,
    wall: 'cream',
    front: 'sq.frontMart',
    rooftop: [['sq.ac', 4]],
  },
  petStore: {
    roofRows: 2,
    wall: 'peach',
    ground: ['sq.unit.8.8', 'sq.unit.10.8'],
    rooftop: [['sq.ac2', 1]],
  },
  carDealer: {
    roofRows: 2,
    wall: 'blue',
    ground: ['sq.unit.0.6', 'sq.unit.2.6', 'sq.unit.0.6'],
    rooftop: [['sq.ac', 4]],
  },
  mechanic: {
    roofRows: 1,
    wall: 'brick',
    ground: ['sq.unit.6.6', 'sq.doorWood'],
  },
  nursery: {
    roofRows: 1,
    wall: 'green',
    front: 'sq.frontGreen',
  },
};

/**
 * How far down each building's rect its roof's front edge is, in rows: the
 * roof starts a little way down its first row (it meets the walls' cornice),
 * so the edge is that much below its last roof row. The name board stands
 * right on it, along the top of the front.
 */
export const SCKR_ROOF_ROWS: Record<TownBuildingId, number> = Object.fromEntries(
  TOWN_BUILDING_IDS.map((id) => [id, SQUARE_FACADES[id].roofRows + WALL_TOP / 48]),
) as Record<TownBuildingId, number>;

export function unitWidth(u: Unit): number {
  return u === 'sq.doorWood' ? 1 : 2;
}

/**
 * A building on its rect: a flat roof (seen from above, with what stands
 * on it), its walls floor by floor, and the shop floor along the bottom
 * two rows — the door in the middle, on the sidewalk.
 */
function buildFacade(art: SckrArt, id: TownBuildingId): Container {
  const r = S.buildings[id];
  const f = SQUARE_FACADES[id];
  const node = new Container();
  const put = (s: Sprite, dx: number, dy: number) => {
    s.position.set(dx * T, dy * T);
    node.addChild(s);
  };
  // The roof: a slab with its edges (baked one tile bigger all round).
  const roof = art.bake(`roof:${String(r.w)}x${String(f.roofRows)}`, r.w + 2, f.roofRows + 2, [
    { tile: 'sq.roof', covers: (x, y) => x > 0 && y > 0 && x <= r.w && y <= f.roofRows },
  ]);
  // It meets the walls' cornice, which starts a little way down its block.
  put(roof, -1, -1 + WALL_TOP / 48);
  // The walls, two rows a floor (the top floor with its cornice).
  const cols: number[] = [];
  for (let c = 0; c < r.w; c += 2) cols.push(Math.min(c, r.w - 2));
  // An odd number of rows: the last floor overlaps the one above it.
  for (let row = f.roofRows; row < r.h; row += 2) {
    const kit: SckrKit = row === f.roofRows ? `sq.wall.${f.wall}.top` : `sq.wall.${f.wall}`;
    for (const c of cols) put(art.kit(kit), c, Math.min(row, r.h - 2));
  }
  // The shop floor.
  const ground = r.h - 2;
  if (f.front) {
    put(art.kit(f.front), (r.w - 4) / 2, r.h - 3);
  } else if (f.ground) {
    let c = 0;
    for (const u of f.ground) {
      put(art.kit(u), c, ground);
      c += unitWidth(u);
    }
  }
  // What stands on the roof, near its front edge. Anything taller than the
  // roof is deep (a dish on a one-row roof) would stick out past its back,
  // so it isn't put up there.
  const roofTop = (WALL_TOP / 48) * T;
  const roofFront = (f.roofRows + WALL_TOP / 48) * T - 3;
  for (const [obj, c] of f.rooftop ?? []) {
    if (art.objectHeight(obj) > roofFront - roofTop) continue;
    const s = art.object(obj);
    s.position.set((c + 0.5) * T, roofFront);
    node.addChild(s);
  }
  node.position.set(r.x * T, r.y * T);
  node.zIndex = rowZ(r.y + r.h - 1);
  return node;
}

/** What you glimpse through the greenhouse's glass: the leafy, shady inside. */
const GREENHOUSE_INSIDE = 0x6f9a7e;

/** The greenhouse: a glass gable over three bays of panes, the doors in the middle. */
function buildGreenhouse(art: SckrArt): Container {
  const g = GREENHOUSE;
  const node = new Container();
  // Art px: 4 tiles wide, 5 tall (the roof's top row rises above its tiles).
  const parts: readonly (readonly [SckrKit, number, number])[] = [
    ['sq.gh.roof', 0, 0],
    ['sq.gh.left', 0, 96],
    ['sq.gh.right', 144, 96],
    ['sq.gh.door', 48, 109],
  ];
  // Behind the glass (it's partly see-through): the inside, in its outline —
  // the gable, then the walls down to the ground — so the panes show a
  // glimpse of green inside, not the lawn behind, and nothing between them.
  const k = T / 48;
  const inside = new Graphics()
    .poly([95 * k, 1 * k, 189 * k, 43 * k, 189 * k, 240 * k, 2 * k, 240 * k, 2 * k, 43 * k])
    .fill(GREENHOUSE_INSIDE);
  node.addChild(inside);
  for (const [kit, x, y] of parts) {
    const s = art.kit(kit);
    s.position.set(x * k, y * k);
    node.addChild(s);
  }
  node.position.set(g.x * T, (g.y + g.h - 5) * T);
  node.zIndex = rowZ(g.y + g.h - 1);
  return node;
}

/** How far (world px) a building's shadow falls to its right, and how dark it is. */
const SHADOW_REACH = 14;
const SHADOW_ALPHA = 0.22;

/**
 * Each building's shadow on the ground down its right side, the light
 * coming from the top left: it gives the flat fronts some depth.
 */
function buildingShadows(): Graphics {
  const g = new Graphics();
  // A building's roof starts a row below its tiles' top (the greenhouse's gable rises to it).
  const rects = [
    ...TOWN_BUILDING_IDS.map((id) => ({ ...S.buildings[id], drop: 1 })),
    { ...GREENHOUSE, drop: 0 },
  ];
  for (const r of rects) {
    const x = (r.x + r.w) * T;
    const top = (r.y + r.drop) * T + SHADOW_REACH;
    const bottom = (r.y + r.h) * T;
    g.poly([x, top - SHADOW_REACH, x + SHADOW_REACH, top, x + SHADOW_REACH, bottom, x, bottom]);
  }
  g.fill({ color: 0x000000, alpha: SHADOW_ALPHA });
  g.zIndex = GROUND_Z + 1;
  return g;
}

/**
 * Downtown Station's way in: stairs down into the ground (you walk onto
 * the top step to go down), its sign beside them and the network map.
 */
function buildStationEntrance(art: SckrArt): Container[] {
  const st = TOWN_STATION_STAIRS;
  const stairs = art.object('sq.metroStairs');
  stairs.anchor.set(0.5, 0);
  stairs.position.set((st.x + st.w / 2) * T, st.y * T);
  // In the ground: everyone walks over it (or down it).
  stairs.zIndex = GROUND_Z + 1;
  const sign = stand(art, 'sq.metroSign', STATION_SIGN);
  const map = stand(art, 'sq.metroMap', STATION_MAP);
  return [stairs, sign, map];
}

// ── Props, scenery ──────────────────────────────────────────────────────

const PROP_SCKR: Record<PropArt, SckrObject> = {
  toolChest: 'sq.dumpster',
  tires: 'sq.cone',
  bush: 'sq.shrub',
  tree: 'sq.treeRound',
  bigTree: 'sq.treeBig',
  fern: 'sq.fern',
  plant: 'sq.treePot',
  flowers: 'sq.rose',
};

/** An object standing on a rect of tiles: centred, its feet on the bottom row. */
function stand(art: SckrArt, id: SckrObject, r: TownRect, z = rowZ(r.y + r.h - 1)): Sprite {
  const s = art.object(id);
  s.position.set((r.x + r.w / 2) * T, (r.y + r.h) * T - 2);
  s.zIndex = z;
  return s;
}

/** Lamps around the plaza (scenery: they stand at its corners, out of the way). */
const LAMPS: readonly (readonly [number, number])[] = [
  [S.plaza.x, S.plaza.y],
  [S.plaza.x + S.plaza.w - 1, S.plaza.y],
  [S.plaza.x, S.plaza.y + S.plaza.h - 1],
  [S.plaza.x + S.plaza.w - 1, S.plaza.y + S.plaza.h - 1],
];

/**
 * The square: ground, buildings, props, fountain, benches, lamps, the
 * signpost (when there are more neighborhoods to list) and the gate row.
 */
export function buildSckrSquare(art: SckrArt): Container[] {
  const ground = art.bake(
    'square',
    S.w,
    S.h,
    [
      { tile: 'grass', covers: () => true },
      { kit: 'sq.road', covers: onRoad },
      { tile: 'sq.walk', covers: onWalk },
      { tile: 'sq.plaza', covers: onPlaza },
      { tile: 'sq.soil', covers: onSoil },
    ],
    markings(),
  );
  ground.zIndex = GROUND_Z;
  const out: Container[] = [ground, lotBays()];

  out.push(buildingShadows());
  for (const id of TOWN_BUILDING_IDS) out.push(buildFacade(art, id));
  out.push(buildGreenhouse(art));
  out.push(...buildStationEntrance(art));
  for (const p of SQUARE_PROPS) {
    const s = stand(art, PROP_SCKR[p.art], p);
    if (p.flip) s.scale.x = -s.scale.x;
    out.push(s);
  }
  out.push(stand(art, 'sq.fountain', S.fountain));
  for (const b of S.benches) out.push(stand(art, 'sq.benchWood', b));
  for (const [x, y] of LAMPS) out.push(stand(art, 'sq.lamp', { x, y, w: 1, h: 1 }));
  for (const r of LOT_LAMPS) out.push(stand(art, 'sq.lamp', r));
  return out;
}

/**
 * The square's parts that depend on the gate row: the signpost (when there
 * are more neighborhoods than gates) and the fence along the top, closed
 * gates fenced over. Redrawn on their own when the row changes.
 */
export function buildSckrGateRow(
  art: SckrArt,
  openSlots: ReadonlySet<number>,
  hasSignpost: boolean,
): Container[] {
  const out: Container[] = [];
  if (hasSignpost) out.push(stand(art, 'sq.signpost', { ...S.signpost, w: 1, h: 1 }));

  // The fence along the top, closed gates fenced over.
  for (let x = 1; x < S.w - 1; x++) {
    const slot = gateSlotAt(x, S.fenceY);
    if (slot !== null && openSlots.has(slot)) continue;
    const s = art.object('fence.iron');
    s.position.set((x + 0.5) * T, (S.fenceY + 1) * T);
    s.zIndex = rowZ(S.fenceY);
    out.push(s);
  }
  return out;
}
