import { Container, Graphics, Sprite } from 'pixi.js';
import {
  TOWN_ARCADE_LAYOUT,
  TOWN_ARCADE_STATION_IDS,
  TOWN_BUILDING_IDS,
  TOWN_HOME_LAYOUT,
  TOWN_INTERIOR_LAYOUTS,
  TOWN_LAYOUTS,
  TOWN_NEIGHBORHOOD_LAYOUT,
  TOWN_OLD_TOWN_LAYOUT,
  TOWN_SHOP_IDS,
  TOWN_SHOP_KINDS,
  TOWN_SQUARE_LAYOUT,
  TOWN_TILE,
  townBuiltin,
  townFootprint,
  townRotation,
  townSceneInterior,
} from '@protoimsg/shared';
import type {
  TownArcadeStationId,
  TownBuildingId,
  TownGate,
  TownPlacement,
  TownSceneKind,
  TownShopId,
} from '@protoimsg/shared';
import {
  ARCADE_DECOR,
  ARCADE_SHEET_ART,
  arcadeStationLabelled,
  POOL_CHALKBOARD,
  STATION_PACK,
  stationPackHeight,
  type ArcadePaintedDecor,
} from './arcade';
import { DECOR_ART, STATION_ART, type Painting } from './arcadeArt';
import { PACK, type ArcadePack, type PackId } from './arcadePack';
import { BUILDING_ART, PROP_ART, SQUARE_CARS, SQUARE_PROPS, squareGround, type Prop } from './city';
import { carRect, type ParkedCar, type TownCars } from './cars';
import { barrierAt, gateSlotAt } from './map';
import { ART_SCALE, PIECE_FRAMES, type FrameId, type OpenPixels } from './openpixels';

// Each scene's walls, fence, house and ground, composed from the OpenPixels
// sheet (see openpixels.ts); the square's streets and buildings are laid out
// in city.ts. The bench, lamppost and wardrobe are still
// hand-drawn on a 16-px grid, until open art turns up for them.
const U = TOWN_TILE / 16;
const T = TOWN_TILE;

const WOOD = 0x6b4426;
const WOOD_DARK = 0x4a2e19;
const LAMP_SHADE = 0xf5d48f;
const LAMP_GLOW = 0xffc477;
const WINDOW_LIT = 0xf2c46b;
const WINDOW_LIT_HOT = 0xfbe3a4;
const IRON = 0x3a3646;
const IRON_LIGHT = 0x58536a;

/** Pixel-grid rect: units of U inside the tile at (tx, ty). */
function px(
  g: Graphics,
  tx: number,
  ty: number,
  x: number,
  y: number,
  w: number,
  h: number,
  color: number,
): void {
  g.rect(tx * T + x * U, ty * T + y * U, w * U, h * U).fill(color);
}

/** Depth for something standing on tile row `ty`: sorts with whoever's there. */
const rowZ = (ty: number): number => (ty + 1) * T - 1;
const GROUND_Z = -4500;
const FLOOR_Z = -10000;
const RUG_Z = -4400;

/** A frame on a tile, its depth set by the row it stands on. */
function tileSprite(art: OpenPixels, id: FrameId, tx: number, ty: number, flip = false): Sprite {
  const s = art.sprite(id, tx * T, ty * T, flip);
  s.zIndex = rowZ(ty);
  return s;
}

// ── Hand-drawn pieces (no open art yet) ─────────────────────────────────

function drawBench(g: Graphics, r: { x: number; y: number; w: number }): void {
  for (let i = 0; i < r.w; i++) {
    const l = i === 0 ? 1 : 0;
    const right = i === r.w - 1 ? 15 : 16;
    px(g, r.x + i, r.y, l, 3, right - l, 3, WOOD);
    px(g, r.x + i, r.y, l, 7, right - l, 3, WOOD);
    px(g, r.x + i, r.y, l, 6, right - l, 1, WOOD_DARK);
    px(g, r.x + i, r.y, l, 10, right - l, 1, WOOD_DARK);
  }
  px(g, r.x, r.y, 2, 11, 2, 4, WOOD_DARK); // legs
  px(g, r.x + r.w - 1, r.y, 12, 11, 2, 4, WOOD_DARK);
}

function drawLamppost(g: Graphics, x: number, y: number): void {
  // A tall post: the lantern stands well above its tile.
  px(g, x, y, 5, 13, 6, 3, IRON); // foot
  px(g, x, y, 7, -12, 2, 25, IRON);
  px(g, x, y, 4, -18, 8, 7, IRON);
  px(g, x, y, 5, -17, 6, 5, LAMP_SHADE);
  px(g, x, y, 6, -20, 4, 2, IRON_LIGHT);
}

/**
 * The wardrobe: an open clothes rack two tiles wide, standing a tile taller
 * than its row. A shelf on top for hats, a rail to hang things from, and a
 * low shelf for shoes and whatever else. Drawn with its feet on tile (0, 0).
 */
function drawWardrobe(g: Graphics): void {
  px(g, 0, 0, 1, 14, 30, 2, WOOD_DARK); // feet
  px(g, 0, 0, 1, -16, 3, 30, WOOD); // posts
  px(g, 0, 0, 28, -16, 3, 30, WOOD);
  px(g, 0, 0, 3, -16, 1, 30, WOOD_DARK);
  px(g, 0, 0, 28, -16, 1, 30, WOOD_DARK);
  px(g, 0, 0, 0, -18, 32, 3, WOOD); // hat shelf
  px(g, 0, 0, 0, -15, 32, 1, WOOD_DARK);
  px(g, 0, 0, 4, -11, 24, 1, IRON_LIGHT); // rail
  px(g, 0, 0, 4, -10, 24, 1, IRON);
  px(g, 0, 0, 1, 9, 30, 3, WOOD); // low shelf
  px(g, 0, 0, 1, 12, 30, 1, WOOD_DARK);
}

/** Where an item can go on the wardrobe: on a shelf, or hung from the rail. */
export type WardrobeSpotKind = 'top' | 'hang' | 'shelf';

export interface WardrobeSpot {
  kind: WardrobeSpotKind;
  /** Centre x, in px from the wardrobe's left edge. */
  x: number;
  /** A shelf spot: the shelf's surface (items stand on it). Hung: the hook (items hang below). */
  y: number;
  /** The most room an item may take, px. */
  w: number;
  h: number;
}

/** The wardrobe's spots, in px from its top-left tile (`display` slots: 7). */
export const WARDROBE_SPOTS: readonly WardrobeSpot[] = [
  { kind: 'top', x: 9 * U, y: -18 * U, w: 12 * U, h: 9 * U },
  { kind: 'top', x: 23 * U, y: -18 * U, w: 12 * U, h: 9 * U },
  { kind: 'hang', x: 8 * U, y: -9 * U, w: 8 * U, h: 17 * U },
  { kind: 'hang', x: 16 * U, y: -9 * U, w: 8 * U, h: 17 * U },
  { kind: 'hang', x: 24 * U, y: -9 * U, w: 8 * U, h: 17 * U },
  { kind: 'shelf', x: 10 * U, y: 9 * U, w: 12 * U, h: 8 * U },
  { kind: 'shelf', x: 22 * U, y: 9 * U, w: 12 * U, h: 8 * U },
];

/** Which spot suits an rpg.actor item category. */
function spotKindFor(category: string): WardrobeSpotKind {
  if (category === 'headwear') return 'top';
  if (['feet', 'lefthand', 'righthand', 'inventory'].includes(category)) return 'shelf';
  return 'hang';
}

/**
 * Give each item a spot, in the order chosen: its own kind of spot if one
 * is free, else whatever's left (hung first). Returns spot index per item
 * (-1: no room).
 */
export function arrangeWardrobe(categories: readonly string[]): number[] {
  const taken = new Set<number>();
  const fallback: WardrobeSpotKind[] = ['hang', 'shelf', 'top'];
  return categories.map((category) => {
    for (const kind of [spotKindFor(category), ...fallback]) {
      const i = WARDROBE_SPOTS.findIndex((s, j) => s.kind === kind && !taken.has(j));
      if (i >= 0) {
        taken.add(i);
        return i;
      }
    }
    return -1;
  });
}

// ── Placed pieces ───────────────────────────────────────────────────────

/**
 * One placed piece. Pieces with sheet art are sprites: centred on their
 * tiles, and a piece taller than its tiles stands on the bottom row (a plant,
 * a nightstand against the wall). Turned pieces turn about their centre.
 * Null for pieces drawn elsewhere (the pumpkins' own sprite) or unknown ones.
 */
export function drawPlacement(art: OpenPixels | null, p: TownPlacement): Container | null {
  const def = townBuiltin(p.builtin);
  const fp = townFootprint(p);
  if (!def || !fp || !p.builtin) return null;
  const z = def.solid ? rowZ(p.y + fp.h - 1) : RUG_Z;
  const frames = PIECE_FRAMES[p.builtin];
  if (frames && art) {
    const node = new Container();
    let x = 0;
    for (const id of frames) {
      const s = art.sprite(id, x, 0);
      x += s.width;
      node.addChild(s);
    }
    const w = node.width;
    const h = node.height;
    const turns = townRotation(p);
    const cx = (p.x + fp.w / 2) * T;
    node.pivot.set(w / 2, h / 2);
    node.rotation = (turns * Math.PI) / 2;
    // Unturned and taller than its tiles: stand it on the bottom row.
    const tall = turns === 0 && h > fp.h * T;
    const cy = tall ? (p.y + fp.h) * T - h / 2 - 2 : (p.y + fp.h / 2) * T;
    node.position.set(cx, cy);
    node.zIndex = z;
    return node;
  }
  if (p.builtin === 'wardrobe') {
    // Never turned: a container (so its items can sit in it) on its tiles.
    const node = new Container();
    const g = new Graphics();
    drawWardrobe(g);
    node.addChild(g);
    node.position.set(p.x * T, p.y * T);
    node.zIndex = z;
    return node;
  }
  if (p.builtin === 'bench' || p.builtin === 'lamppost') {
    const g = new Graphics();
    if (p.builtin === 'lamppost') drawLamppost(g, 0, 0);
    else drawBench(g, { x: 0, y: 0, w: def.w });
    // Drawn unturned at the origin, then turned and moved onto its tiles.
    const turns = townRotation(p);
    g.pivot.set((def.w * T) / 2, (def.h * T) / 2);
    g.rotation = (turns * Math.PI) / 2;
    g.position.set((p.x + fp.w / 2) * T, (p.y + fp.h / 2) * T);
    g.zIndex = z;
    return g;
  }
  return null;
}

// More lamps than this add no light, only work.
const MAX_LAMPS = 8;

/**
 * Lamplight from every nightstand in a home: many faint stacked pools, so
 * the falloff reads as a glow rather than rings. Null when there's no lamp.
 */
export function buildLampGlow(placements: readonly TownPlacement[]): Container | null {
  const lamps = placements.filter((p) => p.builtin === 'nightstand').slice(0, MAX_LAMPS);
  if (lamps.length === 0) return null;
  const glow = new Graphics();
  for (const lamp of lamps) {
    const lx = lamp.x * T + T / 2;
    const ly = lamp.y * T + T / 3;
    // About three tiles of light, fading out.
    for (let r = 3.3 * T; r > 0.4 * T; r -= 0.3 * T) {
      glow.circle(lx, ly, r).fill({ color: LAMP_GLOW, alpha: 0.022 });
    }
  }
  glow.zIndex = 100_000; // over everything, it's light
  glow.eventMode = 'none';
  return glow;
}

// ── Walls (home) ────────────────────────────────────────────────────────

/** A horizontal wall run on row `ty`, from tile x0 up to (not incl.) x1. */
function wallRun(art: OpenPixels, x0: number, x1: number, ty: number, out: Container[]): void {
  for (let tx = x0; tx < x1; tx++) {
    const id: FrameId =
      tx === x0 ? 'wallL' : tx === x1 - 1 ? 'wallR' : tx % 2 === 0 ? 'wallM1' : 'wallM2';
    out.push(tileSprite(art, id, tx, ty));
  }
}

/** A vertical wall run down column `tx`: the same pieces, turned a quarter. */
function wallColumn(art: OpenPixels, tx: number, y0: number, y1: number, out: Container[]): void {
  for (let ty = y0; ty < y1; ty++) {
    const id: FrameId =
      ty === y0 ? 'wallL' : ty === y1 - 1 ? 'wallR' : ty % 2 === 0 ? 'wallM1' : 'wallM2';
    const s = art.sprite(id, 0, 0);
    s.anchor.set(0.5);
    s.rotation = Math.PI / 2;
    s.position.set(tx * T + T / 2, ty * T + T / 2);
    s.zIndex = rowZ(ty);
    out.push(s);
  }
}

function buildHome(art: OpenPixels): Container[] {
  const H = TOWN_HOME_LAYOUT;
  const out: Container[] = [];
  const floor = art.tiled('floor', 1, 2, H.w - 2, H.h - 3);
  floor.zIndex = FLOOR_Z;
  const doorway = art.tiled('floor', H.door.x, H.door.y, H.door.w, 1);
  doorway.zIndex = FLOOR_Z;
  out.push(floor, doorway);
  for (let tx = H.door.x; tx < H.door.x + H.door.w; tx++) {
    const mat = art.sprite('mat', tx * T, (H.door.y - 1) * T);
    mat.zIndex = GROUND_Z;
    out.push(mat);
  }
  // Back wall: the run along the top, wallpaper below it.
  wallRun(art, 0, H.w, 0, out);
  for (let tx = 1; tx < H.w - 1; tx++) {
    const id: FrameId = tx === 1 ? 'paperL' : tx === H.w - 2 ? 'paperR' : 'paperM';
    out.push(tileSprite(art, id, tx, 1));
  }
  // Sides, then the front either side of the door.
  wallColumn(art, 0, 1, H.h, out);
  wallColumn(art, H.w - 1, 1, H.h, out);
  wallRun(art, 1, H.door.x, H.door.y, out);
  wallRun(art, H.door.x + H.door.w, H.w - 1, H.door.y, out);
  return out;
}

// ── Outdoors ────────────────────────────────────────────────────────────

/** Fence on every fence tile: horizontal runs, or vertical ones on the sides. */
function buildFence(
  art: OpenPixels,
  kind: TownSceneKind,
  w: number,
  h: number,
  isVertical: (tx: number, ty: number) => boolean,
  isClosedGate: (tx: number, ty: number) => boolean = () => false,
): Container[] {
  const out: Container[] = [];
  for (let tx = 0; tx < w; tx++) {
    for (let ty = 0; ty < h; ty++) {
      if (barrierAt(kind, tx, ty) !== 'fence' && !isClosedGate(tx, ty)) continue;
      if (isVertical(tx, ty)) {
        const s = art.sprite('fenceV', 0, ty * T);
        s.x = tx * T + (T - s.width) / 2;
        s.zIndex = rowZ(ty);
        out.push(s);
      } else {
        const s = art.sprite('fenceH', tx * T, 0);
        s.y = ty * T + T - s.height - 4;
        s.zIndex = rowZ(ty);
        out.push(s);
      }
    }
  }
  return out;
}

/**
 * The neighborhood house: the sheet's cottage, widened by repeating its
 * middle. Two roof rows; the upper wall carries the windows, and the door
 * (a double door, one leaf per doorway tile) spans both wall rows.
 */
function buildHouse(art: OpenPixels): Container[] {
  const { house, door } = TOWN_NEIGHBORHOOD_LAYOUT;
  const out: Container[] = [];
  const left: FrameId[] = ['houseL0', 'houseL1', 'houseL2', 'houseL3'];
  const right: FrameId[] = ['houseR0', 'houseR1', 'houseR2', 'houseR3'];
  const middle = (row: number, col: number): FrameId => {
    if (row === 0) return col % 2 === 1 ? 'roofA0' : 'roofB0';
    if (row === 1) return col % 2 === 1 ? 'roofA1' : 'roofB1';
    return row === 2 ? 'wallUpper' : 'wallLower';
  };
  for (let row = 0; row < house.h; row++) {
    const ty = house.y + row;
    for (let col = 0; col < house.w; col++) {
      const tx = house.x + col;
      const id = col === 0 ? left[row] : col === house.w - 1 ? right[row] : middle(row, col);
      if (id) out.push(tileSprite(art, id, tx, ty));
    }
  }
  const upper = house.y + house.h - 2;
  for (const col of [1, house.w - 3]) out.push(tileSprite(art, 'window', house.x + col, upper));
  for (let tx = door.x; tx < door.x + door.w; tx++) {
    out.push(tileSprite(art, 'doorTop', tx, upper), tileSprite(art, 'door', tx, door.y));
  }
  return out;
}

function buildNeighborhood(art: OpenPixels): Container[] {
  const N = TOWN_NEIGHBORHOOD_LAYOUT;
  // A sand path from the front door down to the gate.
  const path = art.tiled('sand', N.gate.x, N.door.y + 1, N.gate.w, N.gate.y - N.door.y);
  path.zIndex = GROUND_Z;
  const out: Container[] = [path];
  const f = N.fence;
  return [
    ...out,
    ...buildHouse(art),
    ...buildFence(
      art,
      'neighborhood',
      N.w,
      N.h,
      (tx, ty) => (tx === f.x || tx === f.x + f.w - 1) && ty !== f.y && ty !== f.y + f.h - 1,
    ),
  ];
}

/** A building: its tiles as one node, walls tinted, standing on its front row. */
function buildBuilding(art: OpenPixels, id: TownBuildingId): Container {
  const r = SL.buildings[id];
  const spec = BUILDING_ART[id];
  const node = new Container();
  spec.rows.forEach((row, dy) => {
    row.forEach((c, dx) => {
      if (!c) return;
      const s = art.cell(c[0], c[1], dx * T, dy * T, c[2]);
      if (spec.tint !== undefined && dy >= spec.roofRows) s.tint = spec.tint;
      node.addChild(s);
    });
  });
  node.position.set(r.x * T, r.y * T);
  node.zIndex = rowZ(r.y + r.h - 1);
  return node;
}

/** A prop centred on its tiles, its feet on their bottom row. */
function buildProp(art: OpenPixels, p: Prop): Sprite {
  const [, , aw, ah] = PROP_ART[p.art];
  const scale = ART_SCALE * (p.scale ?? 1);
  const w = Math.round(aw * scale);
  const h = Math.round(ah * scale);
  const s = new Sprite(art.rect(PROP_ART[p.art]));
  s.width = w;
  s.height = h;
  if (p.flip) s.scale.x = -s.scale.x;
  const x = Math.round((p.x + p.w / 2) * T - w / 2);
  s.position.set(p.flip ? x + w : x, (p.y + p.h) * T - h - 2);
  s.zIndex = rowZ(p.y + p.h - 1);
  return s;
}

/** The square's parked cars (the lot, the garage, the food trucks). */
export function buildParkedCars(cars: TownCars): Sprite[] {
  return SQUARE_CARS.map((c) => buildCar(cars, c));
}

/** A parked car, sorted with the row its back end is on. */
function buildCar(cars: TownCars, c: ParkedCar): Sprite {
  const s = cars.sprite(c);
  const r = carRect(c);
  s.zIndex = rowZ(r.y + r.h - 1);
  return s;
}

function buildSquare(
  art: OpenPixels,
  openSlots: ReadonlySet<number>,
  hasSignpost: boolean,
  cars: TownCars | null,
): Container[] {
  const S = TOWN_SQUARE_LAYOUT;
  // A walk along the gate row; sidewalks lead down from it into town.
  const first = Math.min(...S.gateSlots);
  const last = Math.max(...S.gateSlots) + 1;
  const walk = art.tiled('sand', first, S.fenceY + 1, last - first + 1, 2);
  // Streets, sidewalks, the plaza, the lot and the garden's beds: one baked layer.
  const streets = art.bake(
    'square-streets',
    S.w,
    S.h,
    squareGround().map((g) => ({ x: g.x, y: g.y, col: g.cell[0], row: g.cell[1] })),
  );
  const ground: Container[] = [walk, streets];
  for (const g of ground) g.zIndex = GROUND_Z;

  const fountain = art.sprite('well', 0, 0);
  fountain.position.set(
    (S.fountain.x + S.fountain.w / 2) * T - fountain.width / 2,
    (S.fountain.y + S.fountain.h) * T - fountain.height,
  );
  fountain.zIndex = rowZ(S.fountain.y + S.fountain.h - 1);
  const benches = S.benches.map((b) => {
    const g = new Graphics();
    drawBench(g, b);
    g.zIndex = rowZ(b.y);
    return g;
  });
  // The signpost only stands when it has neighborhoods to list.
  const signpost: Container[] = [];
  if (hasSignpost) {
    const s = art.sprite('sign', 0, 0);
    s.position.set((S.signpost.x + 0.5) * T - s.width / 2, (S.signpost.y + 1) * T - s.height);
    s.zIndex = rowZ(S.signpost.y);
    signpost.push(s);
  }
  return [
    ...ground,
    ...TOWN_BUILDING_IDS.map((id) => buildBuilding(art, id)),
    ...SQUARE_PROPS.map((p) => buildProp(art, p)),
    ...(cars ? SQUARE_CARS.map((c) => buildCar(cars, c)) : []),
    fountain,
    ...benches,
    ...signpost,
    ...buildFence(
      art,
      'square',
      S.w,
      S.h,
      () => false,
      (tx, ty) => {
        const slot = gateSlotAt(tx, ty);
        return slot !== null && !openSlots.has(slot);
      },
    ),
  ];
}

// ── Arcade ──────────────────────────────────────────────────────────────

/** A painting standing on its tiles: centred, feet on the bottom row (walls: flush). */
function placePainting(
  art: OpenPixels,
  key: string,
  p: Painting,
  r: { x: number; y: number; w: number; h: number },
  onWall = false,
): Sprite {
  const s = art.paint(key, p);
  s.position.set(
    Math.round((r.x + r.w / 2) * T - p.w / 2),
    (r.y + r.h) * T - p.h - (onWall ? 0 : 2),
  );
  return s;
}

/** The arcade pack's pieces side by side, centred on their tiles, standing on the bottom row. */
function placePack(
  pack: ArcadePack,
  pieces: readonly (PackId | null)[],
  r: { x: number; y: number; w: number; h: number },
  centerY = false,
): Container {
  const node = new Container();
  let x = 0;
  for (const id of pieces) {
    // A gap: one tile of nothing.
    if (!id) {
      x += T;
      continue;
    }
    const s = pack.sprite(id, x, 0);
    x += s.width;
    node.addChild(s);
  }
  const w = x;
  const h = node.height;
  node.position.set(
    Math.round((r.x + r.w / 2) * T - w / 2),
    centerY ? Math.round((r.y + r.h / 2) * T - h / 2) : (r.y + r.h) * T - h,
  );
  return node;
}

/** The arcade's walls and floor from its pack: navy back wall, black walls with grey trim. */
function buildArcadeShell(pack: ArcadePack): Container[] {
  const A = TOWN_ARCADE_LAYOUT;
  const out: Container[] = [];
  const floor = pack.tiled('floor', 1, 2, A.w - 2, A.h - 3);
  floor.zIndex = FLOOR_Z;
  const doorway = pack.tiled('floor', A.door.x, A.door.y, A.door.w, 1);
  doorway.zIndex = FLOOR_Z;
  out.push(floor, doorway);
  const piece = (id: PackId, tx: number, ty: number) => {
    const s = pack.sprite(id, tx * T, ty * T);
    s.zIndex = rowZ(ty);
    out.push(s);
  };
  for (let tx = 1; tx < A.w - 1; tx++) {
    piece('wallTop', tx, 0);
    piece('wallFace', tx, 1);
  }
  piece('cornerTL', 0, 0);
  piece('cornerTR', A.w - 1, 0);
  for (let ty = 1; ty < A.h - 1; ty++) {
    piece('wallL', 0, ty);
    piece('wallR', A.w - 1, ty);
  }
  piece('cornerBL', 0, A.h - 1);
  piece('cornerBR', A.w - 1, A.h - 1);
  for (let tx = 1; tx < A.w - 1; tx++) {
    if (tx < A.door.x || tx >= A.door.x + A.door.w) piece('wallBottom', tx, A.h - 1);
  }
  return out;
}

/**
 * Without its own art: the sheet's walls, as at home, on a plain floor — the
 * arcade without its pack, and town's other rooms without the SCKR art.
 */
function buildShellFallback(
  art: OpenPixels,
  A: { w: number; h: number; door: { x: number; y: number; w: number } },
): Container[] {
  const out: Container[] = [];
  const floor = art.tiled('floor', 1, 2, A.w - 2, A.h - 3);
  floor.zIndex = FLOOR_Z;
  const doorway = art.tiled('floor', A.door.x, A.door.y, A.door.w, 1);
  doorway.zIndex = FLOOR_Z;
  out.push(floor, doorway);
  wallRun(art, 0, A.w, 0, out);
  for (let tx = 1; tx < A.w - 1; tx++) {
    const id: FrameId = tx === 1 ? 'paperL' : tx === A.w - 2 ? 'paperR' : 'paperM';
    out.push(tileSprite(art, id, tx, 1));
  }
  wallColumn(art, 0, 1, A.h, out);
  wallColumn(art, A.w - 1, 1, A.h, out);
  wallRun(art, 1, A.door.x, A.door.y, out);
  wallRun(art, A.door.x + A.door.w, A.w - 1, A.door.y, out);
  return out;
}

/**
 * What the arcade still paints itself when it's drawn in the SCKR art: the
 * pool table (as the pool game shows it), the dartboard, and the pool
 * waitlist's easel.
 */
export function buildArcadeKept(art: OpenPixels): Container[] {
  const A = TOWN_ARCADE_LAYOUT;
  const out: Container[] = [];
  for (const id of ['pool', 'darts'] as const) {
    const r = A.stations[id];
    const p = STATION_ART[id];
    if (!p) continue;
    const node = placePainting(art, `station:${id}`, p, r);
    node.zIndex = rowZ(r.y + r.h - 1);
    out.push(node);
  }
  const easel = placePainting(art, 'decor:chalkboard', DECOR_ART.chalkboard, POOL_CHALKBOARD);
  easel.zIndex = rowZ(POOL_CHALKBOARD.y + POOL_CHALKBOARD.h - 1);
  out.push(easel);
  return out;
}

function buildArcade(art: OpenPixels, pack: ArcadePack | null): Container[] {
  const A = TOWN_ARCADE_LAYOUT;
  const out = pack ? buildArcadeShell(pack) : buildShellFallback(art, A);
  for (let tx = A.door.x; tx < A.door.x + A.door.w; tx++) {
    const mat = art.sprite('mat', tx * T, (A.door.y - 1) * T);
    mat.zIndex = GROUND_Z;
    out.push(mat);
  }

  // Stations: the pack's cabinets and counter where it has them, else drawn.
  for (const id of TOWN_ARCADE_STATION_IDS) {
    const r = A.stations[id];
    const pieces = STATION_PACK[id];
    const p = STATION_ART[id];
    let node: Container | null = null;
    if (pack && pieces) node = placePack(pack, pieces, r);
    else if (p) node = placePainting(art, `station:${id}`, p, r);
    if (!node) continue;
    node.zIndex = rowZ(r.y + r.h - 1);
    out.push(node);
  }
  // Furniture: from the pack, drawn, or the sheet's.
  for (const d of ARCADE_DECOR) {
    const onWall = d.y + d.h <= 2;
    let node: Container | null = null;
    if (d.art in PACK) {
      if (!pack) continue;
      // Posters hang mid-wall; everything else stands on its tiles.
      node = placePack(pack, [d.art as PackId], d, d.art.startsWith('poster'));
    } else if (d.art in ARCADE_SHEET_ART) {
      const rect = ARCADE_SHEET_ART[d.art as keyof typeof ARCADE_SHEET_ART];
      const s = new Sprite(art.rect(rect));
      s.scale.set(ART_SCALE);
      s.position.set(Math.round((d.x + d.w / 2) * T - rect[2] / 2), (d.y + d.h) * T - rect[3] - 2);
      node = s;
    } else {
      node = placePainting(
        art,
        `decor:${d.art}`,
        DECOR_ART[d.art as ArcadePaintedDecor],
        d,
        onWall,
      );
    }
    // A mat lies on the floor; on the wall, just in front of it; else it sorts with its row.
    node.zIndex = d.floor ? GROUND_Z : onWall ? rowZ(1) + 1 : rowZ(d.y + d.h - 1);
    out.push(node);
  }
  return out;
}

/**
 * Build a scene's structures. Each piece's zIndex is the base of the row it
 * stands on, so avatars depth-sort correctly in front of / behind it.
 */
export function buildStructures(
  art: OpenPixels,
  kind: TownSceneKind,
  openSlots: ReadonlySet<number> = new Set(),
  hasSignpost = false,
  pack: ArcadePack | null = null,
  cars: TownCars | null = null,
): Container[] {
  if (kind === 'home') return buildHome(art);
  if (kind === 'neighborhood') return buildNeighborhood(art);
  if (kind === 'arcade') return buildArcade(art, pack);
  if (townSceneInterior(kind)) return buildShellFallback(art, TOWN_INTERIOR_LAYOUTS[kind]);
  return buildSquare(art, openSlots, hasSignpost, cars);
}

/**
 * Warm light in the house's front windows (and a soft spill on the wall and
 * grass below), shown while the owner is home and visible to you.
 */
export function buildWindowGlow(): Container {
  const { house } = TOWN_NEIGHBORHOOD_LAYOUT;
  const ty = house.y + house.h - 2; // the window row
  const g = new Graphics();
  for (const col of [1, house.w - 3]) {
    // Light through the shutters, in the window frame's art pixels.
    const x = (house.x + col) * T + 13 * ART_SCALE;
    const y = ty * T + 4 * ART_SCALE;
    const w = 31 * ART_SCALE;
    const h = 13 * ART_SCALE;
    g.rect(x, y, w, h).fill({ color: WINDOW_LIT, alpha: 0.45 });
    g.rect(x, y, w, h / 3).fill({ color: WINDOW_LIT_HOT, alpha: 0.4 });
    for (let r = 1.2 * T; r > 0.2 * T; r -= 0.2 * T) {
      g.circle(x + w / 2, y + h / 2, r).fill({ color: LAMP_GLOW, alpha: 0.05 });
    }
  }
  // Just above the house's window row, so it sits over the glass.
  g.zIndex = (ty + 1) * T;
  g.eventMode = 'none';
  return g;
}

/**
 * A floating sign in the world. Ids name what it labels: a door by where it
 * leads, a square gate by its owner, a building, or the signpost.
 */
export type SignId =
  | `door:${TownSceneKind}`
  | `gate:${string}`
  | `building:${TownBuildingId}`
  | `station:${TownArcadeStationId}`
  /** A district shop, over its door. */
  | `shop:${TownShopId}`
  /** Not floating: the name board on a building's front (see marquee.ts). */
  | `marquee:${TownBuildingId}`
  | 'signpost';

export interface SignSpec {
  id: SignId;
  x: number;
  y: number;
  /** 0 = text hangs below the point, 0.5 = centred on it, 1 = sits above it. */
  anchorY: number;
}

const HL = TOWN_HOME_LAYOUT;
const NL = TOWN_NEIGHBORHOOD_LAYOUT;
const SL = TOWN_SQUARE_LAYOUT;

/** The signs a scene shows (the square's depend on its gate row). */
export function sceneSigns(
  kind: TownSceneKind,
  gates: readonly TownGate[],
  hasMore: boolean,
  /** The arcade's stations' heights in world px, when drawn in other art than the pack's. */
  stationHeightOf?: (id: TownArcadeStationId) => number | null,
): SignSpec[] {
  if (kind === 'home') {
    // On the door itself — just above it is where you stand (and your name tag).
    return [
      {
        id: 'door:neighborhood',
        x: (HL.door.x + 1) * TOWN_TILE,
        y: (HL.door.y + 0.5) * TOWN_TILE,
        anchorY: 0.5,
      },
    ];
  }
  if (kind === 'arcade') {
    const A = TOWN_ARCADE_LAYOUT;
    const signs: SignSpec[] = [
      {
        id: 'door:square',
        x: (A.door.x + 1) * TOWN_TILE,
        y: (A.door.y + 0.5) * TOWN_TILE,
        anchorY: 0.5,
      },
    ];
    for (const id of TOWN_ARCADE_STATION_IDS) {
      // Only what you can play or use is labelled.
      if (!arcadeStationLabelled(id)) continue;
      const r = A.stations[id];
      const packHeight = stationHeightOf ? stationHeightOf(id) : stationPackHeight(id);
      const drawn = STATION_ART[id];
      const p = packHeight !== null ? { h: packHeight } : drawn;
      // Over its art — the restrooms' just below their doors, on the floor.
      signs.push(
        p
          ? {
              id: `station:${id}`,
              x: (r.x + r.w / 2) * TOWN_TILE,
              y: (r.y + r.h) * TOWN_TILE - p.h - (packHeight !== null ? 2 : 4),
              anchorY: 1,
            }
          : {
              id: `station:${id}`,
              x: (r.x + r.w / 2) * TOWN_TILE,
              y: (r.y + r.h) * TOWN_TILE + 2,
              anchorY: 0,
            },
      );
    }
    return signs;
  }
  if (townSceneInterior(kind)) {
    // The way out on the door itself; doors further in, over their frames.
    const L = TOWN_INTERIOR_LAYOUTS[kind];
    const out = TOWN_LAYOUTS[kind].doorways[0]?.to ?? 'square';
    return [
      {
        id: `door:${out}`,
        x: (L.door.x + 1) * TOWN_TILE,
        y: (L.door.y + 0.5) * TOWN_TILE,
        anchorY: 0.5,
      },
      ...L.inner.map(
        (d): SignSpec =>
          d.x === L.w - 1
            ? // An opening in the side wall: on the floor before it, level with it.
              {
                id: `door:${d.to}`,
                x: (d.x - 1.5) * TOWN_TILE,
                y: (d.y + d.h / 2) * TOWN_TILE,
                anchorY: 0.5,
              }
            : {
                id: `door:${d.to}`,
                x: (d.x + d.w / 2) * TOWN_TILE,
                y: (d.y + 1) * TOWN_TILE + 2,
                anchorY: 0,
              },
      ),
    ];
  }
  if (kind === 'neighborhood') {
    return [
      {
        id: 'door:home',
        x: (NL.house.x + NL.house.w / 2) * TOWN_TILE,
        y: NL.house.y * TOWN_TILE - 4,
        anchorY: 1,
      },
      {
        id: 'door:square',
        x: (NL.gate.x + 1) * TOWN_TILE,
        y: (NL.gate.y + 0.5) * TOWN_TILE,
        anchorY: 0.5,
      },
    ];
  }
  if (kind === 'oldTown') {
    // Its shops' names, over their roofs.
    return TOWN_SHOP_IDS.map((id) => {
      const r = TOWN_OLD_TOWN_LAYOUT.shops[id];
      return {
        id: `shop:${id}`,
        x: (r.x + r.w / 2) * TOWN_TILE,
        y: r.y * TOWN_TILE - 2,
        anchorY: 1,
      };
    });
  }
  // Everything below is the square's (every other kind is handled above).
  const signs: SignSpec[] = gates.map((g) => ({
    id: `gate:${g.owner}`,
    x: ((SL.gateSlots[g.slot] ?? 0) + 1) * TOWN_TILE,
    // Beyond the gate: you arrive just inside it, facing away.
    y: SL.fenceY * TOWN_TILE + 2,
    anchorY: 1,
  }));
  // How each building's coming along, over its roof (the open ones have no sign).
  for (const id of TOWN_BUILDING_IDS) {
    if (id === 'arcade' || (TOWN_SHOP_KINDS as readonly string[]).includes(id)) continue;
    const b = SL.buildings[id];
    signs.push({
      id: `building:${id}`,
      x: (b.x + b.w / 2) * TOWN_TILE,
      y: b.y * TOWN_TILE - 2,
      anchorY: 1,
    });
  }
  if (hasMore) {
    signs.push({
      id: 'signpost',
      x: (SL.signpost.x + 0.5) * TOWN_TILE,
      y: SL.signpost.y * TOWN_TILE - 2,
      anchorY: 1,
    });
  }
  return signs;
}
