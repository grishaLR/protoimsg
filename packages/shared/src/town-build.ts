// Designing your own spaces in proto town: what can be placed, where, and
// the rules every layout must satisfy. Shared so the server (which checks
// other people's layouts before showing them) and the client (which previews
// your edits) agree on exactly the same answer.
//
// A layout is an `app.protoimsg.town.layout` record in its owner's repo
// (record key `home` or `yard`). Each placement is a starter object from the
// catalog below, or — once rpg.actor items can be world objects — an
// `equipment.rpg.item` the owner holds. A wardrobe shows the rpg.actor
// items its owner picks, worn ones included (nothing until they choose).

import { TOWN_HOME_LAYOUT, TOWN_NEIGHBORHOOD_LAYOUT, townHomeFloor } from './town.js';
import { isTownItemId, townItem } from './town-catalog.js';

export const TOWN_LAYOUT_COLLECTION = 'app.protoimsg.town.layout';
export const RPG_ITEM_COLLECTION = 'equipment.rpg.item';

/** A space you can design: your home's room, or your neighborhood yard. */
export type TownSpace = 'home' | 'yard';

/**
 * How a home looks: its house, out in the yard, and its rooms inside. Each
 * space (the yard, the home) keeps its own, so the inside needn't match.
 */
export const TOWN_HOUSE_STYLES = ['suburb', 'georgian', 'villa', 'cottage'] as const;
export type TownHouseStyle = (typeof TOWN_HOUSE_STYLES)[number];
export const TOWN_DEFAULT_STYLE: TownHouseStyle = 'suburb';

/** A stored style if it's one we know, else the default (records are untrusted). */
export function townHouseStyle(raw: unknown): TownHouseStyle {
  return typeof raw === 'string' && (TOWN_HOUSE_STYLES as readonly string[]).includes(raw)
    ? (raw as TownHouseStyle)
    : TOWN_DEFAULT_STYLE;
}

/** Most pieces of furniture a layout may hold. */
export const TOWN_MAX_PLACEMENTS = 200;
/** Most walls and doors a layout may hold. */
export const TOWN_MAX_STRUCTURE = 150;
/** Most painted floor tiles a layout may hold (a home's whole floor). */
export const TOWN_MAX_FLOORS = 450;
/** Most entries a layout's placements may have in all (matches the lexicon's maxLength). */
export const TOWN_MAX_ENTRIES = TOWN_MAX_PLACEMENTS + TOWN_MAX_STRUCTURE + TOWN_MAX_FLOORS;

/**
 * Most items a whole layout may show, however many wardrobes it has (each
 * visitor's browser reads every one from the owner's PDS).
 */
export const TOWN_MAX_DISPLAYED = 7;

export interface TownPlacement {
  /** A starter object id from TOWN_BUILTINS. */
  builtin?: string;
  /** An equipment.rpg.item world object in the owner's repo (not drawn yet). */
  item?: string;
  x: number;
  y: number;
  /** Quarter turns clockwise (0–3); only pieces that `rotate` keep one. */
  rotation?: number;
  /** Wardrobes only: the owner's rpg.actor items shown on it, in the order chosen. */
  display?: TownDisplayed[];
}

/**
 * How an item shows on a wardrobe: its icon (the default), or `worn`, the
 * front-facing frame of how it looks on a character.
 */
export type TownDisplayLook = 'icon' | 'worn';

/** One item on a wardrobe. */
export interface TownDisplayed {
  /** An `equipment.rpg.item` AT-URI in the owner's own repo. */
  item: string;
  /** Absent: its icon. */
  look?: 'worn';
}

export interface TownBuiltin {
  /** Tiles it covers, from its top-left tile. */
  w: number;
  h: number;
  /** Blocks walking (and other solid objects). Rugs and flower beds don't. */
  solid: boolean;
  /** Where it can go. */
  spaces: readonly TownSpace[];
  /**
   * Can be turned. Everything you furnish with can; not a wall or a floor
   * (a tile), a door (it stands in a wall running across), a wardrobe (what
   * it shows hangs on its front) or a screen (its picture is upright).
   */
  rotates: boolean;
  /** Display pieces: how many of the owner's rpg.actor items it can show. */
  display?: number;
  /** At most this many in one space (a home has one wardrobe). */
  max?: number;
  /** Offered in the builder only to people who stream on stream.place: it shows their streams. */
  streamer?: boolean;
  /**
   * Part of the home itself rather than furniture: a `floor` paints its tile
   * (one per tile, under everything); `structure` is a wall, or a door in one.
   */
  kind?: 'floor' | 'structure';
  /**
   * Where it goes besides the floor: `wall`, hung on the home's back wall
   * (its top two rows: a tapestry, a painting, a sconce); `table`, small
   * enough to stand on a surface (a globe on a counter) or the floor.
   */
  mount?: 'wall' | 'table';
  /** Its top takes `table` pieces (a counter, a table, a nightstand). */
  surface?: boolean;
  /**
   * Turns by mirroring instead (art drawn from above and in front: a
   * quarter turn would lay it on its side). Kept as rotation 2, mirrored.
   */
  mirrors?: boolean;
  /**
   * Stands up (drawn with whoever's near) but you walk through it: an
   * arch, an arbor, a pergola.
   */
  through?: boolean;
}

/** Starter objects every space can use, until rpg.actor world objects arrive. */
export const TOWN_BUILTINS = {
  // Drawn from OpenPixels (Silveira Neto, CC BY-SA 4.0); footprints match the art.
  bed: { w: 2, h: 2, solid: true, spaces: ['home'], rotates: true },
  nightstand: { w: 1, h: 1, solid: true, spaces: ['home'], rotates: true, surface: true },
  couch: { w: 2, h: 1, solid: true, spaces: ['home'], rotates: true },
  armchair: { w: 1, h: 1, solid: true, spaces: ['home'], rotates: true },
  table: { w: 2, h: 2, solid: true, spaces: ['home', 'yard'], rotates: true, surface: true },
  bookshelf: { w: 2, h: 2, solid: true, spaces: ['home'], rotates: true },
  plant: { w: 1, h: 1, solid: true, spaces: ['home', 'yard'], rotates: true },
  rug: { w: 4, h: 3, solid: false, spaces: ['home'], rotates: true },
  pine: { w: 1, h: 1, solid: true, spaces: ['yard'], rotates: true },
  bush: { w: 1, h: 1, solid: true, spaces: ['yard'], rotates: true },
  flowerbed: { w: 2, h: 1, solid: false, spaces: ['yard'], rotates: true },
  garden: { w: 2, h: 2, solid: false, spaces: ['yard'], rotates: true },
  boulder: { w: 1, h: 1, solid: true, spaces: ['yard'], rotates: true },
  stone: { w: 1, h: 1, solid: false, spaces: ['yard'], rotates: true },
  chest: { w: 1, h: 1, solid: true, spaces: ['home', 'yard'], rotates: true },
  barrel: { w: 1, h: 1, solid: true, spaces: ['home', 'yard'], rotates: true },
  wildflowers: { w: 1, h: 1, solid: false, spaces: ['yard'], rotates: true },
  // Hand-drawn until open art turns up for them.
  bench: { w: 2, h: 1, solid: true, spaces: ['yard'], rotates: true },
  lamppost: { w: 1, h: 1, solid: true, spaces: ['yard'], rotates: true },
  // From the ansimuz "RPG Town" pack (CC0).
  pumpkins: { w: 1, h: 1, solid: true, spaces: ['yard'], rotates: true },
  // Hand-drawn display piece: shows the rpg.actor items its owner picks.
  wardrobe: { w: 2, h: 1, solid: true, spaces: ['home'], rotates: false, display: 7, max: 1 },
  // The open-plan home's rooms (Cute SCKR house interior): kitchen, dining, bathroom, library.
  kitchenCounter: { w: 2, h: 1, solid: true, spaces: ['home'], rotates: true, surface: true },
  stove: { w: 2, h: 1, solid: true, spaces: ['home'], rotates: true },
  fridge: { w: 2, h: 1, solid: true, spaces: ['home'], rotates: true },
  kitchenSink: { w: 2, h: 1, solid: true, spaces: ['home'], rotates: true },
  kitchenIsland: { w: 3, h: 1, solid: true, spaces: ['home'], rotates: true, surface: true },
  diningTable: { w: 2, h: 2, solid: true, spaces: ['home'], rotates: true, surface: true },
  diningChair: { w: 1, h: 1, solid: true, spaces: ['home'], rotates: true },
  bathtub: { w: 2, h: 1, solid: true, spaces: ['home'], rotates: true },
  toilet: { w: 1, h: 1, solid: true, spaces: ['home'], rotates: true },
  bathSink: { w: 1, h: 1, solid: true, spaces: ['home'], rotates: true },
  shower: { w: 1, h: 1, solid: true, spaces: ['home'], rotates: true },
  washer: { w: 1, h: 1, solid: true, spaces: ['home'], rotates: true },
  tallBookcase: { w: 2, h: 1, solid: true, spaces: ['home'], rotates: true },
  readingChair: { w: 1, h: 1, solid: true, spaces: ['home'], rotates: true },
  floorLamp: { w: 1, h: 1, solid: true, spaces: ['home'], rotates: true },
  fireplace: { w: 2, h: 1, solid: true, spaces: ['home'], rotates: true },
  bigPlant: { w: 2, h: 1, solid: true, spaces: ['home'], rotates: true },
  // The home itself: walls you build, doors in them, floors you paint.
  wall: { w: 1, h: 1, solid: true, spaces: ['home'], rotates: false, kind: 'structure' },
  door: { w: 1, h: 1, solid: false, spaces: ['home'], rotates: false, kind: 'structure' },
  floorOak: { w: 1, h: 1, solid: false, spaces: ['home'], rotates: false, kind: 'floor' },
  floorParquet: { w: 1, h: 1, solid: false, spaces: ['home'], rotates: false, kind: 'floor' },
  floorWalnut: { w: 1, h: 1, solid: false, spaces: ['home'], rotates: false, kind: 'floor' },
  floorCherry: { w: 1, h: 1, solid: false, spaces: ['home'], rotates: false, kind: 'floor' },
  floorBoards: { w: 1, h: 1, solid: false, spaces: ['home'], rotates: false, kind: 'floor' },
  floorGrey: { w: 1, h: 1, solid: false, spaces: ['home'], rotates: false, kind: 'floor' },
  floorChecker: { w: 1, h: 1, solid: false, spaces: ['home'], rotates: false, kind: 'floor' },
  floorBath: { w: 1, h: 1, solid: false, spaces: ['home'], rotates: false, kind: 'floor' },
  floorMosaic: { w: 1, h: 1, solid: false, spaces: ['home'], rotates: false, kind: 'floor' },
  floorMarble: { w: 1, h: 1, solid: false, spaces: ['home'], rotates: false, kind: 'floor' },
  floorStone: { w: 1, h: 1, solid: false, spaces: ['home'], rotates: false, kind: 'floor' },
  // An outdoor screen (Cute SCKR's drive-in) showing its owner's stream.place streams.
  screen: { w: 4, h: 1, solid: true, spaces: ['yard'], rotates: false, max: 1, streamer: true },
} as const satisfies Record<string, TownBuiltin>;

export type TownBuiltinId = keyof typeof TOWN_BUILTINS;

/**
 * What the rules know of a placeable piece: a starter piece, or a collected
 * item (`<pack>/<item>`) once its pack is registered (town-catalog.ts).
 */
export function townBuiltin(id: string | undefined): TownBuiltin | null {
  if (isTownItemId(id)) return townItem(id);
  if (!id || !Object.hasOwn(TOWN_BUILTINS, id)) return null;
  return TOWN_BUILTINS[id as TownBuiltinId];
}

/** How many items a piece can show (0: not a display piece). */
export function townDisplaySlots(id: string | undefined): number {
  const def = townBuiltin(id);
  return def && 'display' in def ? (def.display ?? 0) : 0;
}

// AT-URI of an item in a repo: `at://<did>/equipment.rpg.item/<rkey>`.
const ITEM_URI =
  /^at:\/\/(did:[a-z0-9]+:[a-zA-Z0-9._:%-]+)\/equipment\.rpg\.item\/([a-zA-Z0-9._~:-]{1,512})$/;

/** The repo DID and record key of an item AT-URI (null: not one). */
export function parseRpgItemUri(uri: string): { did: string; rkey: string } | null {
  const m = ITEM_URI.exec(uri);
  return m?.[1] && m[2] ? { did: m[1], rkey: m[2] } : null;
}

/**
 * The items a display piece may show: items in the owner's own repo, each
 * once, at most as many as it has spots (and `room` is left in the layout).
 * Anything else is dropped; a look we don't know means the icon.
 */
export function townDisplay(
  owner: string | null,
  builtin: string | undefined,
  raw: unknown,
  room = TOWN_MAX_DISPLAYED,
): TownDisplayed[] {
  const slots = Math.min(townDisplaySlots(builtin), room);
  if (!owner || slots === 0 || !Array.isArray(raw)) return [];
  const out: TownDisplayed[] = [];
  for (const d of raw) {
    if (out.length >= slots) break;
    if (!d || typeof d !== 'object') continue;
    const { item, look } = d as { item?: unknown; look?: unknown };
    if (typeof item !== 'string' || out.some((o) => o.item === item)) continue;
    if (parseRpgItemUri(item)?.did !== owner) continue;
    out.push(look === 'worn' ? { item, look } : { item });
  }
  return out;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A placement's quarter turns, as the rules see it (0 for pieces that don't turn). */
export function townRotation(p: Pick<TownPlacement, 'builtin' | 'rotation'>): number {
  const def = townBuiltin(p.builtin);
  if (!def || !Number.isInteger(p.rotation)) return 0;
  const turns = (((p.rotation ?? 0) % 4) + 4) % 4;
  if (def.mirrors) return turns === 2 ? 2 : 0;
  return def.rotates ? turns : 0;
}

/** Tiles a placement covers, turned: a quarter turn swaps width and height. */
export function townFootprint(
  p: Pick<TownPlacement, 'builtin' | 'rotation'>,
): { w: number; h: number } | null {
  const def = townBuiltin(p.builtin);
  if (!def) return null;
  return townRotation(p) % 2 === 1 ? { w: def.h, h: def.w } : { w: def.w, h: def.h };
}

const H = TOWN_HOME_LAYOUT;
const N = TOWN_NEIGHBORHOOD_LAYOUT;

/**
 * Where you may build: the home inside its walls (the back wall is two rows
 * tall; its walls and the outside corner are fixed blocks, below); the yard
 * inside the fence.
 */
export const TOWN_BUILD_AREA: Record<TownSpace, Rect> = {
  home: { x: 1, y: 2, w: H.w - 2, h: H.h - 3 },
  // Inside the fence ring.
  yard: { x: N.fence.x + 1, y: N.fence.y + 1, w: N.fence.w - 2, h: N.fence.h - 2 },
};

const TOWN_BUILD_AREA_HOME = TOWN_BUILD_AREA.home;

/** Each kind's own cap. */
const KIND_MAX = {
  furniture: TOWN_MAX_PLACEMENTS,
  structure: TOWN_MAX_STRUCTURE,
  floor: TOWN_MAX_FLOORS,
} as const;

function rectTiles(r: Rect): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let dx = 0; dx < r.w; dx++) for (let dy = 0; dy < r.h; dy++) out.push([r.x + dx, r.y + dy]);
  return out;
}

const key = (x: number, y: number) => `${String(x)},${String(y)}`;

/** The house's front door, from the yard: nothing hangs over it. */
const HOUSE_DOOR = new Set(
  rectTiles({ x: N.door.x, y: N.door.y, w: N.door.w, h: N.door.h }).map(([x, y]) => key(x, y)),
);

/**
 * Tiles that must stay walkable: in a home, the floor just inside the door;
 * in a yard, the house, the doormat, the path to the gate and the pond.
 * Only the tiles themselves: right up against the path is fair game, since
 * the reachability rule already keeps every open tile walkable.
 */
export const TOWN_KEEP_CLEAR: Record<TownSpace, ReadonlySet<string>> = {
  home: new Set(
    [
      // Just inside the front door.
      ...rectTiles({ x: H.door.x, y: H.door.y - 1, w: H.door.w, h: 1 }),
    ].map(([x, y]) => key(x, y)),
  ),
  yard: new Set(
    [
      ...rectTiles(N.house),
      // Doormat, then the path down to the gate.
      ...rectTiles({ x: N.door.x, y: N.door.y + 1, w: N.door.w, h: N.gate.y - N.door.y - 1 }),
      // The pond (a fixed feature of every yard).
      ...rectTiles({ x: 23, y: 15, w: 3, h: 2 }),
    ].map(([x, y]) => key(x, y)),
  ),
};

/**
 * Fixed obstacles inside a space's build area: in a home, the outside
 * corner and its wall; in the yard, the house and the pond.
 */
const FIXED_BLOCKS: Record<TownSpace, ReadonlySet<string>> = {
  home: new Set(
    rectTiles(TOWN_BUILD_AREA_HOME)
      .filter(([x, y]) => !townHomeFloor(x, y))
      .map(([x, y]) => key(x, y)),
  ),
  yard: new Set(
    [...rectTiles(N.house), ...rectTiles({ x: 23, y: 15, w: 3, h: 2 })].map(([x, y]) => key(x, y)),
  ),
};

/** Where everyone walks in from: the open keep-clear tiles (door strip, path). */
const ENTRY: Record<TownSpace, string[]> = {
  home: [...TOWN_KEEP_CLEAR.home].filter((t) => !FIXED_BLOCKS.home.has(t)),
  yard: [...TOWN_KEEP_CLEAR.yard].filter((t) => !FIXED_BLOCKS.yard.has(t)),
};

/**
 * Every open tile of the build area can still be walked to from the way in.
 * Nobody can be walled into a corner, or out of part of a space.
 */
function allReachable(space: TownSpace, solid: ReadonlySet<string>): boolean {
  const area = TOWN_BUILD_AREA[space];
  const fixed = FIXED_BLOCKS[space];
  const open = (x: number, y: number): boolean => {
    const k = key(x, y);
    return (
      x >= area.x &&
      y >= area.y &&
      x < area.x + area.w &&
      y < area.y + area.h &&
      !solid.has(k) &&
      !fixed.has(k)
    );
  };
  const seen = new Set<string>();
  const stack: Array<[number, number]> = [];
  for (const t of ENTRY[space]) {
    const [x, y] = t.split(',').map(Number) as [number, number];
    if (open(x, y) && !seen.has(t)) {
      seen.add(t);
      stack.push([x, y]);
    }
  }
  while (stack.length > 0) {
    const next = stack.pop();
    if (!next) break;
    const [x, y] = next;
    for (const [nx, ny] of [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ] as const) {
      const k = key(nx, ny);
      if (seen.has(k) || !open(nx, ny)) continue;
      seen.add(k);
      stack.push([nx, ny]);
    }
  }
  let openCount = 0;
  for (const [x, y] of rectTiles(area)) if (open(x, y)) openCount++;
  return seen.size === openCount;
}

/**
 * The layout record's version. 2: homes are open plan (layouts from before
 * get the new rooms' starter furniture once, then they're the owner's to
 * change). 3: the front room is the living room (a bed in it moves to the
 * bedroom, once), and the walls between rooms, their doors and the rooms'
 * floors are pieces (added once).
 */
export const TOWN_LAYOUT_VERSION = 3;

/**
 * Layouts saved from this time on without a version aren't upgraded (they
 * come from something that doesn't know about versions; see
 * upgradeTownLayout). Set to when open-plan homes ship.
 */
export const TOWN_LAYOUT_UPGRADE_BEFORE = Date.parse('2026-12-09T00:00:00Z');

const rowOf = (builtin: string, x0: number, x1: number, y: number, skip: number[] = []) =>
  Array.from({ length: x1 - x0 + 1 }, (_, i) => x0 + i)
    .filter((x) => !skip.includes(x))
    .map((x) => ({ builtin, x, y }));
const colOf = (builtin: string, x: number, y0: number, y1: number) =>
  Array.from({ length: y1 - y0 + 1 }, (_, i) => ({ builtin, x, y: y0 + i }));
const paint = (builtin: string, r: Rect) => rectTiles(r).map(([x, y]) => ({ builtin, x, y }));

/**
 * The open-plan home's walls between rooms, their doors and the rooms' own
 * floors, all pieces the owner can change: the bedroom behind the kitchen
 * (its door off the kitchen), the bathroom behind the dining room (its door
 * off the dining room).
 */
export const TOWN_HOME_STRUCTURE: readonly TownPlacement[] = [
  ...rowOf('wall', 14, 22, 9, [18]),
  ...rowOf('wall', 23, 30, 10, [27]),
  ...colOf('wall', 23, 11, 16),
  { builtin: 'door', x: 18, y: 9 },
  { builtin: 'door', x: 27, y: 10 },
  ...paint('floorChecker', H.rooms.kitchen),
  ...paint('floorBoards', H.rooms.bedroom),
  ...paint('floorBath', H.rooms.bathroom),
];

/** Furniture the open-plan home's new rooms start with (all movable). */
export const TOWN_HOME_ROOMS_STARTER: readonly TownPlacement[] = [
  // Kitchen, along the back wall, with an island.
  { builtin: 'fridge', x: 14, y: 2 },
  { builtin: 'stove', x: 16, y: 2 },
  { builtin: 'kitchenSink', x: 18, y: 2 },
  { builtin: 'kitchenCounter', x: 20, y: 2 },
  { builtin: 'kitchenIsland', x: 16, y: 5 },
  // Dining: a table and its chairs, a big plant.
  { builtin: 'diningTable', x: 25, y: 4 },
  { builtin: 'diningChair', x: 24, y: 4 },
  { builtin: 'diningChair', x: 24, y: 5 },
  { builtin: 'diningChair', x: 27, y: 4 },
  { builtin: 'diningChair', x: 27, y: 5 },
  { builtin: 'bigPlant', x: 29, y: 2 },
  // Bedroom: the bed and its nightstand (left out for homes that already have a bed), a rug.
  { builtin: 'bed', x: 14, y: 10 },
  { builtin: 'nightstand', x: 16, y: 10 },
  { builtin: 'rug', x: 18, y: 13 },
  { builtin: 'plant', x: 22, y: 16 },
  // Bathroom.
  { builtin: 'bathtub', x: 28, y: 16 },
  { builtin: 'toilet', x: 24, y: 16 },
  { builtin: 'bathSink', x: 26, y: 11 },
  { builtin: 'shower', x: 30, y: 11 },
  { builtin: 'washer', x: 30, y: 14 },
  { builtin: 'plant', x: 24, y: 11 },
];

/** What a space looks like before its owner has designed it. */
export const TOWN_DEFAULT_LAYOUT: Record<TownSpace, TownPlacement[]> = {
  home: [
    // The living room, where you come in: a sitting room round a fireplace,
    // with a reading corner.
    { builtin: 'rug', x: 5, y: 4 },
    { builtin: 'fireplace', x: 6, y: 2 },
    { builtin: 'tallBookcase', x: 1, y: 2 },
    { builtin: 'tallBookcase', x: 3, y: 2 },
    { builtin: 'bookshelf', x: 11, y: 2 },
    { builtin: 'table', x: 6, y: 4 },
    { builtin: 'couch', x: 6, y: 6 },
    { builtin: 'armchair', x: 4, y: 5 },
    { builtin: 'armchair', x: 9, y: 5 },
    { builtin: 'readingChair', x: 2, y: 5 },
    { builtin: 'floorLamp', x: 1, y: 5 },
    { builtin: 'plant', x: 12, y: 8 },
    { builtin: 'plant', x: 1, y: 8 },
    ...TOWN_HOME_STRUCTURE,
    ...TOWN_HOME_ROOMS_STARTER,
  ],
  yard: [
    { builtin: 'pine', x: 4, y: 4 },
    { builtin: 'pine', x: 6, y: 3 },
    { builtin: 'pine', x: 26, y: 4 },
    { builtin: 'pine', x: 27, y: 7 },
    { builtin: 'pine', x: 5, y: 18 },
  ],
};

/**
 * Keep what a layout may show, in order: known starter objects that fit the
 * space, stay on buildable tiles, leave the keep-clear tiles walkable, and
 * don't overlap another solid object, and never wall off part of the space
 * (every open tile stays reachable from the door). Floors paint one tile
 * each (one a tile, under everything); a door stands in a straight wall.
 * Each kind has its own cap. Anything else is dropped, never
 * "fixed" (a later valid placement isn't affected by an earlier bad one).
 * Owned rpg.actor items are skipped until they can describe themselves as
 * world objects. A display piece keeps only items in `owner`'s own repo
 * (`townDisplay`). A collected item stays only if `owned` (its owner's
 * collection) has it: none at all without one.
 */
export function validateTownLayout(
  space: TownSpace,
  placements: unknown,
  owner: string | null,
  owned: { has(id: string): boolean } | null = null,
): TownPlacement[] {
  if (!Array.isArray(placements)) return [];
  // Most layouts wall nothing off: check reachability once, for everything.
  // Only if something does, go piece by piece (dropping the one that does).
  const quick = keepPlacements(space, placements, owner, owned, false);
  if (allReachable(space, quick.solid)) return quick.kept;
  return keepPlacements(space, placements, owner, owned, true).kept;
}

function keepPlacements(
  space: TownSpace,
  placements: unknown[],
  owner: string | null,
  owned: { has(id: string): boolean } | null,
  /** Check every solid piece leaves every tile reachable (else: checked once, after). */
  eachReachable: boolean,
): { kept: TownPlacement[]; solid: Set<string> } {
  const area = TOWN_BUILD_AREA[space];
  const clear = TOWN_KEEP_CLEAR[space];
  const fixed = FIXED_BLOCKS[space];
  const solid = new Set<string>();
  const walls = new Set<string>();
  const floored = new Set<string>();
  const kept: TownPlacement[] = [];
  /** Doors are checked once every wall is in; until then, held in their place in `kept`. */
  const doors = new Set<TownPlacement>();
  /** Pieces standing on a surface or the floor: checked once every surface is in. */
  const tabletop = new Set<TownPlacement>();
  /** Tiles under a surface (a counter's, a table's top). */
  const surfaces = new Set<string>();
  /** Back-wall tiles something hangs on (one thing each). */
  const hung = new Set<string>();
  const counts = new Map<string, number>();
  const perKind = { furniture: 0, structure: 0, floor: 0 };
  let shown = 0;
  for (const raw of placements.slice(0, TOWN_MAX_ENTRIES)) {
    if (!raw || typeof raw !== 'object') continue;
    const p = raw as Record<string, unknown>;
    const { x, y } = p;
    if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
    const px = x as number;
    const py = y as number;
    const builtin = typeof p.builtin === 'string' ? p.builtin : undefined;
    const def = townBuiltin(builtin);
    if (!builtin || !def?.spaces.includes(space)) continue;
    if (isTownItemId(builtin) && !owned?.has(builtin)) continue;
    const kind = def.kind ?? 'furniture';
    if (perKind[kind] >= KIND_MAX[kind]) continue;
    const count = counts.get(builtin) ?? 0;
    if ('max' in def && def.max !== undefined && count >= def.max) continue;
    if (def.mount === 'wall') {
      // Indoors on the back wall (its two rows, inside the outer walls); in
      // the yard on the house's front, clear of its door. One thing a tile.
      const wallTiles = rectTiles({ x: px, y: py, w: def.w, h: def.h }).map(([tx, ty]) =>
        key(tx, ty),
      );
      const onWall =
        space === 'home'
          ? px >= 1 && py >= 0 && px + def.w <= H.w - 1 && py + def.h <= 2
          : px >= N.house.x &&
            py >= N.house.y &&
            px + def.w <= N.house.x + N.house.w &&
            py + def.h <= N.house.y + N.house.h &&
            !wallTiles.some((t) => HOUSE_DOOR.has(t));
      if (!onWall || wallTiles.some((t) => hung.has(t))) continue;
      for (const t of wallTiles) hung.add(t);
      counts.set(builtin, count + 1);
      perKind[kind]++;
      const flipped = townRotation({ builtin, rotation: p.rotation as number | undefined });
      kept.push({ builtin, x: px, y: py, ...(flipped ? { rotation: flipped } : {}) });
      continue;
    }
    const rotation = townRotation({ builtin, rotation: p.rotation as number | undefined });
    const fp = rotation % 2 === 1 ? { w: def.h, h: def.w } : { w: def.w, h: def.h };
    if (px < area.x || py < area.y || px + fp.w > area.x + area.w || py + fp.h > area.y + area.h) {
      continue;
    }
    const tiles = rectTiles({ x: px, y: py, w: fp.w, h: fp.h }).map(([tx, ty]) => key(tx, ty));
    if (tiles.some((t) => fixed.has(t))) continue;
    if (kind === 'floor') {
      // Paint: one floor a tile, anywhere on the floor (doorways too).
      const t = key(px, py);
      if (floored.has(t)) continue;
      floored.add(t);
      perKind.floor++;
      kept.push({ builtin, x: px, y: py });
      continue;
    }
    if (tiles.some((t) => clear.has(t))) continue;
    if (builtin === 'door') {
      const door = { builtin, x: px, y: py };
      doors.add(door);
      kept.push(door);
      continue;
    }
    if (def.mount === 'table') {
      // On the floor or a surface: which, once every surface is in.
      const piece = { builtin, x: px, y: py, ...(rotation ? { rotation } : {}) };
      tabletop.add(piece);
      counts.set(builtin, count + 1);
      perKind[kind]++;
      kept.push(piece);
      continue;
    }
    if (def.solid) {
      if (tiles.some((t) => solid.has(t))) continue;
      if (eachReachable) {
        const next = new Set(solid);
        for (const t of tiles) next.add(t);
        if (!allReachable(space, next)) continue;
      }
      for (const t of tiles) solid.add(t);
      if (builtin === 'wall') for (const t of tiles) walls.add(t);
      if (def.surface) for (const t of tiles) surfaces.add(t);
    }
    counts.set(builtin, count + 1);
    perKind[kind]++;
    const display = townDisplay(owner, builtin, p.display, TOWN_MAX_DISPLAYED - shown);
    shown += display.length;
    kept.push({
      builtin: p.builtin as string,
      x: px,
      y: py,
      ...(rotation ? { rotation } : {}),
      ...(display.length ? { display } : {}),
    });
  }
  // A door stands in a straight wall: wall (or another door, or the house's
  // own wall) on its left and right, and nothing solid where it stands.
  const doorAt = new Set([...doors].map((d) => key(d.x, d.y)));
  const isWall = (x: number, y: number) =>
    walls.has(key(x, y)) || doorAt.has(key(x, y)) || (space === 'home' && !townHomeFloor(x, y));
  const doorTiles = new Set<string>();
  const onTop = new Set<string>();
  const result = kept.filter((p) => {
    if (tabletop.has(p)) {
      // Over something solid only if it's a surface; one a tile.
      const t = key(p.x, p.y);
      if ((solid.has(t) && !surfaces.has(t)) || onTop.has(t)) return false;
      onTop.add(t);
      return true;
    }
    if (!doors.has(p)) return true;
    const t = key(p.x, p.y);
    if (perKind.structure >= KIND_MAX.structure || doorTiles.has(t) || solid.has(t)) return false;
    if (!isWall(p.x - 1, p.y) || !isWall(p.x + 1, p.y)) return false;
    doorTiles.add(t);
    perKind.structure++;
    return true;
  });
  return { kept: result, solid };
}

/** A layout record's version (missing or unknown: 1, from before open-plan homes). */
export function townLayoutVersion(raw: unknown): number {
  return Number.isInteger(raw) && (raw as number) > 0 ? (raw as number) : 1;
}

type Piece = { builtin?: unknown; x?: unknown; y?: unknown };
const inRoom = (r: Rect, p: Piece) =>
  typeof p.x === 'number' &&
  typeof p.y === 'number' &&
  p.x >= r.x &&
  p.x < r.x + r.w &&
  p.y >= r.y &&
  p.y < r.y + r.h;

/**
 * Move a piece to the first spot in `room` where it fits: on open floor,
 * clear of everything solid the rules keep, and leaving every tile
 * reachable. Left where it is if there's nowhere. The rest are validated
 * once, and each spot is a cheap local check (records come from anyone on
 * the network: this mustn't cost a full validation per tile).
 */
function moveInto(list: unknown[], index: number, room: Rect): unknown[] {
  const piece = list[index] as Piece & { rotation?: unknown };
  if (typeof piece.builtin !== 'string') return list;
  const fp = townFootprint({
    builtin: piece.builtin,
    rotation: typeof piece.rotation === 'number' ? piece.rotation : undefined,
  });
  if (!fp) return list;
  const solid = new Set<string>();
  for (const p of validateTownLayout(
    'home',
    list.filter((_, j) => j !== index),
    null,
  )) {
    const pfp = townFootprint(p);
    if (!townBuiltin(p.builtin)?.solid || !pfp) continue;
    for (const [tx, ty] of rectTiles({ x: p.x, y: p.y, ...pfp })) solid.add(key(tx, ty));
  }
  const blocked = (t: string) =>
    solid.has(t) || TOWN_KEEP_CLEAR.home.has(t) || FIXED_BLOCKS.home.has(t);
  for (let y = room.y; y + fp.h <= room.y + room.h; y++) {
    for (let x = room.x; x + fp.w <= room.x + room.w; x++) {
      const tiles = rectTiles({ x, y, ...fp }).map(([tx, ty]) => key(tx, ty));
      if (tiles.some(blocked)) continue;
      if (!allReachable('home', new Set([...solid, ...tiles]))) continue;
      const next = list.slice();
      next[index] = { ...piece, x, y };
      return next;
    }
  }
  return list;
}

/**
 * A home layout from an older version, brought up to date (once: it's then
 * the owner's to change). From before open plan: the new rooms' starter
 * furniture is added (anything that wouldn't fit next to the owner's own
 * pieces is left out; no second bed). From before the front room was the
 * living room: the walls, doors and floors between rooms are added, and a
 * bed and nightstand in the living room move to the bedroom, if they fit.
 * Other spaces, and current homes, as they are.
 */
export function upgradeTownLayout(
  space: TownSpace,
  placements: unknown,
  version: number,
  /** When it was saved (the record's updatedAt): one saved since this release with no version is as written. */
  savedAt?: unknown,
): unknown {
  if (space !== 'home' || version >= TOWN_LAYOUT_VERSION || !Array.isArray(placements)) {
    return placements;
  }
  // No version, saved since open-plan homes came out: written by something
  // that doesn't know about them (another app, a tab from before). Show it as
  // its owner wrote it; don't put back what they took out.
  if (version === 1) {
    const at =
      savedAt instanceof Date
        ? savedAt.getTime()
        : typeof savedAt === 'string'
          ? Date.parse(savedAt)
          : NaN;
    if (Number.isFinite(at) && at >= TOWN_LAYOUT_UPGRADE_BEFORE) return placements;
  }
  // Never more than a record may hold (it's anyone's to write).
  let list = (placements as unknown[]).slice(0, TOWN_MAX_ENTRIES);
  if (version < 2) {
    const hasBed = list.some((p) => (p as Piece | null)?.builtin === 'bed');
    const starter = hasBed
      ? TOWN_HOME_ROOMS_STARTER.filter((p) => p.builtin !== 'bed' && p.builtin !== 'nightstand')
      : TOWN_HOME_ROOMS_STARTER;
    list = [...list, ...starter];
  }
  if (version < 3) {
    // The walls, doors and floors go first, so they win any tile they share.
    list = [...TOWN_HOME_STRUCTURE, ...list];
    // One bed and one nightstand at most: the first of each in the living room.
    for (const name of ['bed', 'nightstand']) {
      const i = list.findIndex((p) => {
        const piece = p as Piece | null;
        return piece?.builtin === name && inRoom(H.rooms.living, piece);
      });
      if (i >= 0) list = moveInto(list, i, H.rooms.bedroom);
    }
  }
  return list;
}
