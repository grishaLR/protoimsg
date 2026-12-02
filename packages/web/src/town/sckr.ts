import { Container, Rectangle, Sprite, Texture } from 'pixi.js';
import {
  TOWN_HOME_LAYOUT,
  TOWN_NEIGHBORHOOD_LAYOUT,
  TOWN_TILE,
  type TownHouseStyle,
} from '@protoimsg/shared';
import {
  SCKR_AUTOTILES,
  SCKR_KIT,
  SCKR_OBJECTS,
  SCKR_ROOMS_SHEET,
  SCKR_TOWN_SHEET,
} from './sckrAtlas';

// Homes and yards drawn from the Cute SCKR tilesets (bought; the sheet lives
// in the private art repo, see public/assets/paid/README.md). Their art is
// 48 px a tile, drawn so one of its pixels is one screen pixel — the same as
// the avatars beside it (the world zooms to 1.5× in these scenes; see
// WorldEngine's zoom). Without the sheet, homes and yards fall back to the
// OpenPixels art.

export { SCKR_ROOMS_SHEET, SCKR_TOWN_SHEET };

/** One tile of the art, in its own pixels. */
const CELL = 48;
/** A quarter tile: autotiles are put together from these. */
const Q = CELL / 2;
/** Art pixels → world pixels: one 48-px cell is one town tile. */
export const SCKR_SCALE = TOWN_TILE / CELL;
/** The world's zoom in scenes drawn with this art: one art pixel, one screen pixel. */
export const SCKR_ZOOM = CELL / TOWN_TILE;

/** A rect on one of the sheets: 0 is town's, 1 the buildings' rooms (loaded later). */
type Rect = readonly [x: number, y: number, w: number, h: number, sheet: number];
export type SckrAutotile = keyof typeof SCKR_AUTOTILES;
export type SckrObject = keyof typeof SCKR_OBJECTS;
export type SckrKit = keyof typeof SCKR_KIT;

/** Which tiles of a w×h grid a surface covers. Tiles off the grid count as covered (no border at the map's edge). */
type Covers = (x: number, y: number) => boolean;

/** A surface laid over a w×h tile grid: an autotile (edges join up), or one kit cell repeated. */
export type SckrLayer = { tile: SckrAutotile; covers: Covers } | { kit: SckrKit; covers: Covers };

/** A kit piece or object drawn onto a baked surface, top-left at an art-px position (road markings, floor tiles). */
export type SckrStamp = SckrKitStamp | { obj: SckrObject; x: number; y: number };
export interface SckrKitStamp {
  kit: SckrKit;
  x: number;
  y: number;
}

/**
 * Where one quarter of a tile comes from in an RPG Maker floor (A2) or wall
 * top (A4) block — 2×3 cells, so 4×6 quarters. `h`, `v` and `d`: whether the
 * neighbour across that corner's side, above or below it, and diagonally
 * is the same surface. Inside corners have their own cell (top right);
 * everything else comes from the 2×2 frame below it.
 */
export function floorQuarter(
  dx: 0 | 1,
  dy: 0 | 1,
  h: boolean,
  v: boolean,
  d: boolean,
): [qx: number, qy: number] {
  if (h && v && !d) return [2 + dx, dy];
  const qx = h ? (dx === 0 ? 2 : 1) : dx === 0 ? 0 : 3;
  const qy = v ? (dy === 0 ? 4 : 3) : dy === 0 ? 2 : 5;
  return [qx, qy];
}

/** The same for a wall face (an A4 side block: 2×2 cells, 4×4 quarters, no inside corners). */
export function wallQuarter(
  dx: 0 | 1,
  dy: 0 | 1,
  h: boolean,
  v: boolean,
): [qx: number, qy: number] {
  const qx = h ? (dx === 0 ? 2 : 1) : dx === 0 ? 0 : 3;
  const qy = v ? (dy === 0 ? 2 : 1) : dy === 0 ? 0 : 3;
  return [qx, qy];
}

/** Wall faces are 96 px tall blocks (2×2 cells); floors and tops are 144 (2×3). */
function isWallFace(tile: SckrAutotile): boolean {
  return SCKR_AUTOTILES[tile][3] === 2 * CELL;
}

export class SckrArt {
  private cut = new Map<string, Texture>();
  private baked = new Map<string, Texture>();

  private sheets = new Map<number, { base: Texture; image: HTMLImageElement }>();

  /** Town's sheet; the rooms' comes later (addSheet). */
  constructor(base: Texture, image: HTMLImageElement) {
    this.sheets.set(0, { base, image });
  }

  /** Another sheet, once it's loaded. */
  addSheet(n: number, base: Texture, image: HTMLImageElement): void {
    this.sheets.set(n, { base, image });
  }

  hasSheet(n: number): boolean {
    return this.sheets.has(n);
  }

  private sheet(n: number): { base: Texture; image: HTMLImageElement } {
    const s = this.sheets.get(n);
    if (!s) throw new Error(`SCKR sheet ${String(n)} isn't loaded`);
    return s;
  }

  private texture(key: string, r: Rect): Texture {
    let t = this.cut.get(key);
    if (!t) {
      const { base } = this.sheet(r[4]);
      t = new Texture({ source: base.source, frame: new Rectangle(r[0], r[1], r[2], r[3]) });
      this.cut.set(key, t);
    }
    return t;
  }

  /** An object, at the world's scale, its feet at its origin (anchor bottom centre). */
  object(id: SckrObject): Sprite {
    const s = new Sprite(this.texture(`o:${id}`, SCKR_OBJECTS[id]));
    s.anchor.set(0.5, 1);
    s.scale.set(SCKR_SCALE);
    return s;
  }

  /** An object's height in world px. */
  objectHeight(id: SckrObject): number {
    return SCKR_OBJECTS[id][3] * SCKR_SCALE;
  }

  /** A whole kit cell (or block of cells), top-left at its origin. */
  kit(id: SckrKit): Sprite {
    const s = new Sprite(this.texture(`k:${id}`, SCKR_KIT[id]));
    s.scale.set(SCKR_SCALE);
    return s;
  }

  /**
   * Surfaces drawn once into one texture (`w`×`h` tiles), kept under `key`:
   * each layer's tiles put together from quarters, so its edges and corners
   * join up against whatever isn't that surface.
   */
  bake(
    key: string,
    w: number,
    h: number,
    layers: readonly SckrLayer[],
    stamps: readonly SckrStamp[] = [],
  ): Sprite {
    let tex = this.baked.get(key);
    if (!tex) {
      const canvas = document.createElement('canvas');
      canvas.width = w * CELL;
      canvas.height = h * CELL;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = false;
        for (const layer of layers) {
          if ('kit' in layer) this.fillLayer(ctx, w, h, layer.kit, layer.covers);
          else this.drawLayer(ctx, w, h, layer);
        }
        for (const st of stamps) {
          const [sx, sy, sw, sh, n] = 'kit' in st ? SCKR_KIT[st.kit] : SCKR_OBJECTS[st.obj];
          ctx.drawImage(this.sheet(n).image, sx, sy, sw, sh, st.x, st.y, sw, sh);
        }
      }
      tex = Texture.from(canvas);
      tex.source.scaleMode = 'nearest';
      this.baked.set(key, tex);
    }
    const s = new Sprite(tex);
    s.scale.set(SCKR_SCALE);
    return s;
  }

  private fillLayer(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    kit: SckrKit,
    covers: Covers,
  ): void {
    const [sx, sy, , , n] = SCKR_KIT[kit];
    const { image } = this.sheet(n);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (covers(x, y)) ctx.drawImage(image, sx, sy, CELL, CELL, x * CELL, y * CELL, CELL, CELL);
      }
    }
  }

  private drawLayer(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    layer: { tile: SckrAutotile; covers: Covers },
  ): void {
    const [bx, by, , , n] = SCKR_AUTOTILES[layer.tile];
    const { image } = this.sheet(n);
    const wall = isWallFace(layer.tile);
    const same = (x: number, y: number): boolean =>
      x < 0 || y < 0 || x >= w || y >= h || layer.covers(x, y);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!layer.covers(x, y)) continue;
        for (const dy of [0, 1] as const) {
          for (const dx of [0, 1] as const) {
            const sx = dx === 0 ? -1 : 1;
            const sy = dy === 0 ? -1 : 1;
            const hN = same(x + sx, y);
            const vN = same(x, y + sy);
            const [qx, qy] = wall
              ? wallQuarter(dx, dy, hN, vN)
              : floorQuarter(dx, dy, hN, vN, same(x + sx, y + sy));
            ctx.drawImage(
              image,
              bx + qx * Q,
              by + qy * Q,
              Q,
              Q,
              x * CELL + dx * Q,
              y * CELL + dy * Q,
              Q,
              Q,
            );
          }
        }
      }
    }
  }

  destroy(): void {
    for (const t of this.cut.values()) t.destroy(false);
    for (const t of this.baked.values()) t.destroy(true);
    this.cut.clear();
    this.baked.clear();
  }
}

// ── Placed pieces ───────────────────────────────────────────────────────

/** Starter pieces drawn from this art (the rest keep their own). */
export const SCKR_PIECES: Partial<Record<string, SckrObject>> = {
  bed: 'bed',
  nightstand: 'nightstand',
  couch: 'couch',
  armchair: 'armchair',
  table: 'table',
  bookshelf: 'bookshelf',
  plant: 'plant',
  rug: 'rug',
  pine: 'pine',
  bush: 'bush',
  flowerbed: 'flowerbed',
  garden: 'garden',
  wildflowers: 'wildflowers',
  boulder: 'boulder',
  stone: 'stone',
  bench: 'bench',
  lamppost: 'lamppost',
  screen: 'screen',
};

/** The screen piece's white panel, in art px from its top-left: where a stream plays. */
export const SCREEN_PANEL = { x: 11, y: 11, w: 160, h: 65 } as const;

// ── Homes ───────────────────────────────────────────────────────────────

const T = TOWN_TILE;
/** Below everything that stands up (avatars, furniture sort by their feet). */
const GROUND_Z = -10000;

/**
 * Inside a home, in its style: the floor, a back wall two tiles tall, and
 * the ceiling's edge around the sides and along the front, open at the door.
 */
export function buildSckrHome(art: SckrArt, style: TownHouseStyle): Container[] {
  const H = TOWN_HOME_LAYOUT;
  const isDoor = (x: number, y: number) =>
    y === H.door.y && x >= H.door.x && x < H.door.x + H.door.w;
  const isFace = (x: number, y: number) => y < 2 && x > 0 && x < H.w - 1;
  const isCeiling = (x: number, y: number) =>
    (x === 0 || x === H.w - 1 || y === H.h - 1) && !isDoor(x, y);
  const room = art.bake(`home:${style}`, H.w, H.h, [
    { tile: `floor.${style}`, covers: () => true },
    { tile: `wall.${style}`, covers: isFace },
    { tile: `ceiling.${style}`, covers: isCeiling },
  ]);
  room.zIndex = GROUND_Z;
  return [room];
}

// ── Yards ───────────────────────────────────────────────────────────────

/** Each style's fence along the yard, and the path from the door to the gate. */
const YARD: Record<TownHouseStyle, { fence: SckrObject }> = {
  suburb: { fence: 'fence.picket' },
  georgian: { fence: 'fence.iron' },
  villa: { fence: 'fence.hedge' },
  cottage: { fence: 'fence.picket' },
};

/** Where the suburb house's upper floor starts (its kit cell is empty above the cornice), in tiles. */
const SUB_EAVES = 34 / CELL;

/**
 * The house, in its style, on its footprint (8×4 tiles; the roof rises
 * above it). The door is always on the footprint's bottom row over the
 * doorway's left tile (the doorway is two wide).
 */
function buildHouse(art: SckrArt, style: TownHouseStyle): Container {
  const r = TOWN_NEIGHBORHOOD_LAYOUT.house;
  const foot = r.y + r.h - 1;
  const node = new Container();
  node.sortableChildren = false;
  const put = (id: SckrKit, dx: number, dy: number) => {
    const s = art.kit(id);
    s.position.set(dx * T, dy * T);
    node.addChild(s);
  };
  const cols = Array.from({ length: r.w }, (_, i) => i);
  switch (style) {
    case 'georgian': {
      // A London terrace: three floors of sash windows under slate, chimneys
      // at the ends, the arched door up its steps between the railings.
      for (const c of cols) put(c % 2 ? 'geo.slate1' : 'geo.slate0', c, -1);
      put('geo.chimney', 1, -2);
      put('geo.chimney', r.w - 2, -2);
      for (const c of cols) {
        const odd = c % 2 === 1;
        put(odd ? 'geo.upper1' : 'geo.upper0', c, 0);
        put(odd ? 'geo.upper1' : 'geo.upper0', c, 1);
        const door = c === 3;
        put(
          door ? 'geo.ground2' : c === 4 ? 'geo.ground3' : odd ? 'geo.ground1' : 'geo.ground0',
          c,
          2,
        );
        put(door || c === 4 ? 'geo.base2' : odd ? 'geo.base1' : 'geo.base0', c, 3);
      }
      break;
    }
    case 'cottage': {
      // Sand brick under a deep clay roof, a chimney, planters along the front.
      for (const c of cols) {
        put(c % 2 ? 'cot.tiles1' : 'cot.tiles0', c, -1);
        put(c % 2 ? 'cot.tiles0' : 'cot.tiles1', c, 0);
      }
      put('cot.chimney', 1, -2);
      for (const c of cols) {
        put(c % 2 ? 'cot.upper9' : 'cot.upper8', c, 1);
        put(c === 3 ? 'cot.ground9' : 'cot.ground8', c, 2);
        if (c === 3) put('cot.base9', c, 3);
        else if (c !== 4) put('cot.planter', c, 3);
      }
      break;
    }
    case 'villa': {
      // Flat-roofed and glassy: a slab along the top, a balcony floor, glass
      // all along the ground floor around the double glass door.
      const slab = art.bake('villa-roof', 6, 1, [
        { tile: 'path.villa', covers: (x) => x >= 0 && x < 6 },
      ]);
      slab.position.set(1 * T, -0.5 * T);
      node.addChild(slab);
      for (const c of [1, 3, 5]) put('vil.upper', c, 0);
      put('vil.glass', 1, 2);
      put('vil.door', 3, 2);
      put('vil.glass', 5, 2);
      break;
    }
    case 'suburb': {
      // Two storeys under a slate roof sitting on the eaves: windows up, the
      // front door below.
      for (let c = 1; c < r.w - 1; c++) put(c % 2 ? 'sub.roof1' : 'sub.roof0', c, SUB_EAVES - 1);
      for (const c of [1, 3, 5]) put('sub.upper', c, 0);
      put('sub.ground', 1, 2);
      put('sub.door', 3, 2);
      put('sub.ground', 5, 2);
      break;
    }
  }
  node.position.set(r.x * T, r.y * T);
  node.zIndex = (foot + 1) * T - 1;
  return node;
}

/**
 * A yard in its style: grass, a path from the door to the gate, the fence
 * around it, the house, and (for the narrower houses) shrubs at its corners.
 */
export function buildSckrYard(art: SckrArt, style: TownHouseStyle): Container[] {
  const N = TOWN_NEIGHBORHOOD_LAYOUT;
  const f = N.fence;
  const pathX = N.gate.x;
  const onPath = (x: number, y: number) =>
    x >= pathX && x < pathX + N.gate.w && y > N.door.y && y <= N.gate.y;
  const ground = art.bake(`yard:${style}`, N.w, N.h, [
    { tile: 'grass', covers: () => true },
    { tile: `path.${style}`, covers: onPath },
  ]);
  ground.zIndex = GROUND_Z;
  const out: Container[] = [ground];

  // The fence: along the top and bottom (open at the gate), hedging down the sides.
  const { fence } = YARD[style];
  const gate = (x: number) => x >= N.gate.x && x < N.gate.x + N.gate.w;
  for (let x = f.x; x < f.x + f.w; x++) {
    for (const y of [f.y, f.y + f.h - 1]) {
      if (y === f.y + f.h - 1 && gate(x)) continue;
      const s = art.object(fence);
      s.position.set((x + 0.5) * T, (y + 1) * T);
      s.zIndex = (y + 1) * T - 1;
      out.push(s);
    }
  }
  for (let y = f.y + 1; y < f.y + f.h - 1; y++) {
    for (const x of [f.x, f.x + f.w - 1]) {
      const s = art.object('bush');
      s.position.set((x + 0.5) * T, (y + 1) * T);
      s.zIndex = (y + 1) * T - 1;
      out.push(s);
    }
  }

  out.push(buildHouse(art, style));
  // The narrower fronts leave their footprint's corners for shrubs.
  if (style === 'suburb' || style === 'villa') {
    const r = N.house;
    for (const x of [r.x, r.x + r.w - 1]) {
      const s = art.object(style === 'villa' ? 'pine' : 'bush');
      s.position.set((x + 0.5) * T, (r.y + r.h) * T);
      s.zIndex = (r.y + r.h) * T - 1;
      out.push(s);
    }
  }
  return out;
}

/** The forest beyond the fence, and the yard's pond, from this art. */
export function sckrScenery(art: SckrArt, type: 'pine' | 'pond', tx: number, ty: number): Sprite {
  if (type === 'pond') {
    const s = art.object('pond');
    s.position.set((tx + 1.5) * T, (ty + 2) * T);
    s.zIndex = -9000; // lies on the ground
    return s;
  }
  const s = art.object('pine');
  s.position.set((tx + 0.5) * T, (ty + 1) * T);
  s.zIndex = (ty + 1) * T - 1;
  return s;
}
