// Shared scene model for proto town. Spaces are separate scenes, each its own
// server room: avatars, chat and voice only flow within a scene, so who can
// see you falls out of which scene you're in. The server needs the scene
// shapes too, to clamp positions and place arrivals.

export const TOWN_TILE = 32;

/**
 * - `home` — your private room. You spawn here; guests need you to let them in.
 * - `neighborhood` — outside your front door, behind a gate. Community only.
 * - `square` — the public town square outside every gate. Everyone.
 * - `arcade` — inside the arcade, off the square. Public, like the square.
 * - the shops (`theater`, `grocery`, …) — inside each building on the square. Public.
 * - `screen1`…`screen9` — the theater's screening rooms: 1–3 off its lobby, the
 *   rest off `theaterHall`, a hallway the lobby opens onto when there's more on. Public.
 */
export type TownSceneKind = 'home' | 'neighborhood' | TownPublicKind;

/** Buildings on the square you can walk into, besides the arcade (town hall isn't open yet). */
export type TownShopKind =
  | 'theater'
  | 'homeGoods'
  | 'gallery'
  | 'grocery'
  | 'petStore'
  | 'carDealer'
  | 'mechanic'
  | 'nursery'
  /** The glass greenhouse beside the nursery (not a building with a marquee). */
  | 'greenhouse'
  /** Downtown Station: stairs down from the square to the trains (not a building either). */
  | 'station';

/** The theater's screening rooms: three off the lobby, six more off the hallway. */
export type TownScreenKind =
  | 'screen1'
  | 'screen2'
  | 'screen3'
  | 'screen4'
  | 'screen5'
  | 'screen6'
  | 'screen7'
  | 'screen8'
  | 'screen9';

/** The shops in Old Town's terraces, inside (where you collect for your home and yard). */
export type TownDistrictShopKind = 'otAntiques' | 'otGarden';
export const TOWN_DISTRICT_SHOP_KINDS: readonly TownDistrictShopKind[] = ['otAntiques', 'otGarden'];

/** Rooms inside town's buildings that are drawn from one plan each (not the arcade). */
export type TownInteriorKind =
  | TownShopKind
  | 'theaterHall'
  | TownScreenKind
  | 'arcadeRestroom'
  | TownDistrictShopKind;

export const TOWN_SHOP_KINDS: readonly TownShopKind[] = [
  'theater',
  'homeGoods',
  'gallery',
  'grocery',
  'petStore',
  'carDealer',
  'mechanic',
  'nursery',
  'greenhouse',
  'station',
];
export const TOWN_SCREEN_KINDS: readonly TownScreenKind[] = [
  'screen1',
  'screen2',
  'screen3',
  'screen4',
  'screen5',
  'screen6',
  'screen7',
  'screen8',
  'screen9',
];
/** Screening rooms off the theater's lobby; the rest are off its hallway. */
export const TOWN_LOBBY_SCREENS = 3;
export const TOWN_INTERIOR_KINDS: readonly TownInteriorKind[] = [
  ...TOWN_SHOP_KINDS,
  'theaterHall',
  ...TOWN_SCREEN_KINDS,
  'arcadeRestroom',
  ...TOWN_DISTRICT_SHOP_KINDS,
];

/**
 * Districts out along the train line from Downtown Station (the square): you
 * get there by train, and step off onto their own platform. Public.
 */
export type TownDistrictKind = 'oldTown';

export const TOWN_DISTRICT_KINDS: readonly TownDistrictKind[] = ['oldTown'];

/** Scenes everyone shares: one of each, open to all, nobody owns them. */
export type TownPublicKind = 'square' | 'arcade' | TownInteriorKind | TownDistrictKind;

export const TOWN_PUBLIC_KINDS: readonly TownPublicKind[] = [
  'square',
  'arcade',
  ...TOWN_INTERIOR_KINDS,
  ...TOWN_DISTRICT_KINDS,
];

/** A district out along the train line (drawn outdoors, reached by train). */
export function townSceneDistrict(kind: TownSceneKind): kind is TownDistrictKind {
  return (TOWN_DISTRICT_KINDS as readonly string[]).includes(kind);
}

export type TownScene = { kind: 'home' | 'neighborhood'; owner: string } | { kind: TownPublicKind };

/** Public scenes follow the square's rules: open, everyone sees everyone (or friends of friends). */
export function townScenePublic(kind: TownSceneKind): kind is TownPublicKind {
  return (TOWN_PUBLIC_KINDS as readonly string[]).includes(kind);
}

/** A room inside one of town's buildings (drawn from its plan). */
export function townSceneInterior(kind: TownSceneKind): kind is TownInteriorKind {
  return (TOWN_INTERIOR_KINDS as readonly string[]).includes(kind);
}

// ATProto DID syntax (method-specific id can't end in ':' or '%'), length-capped.
const DID_RE = /^did:[a-z]+:[a-zA-Z0-9._:%-]{0,2000}[a-zA-Z0-9._-]$/;

/** Wire id of a scene: `home:{did}`, `neighborhood:{did}`, or a public scene's kind (`square`, …). */
export function townSceneId(scene: TownScene): string {
  return 'owner' in scene ? `${scene.kind}:${scene.owner}` : scene.kind;
}

/** Inverse of `townSceneId`; null for anything malformed. */
export function parseTownSceneId(id: string): TownScene | null {
  if ((TOWN_PUBLIC_KINDS as readonly string[]).includes(id)) return { kind: id as TownPublicKind };
  const sep = id.indexOf(':');
  if (sep < 0) return null;
  const kind = id.slice(0, sep);
  const owner = id.slice(sep + 1);
  if ((kind === 'home' || kind === 'neighborhood') && DID_RE.test(owner)) {
    return { kind, owner };
  }
  return null;
}

/** A tile rect that, stepped on, takes you to another scene. */
export interface TownDoorway {
  x: number;
  y: number;
  w: number;
  h: number;
  to: TownSceneKind;
  /** Square gates: which slot of the gate row (see TOWN_SQUARE_LAYOUT). */
  slot?: number;
}

/** A neighborhood gate in the square, assigned to an owner by the server. */
export interface TownGate {
  owner: string;
  slot: number;
}

/** World-px arrival point and facing (Avatar DIR_*: 0 down, 1 left, 2 right, 3 up). */
export interface TownSpawn {
  x: number;
  y: number;
  dir: number;
}

export interface TownLayout {
  /** Size in tiles. */
  w: number;
  h: number;
  doorways: TownDoorway[];
  /** Where you appear, keyed by the scene kind you arrived from. */
  arrivals: Partial<Record<TownSceneKind, TownSpawn>>;
  /** Where you appear when joining fresh (or from an unlisted scene). */
  spawn: TownSpawn;
}

const DIR_DOWN = 0;
const DIR_LEFT = 1;
const DIR_UP = 3;

/** Centre of a tile row, between two door tiles starting at `fromX`. */
function between(fromX: number, ty: number, dir: number): TownSpawn {
  return { x: (fromX + 1) * TOWN_TILE, y: ty * TOWN_TILE + TOWN_TILE / 2, dir };
}

/**
 * Home: an open-plan L, walls round the outside. The living room (the
 * original room, so saved designs stay where they were) is at the front
 * left, with the front door. The kitchen and the dining room open off its
 * right; behind them, the bedroom and the bathroom. The corner below the
 * living room is outside. Back wall two rows tall, the rest one tile.
 *
 * Only the outside walls are fixed. The walls between rooms, their doors
 * and the rooms' own floors are pieces the owner can move (see
 * TOWN_HOME_STRUCTURE), so `rooms` is where things start, not a rule.
 */
export const TOWN_HOME_LAYOUT = {
  w: 32,
  h: 18,
  door: { x: 6, y: 9, w: 2, h: 1 },
  rooms: {
    living: { x: 1, y: 2, w: 13, h: 7 },
    kitchen: { x: 14, y: 2, w: 8, h: 7 },
    dining: { x: 22, y: 2, w: 9, h: 8 },
    bedroom: { x: 14, y: 10, w: 9, h: 7 },
    bathroom: { x: 24, y: 11, w: 7, h: 6 },
  },
} as const;

/**
 * A home's floor (somewhere you can stand or put things): inside the
 * outside walls, not the outside corner or the wall round it.
 */
export function townHomeFloor(x: number, y: number): boolean {
  const H = TOWN_HOME_LAYOUT;
  const L = H.rooms.living;
  if (x < 1 || x > H.w - 2 || y < 2 || y > H.h - 2) return false;
  return !(x <= L.x + L.w - 1 && y >= H.door.y);
}

/** The corner of a home's map below the living room: outside, nothing drawn there. */
export function townHomeOutside(x: number, y: number): boolean {
  const L = TOWN_HOME_LAYOUT.rooms.living;
  return x < L.x + L.w - 1 && y > TOWN_HOME_LAYOUT.door.y;
}

/** Neighborhood: forest edge, fenced yard, your house with its door and a gate out. */
export const TOWN_NEIGHBORHOOD_LAYOUT = {
  w: 32,
  h: 24,
  fence: { x: 1, y: 1, w: 30, h: 22 },
  gate: { x: 15, y: 22, w: 2, h: 1 },
  house: { x: 12, y: 8, w: 8, h: 4 },
  door: { x: 15, y: 11, w: 2, h: 1 },
  /** The town guide's spot in your own yard, beside the path to the gate. */
  guide: { x: 18, y: 16 },
} as const;

/** The town's buildings, each standing on the square. */
export type TownBuildingId =
  | 'arcade'
  | 'theater'
  | 'townHall'
  | 'nursery'
  | 'homeGoods'
  | 'gallery'
  | 'carDealer'
  | 'mechanic'
  | 'grocery'
  | 'petStore';

/** A tile rect. */
export interface TownRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Town square: a gate row along the top fence (one gate per neighborhood you
 * can enter, yours in the middle), then town itself — a row of buildings
 * along Main Street, a stone plaza with a fountain between two avenues,
 * Market Street along the bottom, and the dealership's lot and the nursery's
 * garden either side of the plaza. Every building's front (and door) faces
 * down, onto the sidewalk below it.
 */
export const TOWN_SQUARE_LAYOUT = {
  w: 56,
  h: 38,
  fenceY: 1,
  /** Left tile x of each two-tile gate slot. */
  gateSlots: [11, 15, 19, 23, 27, 31, 35, 39, 43],
  /** Your own neighborhood's gate. */
  ownSlot: 4,
  /** Sidewalks down from the gate row to Main Street, either side of town hall. */
  paths: [
    { x: 21, y: 4, w: 2, h: 7 },
    { x: 33, y: 4, w: 2, h: 7 },
  ],
  /** Two-lane roads: streets run across, avenues run down between them. */
  streets: [
    { x: 0, y: 12, w: 56, h: 2 },
    { x: 0, y: 30, w: 56, h: 2 },
  ],
  avenues: [
    { x: 14, y: 14, w: 2, h: 16 },
    { x: 40, y: 14, w: 2, h: 16 },
  ],
  /** Paved, with four lawns between its paths and the fountain where they cross. */
  plaza: { x: 17, y: 15, w: 22, h: 14 },
  lawns: [
    { x: 19, y: 17, w: 8, h: 4 },
    { x: 29, y: 17, w: 8, h: 4 },
    { x: 19, y: 23, w: 8, h: 4 },
    { x: 29, y: 23, w: 8, h: 4 },
  ],
  fountain: { x: 27, y: 21, w: 2, h: 2 },
  benches: [
    { x: 22, y: 16, w: 2, h: 1 },
    { x: 32, y: 16, w: 2, h: 1 },
    { x: 22, y: 27, w: 2, h: 1 },
    { x: 32, y: 27, w: 2, h: 1 },
  ],
  /** The car dealer's lot (cars parked in rows) and the nursery's garden. */
  carLot: { x: 1, y: 20, w: 12, h: 9 },
  garden: { x: 43, y: 20, w: 12, h: 9 },
  buildings: {
    homeGoods: { x: 2, y: 6, w: 4, h: 5 },
    gallery: { x: 7, y: 7, w: 4, h: 4 },
    arcade: { x: 15, y: 5, w: 6, h: 6 },
    townHall: { x: 23, y: 4, w: 10, h: 7 },
    theater: { x: 35, y: 5, w: 6, h: 6 },
    grocery: { x: 43, y: 7, w: 6, h: 4 },
    petStore: { x: 50, y: 7, w: 4, h: 4 },
    carDealer: { x: 2, y: 15, w: 6, h: 4 },
    mechanic: { x: 9, y: 16, w: 3, h: 3 },
    nursery: { x: 45, y: 15, w: 4, h: 4 },
  } satisfies Record<TownBuildingId, TownRect>,
  /** Stepping here lists every neighborhood you can visit. */
  signpost: { x: 37, y: 3 },
  /** The town guide's (ProtoBuddy's) spot right of the fountain; he strolls around it. */
  guide: { x: 31, y: 22 },
} as const;

/** Every building in the square, in a fixed order. */
export const TOWN_BUILDING_IDS = Object.keys(TOWN_SQUARE_LAYOUT.buildings) as TownBuildingId[];

/** The arcade's glass doors on the square: the middle two tiles of its front row. */
export const TOWN_ARCADE_DOOR = {
  x: TOWN_SQUARE_LAYOUT.buildings.arcade.x + 2,
  y: TOWN_SQUARE_LAYOUT.buildings.arcade.y + TOWN_SQUARE_LAYOUT.buildings.arcade.h - 1,
  w: 2,
  h: 1,
} as const;

/** Things to do in the arcade. Each will launch a game (or a counter) of its own. */
export type TownArcadeStationId =
  | 'hopper'
  | 'hurdles'
  | 'racer'
  | 'claw'
  | 'jukebox'
  | 'pool'
  | 'darts'
  | 'airHockey'
  | 'skeeBall'
  | 'basketball'
  | 'concessions'
  | 'prizes'
  | 'restrooms';

/**
 * Inside the arcade: back wall (two rows) with the restrooms' doors, a row of
 * cabinets against it, and the concessions counter on the right; game tables
 * across the floor; café tables, a prize counter and the way out at the
 * bottom. Like every scene, things face down, toward you.
 */
export const TOWN_ARCADE_LAYOUT = {
  w: 26,
  h: 18,
  door: { x: 12, y: 17, w: 2, h: 1 },
  /** Where each station stands (and blocks). Wall-mounted ones sit in the back wall. */
  stations: {
    restrooms: { x: 2, y: 0, w: 3, h: 2 },
    hopper: { x: 7, y: 2, w: 1, h: 1 },
    hurdles: { x: 9, y: 2, w: 1, h: 1 },
    racer: { x: 11, y: 2, w: 3, h: 1 },
    claw: { x: 14, y: 2, w: 1, h: 1 },
    jukebox: { x: 16, y: 2, w: 1, h: 1 },
    concessions: { x: 18, y: 5, w: 7, h: 1 },
    pool: { x: 3, y: 8, w: 4, h: 2 },
    darts: { x: 6, y: 5, w: 2, h: 1 },
    airHockey: { x: 10, y: 8, w: 3, h: 2 },
    skeeBall: { x: 3, y: 13, w: 3, h: 2 },
    basketball: { x: 10, y: 13, w: 3, h: 2 },
    prizes: { x: 19, y: 14, w: 3, h: 1 },
  } satisfies Record<TownArcadeStationId, TownRect>,
} as const;

/** The restrooms' door in the arcade's back wall (the middle of their doors' art): in you go. */
export const TOWN_ARCADE_RESTROOM_DOOR = { x: 3, y: 1, w: 1, h: 1 } as const;

export const TOWN_ARCADE_STATION_IDS = Object.keys(
  TOWN_ARCADE_LAYOUT.stations,
) as TownArcadeStationId[];

/** Each shop's doors on the square: on its front row, under its door art. */
export const TOWN_SHOP_DOORS: Record<TownShopKind, TownRect> = {
  theater: { x: 37, y: 10, w: 2, h: 1 },
  homeGoods: { x: 4, y: 10, w: 2, h: 1 },
  gallery: { x: 9, y: 10, w: 2, h: 1 },
  grocery: { x: 45, y: 10, w: 2, h: 1 },
  petStore: { x: 52, y: 10, w: 2, h: 1 },
  carDealer: { x: 4, y: 18, w: 2, h: 1 },
  mechanic: { x: 9, y: 18, w: 2, h: 1 },
  nursery: { x: 46, y: 18, w: 2, h: 1 },
  // The greenhouse stands a tile past the nursery (x 50–53); its glass doors are its middle two.
  greenhouse: { x: 51, y: 18, w: 2, h: 1 },
  // The top step of the stairs down to Downtown Station, below Second Street's sidewalk.
  station: { x: 27, y: 33, w: 2, h: 1 },
};

/** Downtown Station's stairs on the square (the top step is its door; the rest is stairway). */
export const TOWN_STATION_STAIRS = { x: 27, y: 33, w: 2, h: 3 } as const;

/**
 * Downtown Station's platform edge: stand on the yellow line and the route
 * map opens (pick a stop to ride there).
 */
export const TOWN_STATION_BOARDING = { x: 1, y: 4, w: 24, h: 1 } as const;

/** Where you step off a train at Downtown Station: the middle of the platform, facing in. */
export const TOWN_STATION_PLATFORM = { x: 12, y: 6 } as const;

/**
 * Old Town: a Georgian quarter. Its platform runs along the top (the
 * yellow line is where you board), the stairs down from it lead between
 * two terraces of townhouses to a cobbled street, and across the street is
 * the Green, a railed garden square with a well in the middle.
 */
export const TOWN_OLD_TOWN_LAYOUT = {
  w: 48,
  h: 30,
  /** The platform's yellow line: stand on it to ride. */
  boarding: { x: 6, y: 3, w: 36, h: 1 },
  /** Where you step off the train. */
  platform: { x: 24, y: 4 },
  /** The platform (paved, behind its railing; the stairs down are its gap). */
  platformArea: { x: 6, y: 3, w: 36, h: 3 },
  stairs: { x: 22, y: 6, w: 4, h: 1 },
  /** The terraces either side of the walk down from the stairs. */
  terraces: [
    { x: 2, y: 7, w: 20, h: 4 },
    { x: 26, y: 7, w: 20, h: 4 },
  ],
  walk: { x: 22, y: 7, w: 4, h: 4 },
  /** The street, sidewalks either side. */
  street: { x: 0, y: 12, w: 48, h: 2 },
  sidewalks: [
    { x: 0, y: 11, w: 48, h: 1 },
    { x: 0, y: 14, w: 48, h: 1 },
    { x: 0, y: 27, w: 48, h: 1 },
  ],
  southStreet: { x: 0, y: 28, w: 48, h: 1 },
  /** The Green: railed all round, a gate in the middle of its top and bottom. */
  green: { x: 4, y: 15, w: 40, h: 12 },
  gates: [
    { x: 24, y: 15, w: 2, h: 1 },
    { x: 24, y: 26, w: 2, h: 1 },
  ],
  /** Its paths: across the middle, and down from gate to gate. */
  paths: [
    { x: 5, y: 20, w: 38, h: 2 },
    { x: 24, y: 16, w: 2, h: 10 },
  ],
  /** Where the paths cross. */
  well: { x: 24, y: 20, w: 2, h: 2 },
  /**
   * The district's shops, each a townhouse in a terrace: its front, and the
   * sidewalk in front of its door where you stand to browse.
   */
  shops: {
    antiques: { x: 8, y: 7, w: 4, h: 4 },
    garden: { x: 32, y: 7, w: 4, h: 4 },
  },
  /** Their front doors (on the terrace's bottom row): step in to go inside. */
  shopDoors: {
    antiques: { x: 9, y: 10, w: 2, h: 1 },
    garden: { x: 34, y: 10, w: 1, h: 1 },
  },
} as const;

/** A shop in a district: where you collect things for your home and yard. */
export type TownShopId = 'antiques' | 'garden';
export const TOWN_SHOP_IDS: readonly TownShopId[] = ['antiques', 'garden'];

/** What each shop sells: the packs it's stocked from, and for which space. */
export const TOWN_SHOPS: Readonly<
  Record<
    TownShopId,
    { packs: readonly string[]; space: 'home' | 'yard'; scene: TownDistrictShopKind }
  >
> = {
  antiques: { packs: ['georgianRow', 'renaissance-villa'], space: 'home', scene: 'otAntiques' },
  garden: { packs: ['georgianRow', 'renaissance-villa'], space: 'yard', scene: 'otGarden' },
};

/** The shop whose inside this is, if it's one. */
export function townShopIn(kind: TownSceneKind): TownShopId | null {
  if (kind === 'otAntiques') return 'antiques';
  if (kind === 'otGarden') return 'garden';
  return null;
}

/** Where you stand to board a train in a scene (its platform's yellow line), if it has one. */
export function townBoardingAt(kind: TownSceneKind, tx: number, ty: number): boolean {
  const r =
    kind === 'station'
      ? TOWN_STATION_BOARDING
      : kind === 'oldTown'
        ? TOWN_OLD_TOWN_LAYOUT.boarding
        : null;
  return !!r && tx >= r.x && tx < r.x + r.w && ty >= r.y && ty < r.y + r.h;
}

/** A room inside a building: its size, the way out (bottom middle), and doors further in. */
export interface TownInteriorLayout {
  w: number;
  h: number;
  door: TownRect;
  /**
   * Doorways to rooms further in: in the back wall (row 1), or an opening in
   * the right-hand wall (x = w - 1).
   */
  inner: readonly (TownRect & { to: TownInteriorKind })[];
}

function room(w: number, h: number, inner: TownInteriorLayout['inner'] = []): TownInteriorLayout {
  return { w, h, door: { x: w / 2 - 1, y: h - 1, w: 2, h: 1 }, inner };
}

/** A screening room (they're all alike): the screen on the back wall, seats facing it. */
const SCREEN_ROOM = room(26, 16);

/** The opening in the lobby's right-hand wall onto the hallway (open when there's more on). */
export const TOWN_THEATER_HALL_DOOR = { x: 19, y: 7, w: 1, h: 2 } as const;

/**
 * Inside town's buildings. Rooms are an even number of tiles wide so the
 * door sits in the middle. The theater's lobby leads on to its screening
 * rooms through doors in its back wall.
 */
export const TOWN_INTERIOR_LAYOUTS: Record<TownInteriorKind, TownInteriorLayout> = {
  theater: room(20, 14, [
    { x: 3, y: 1, w: 2, h: 1, to: 'screen1' },
    { x: 9, y: 1, w: 2, h: 1, to: 'screen2' },
    { x: 15, y: 1, w: 2, h: 1, to: 'screen3' },
    { ...TOWN_THEATER_HALL_DOOR, to: 'theaterHall' },
  ]),
  // A hallway of six more screening rooms, each door with what's on beside it.
  theaterHall: room(
    28,
    9,
    TOWN_SCREEN_KINDS.slice(TOWN_LOBBY_SCREENS).map((to, i) => ({
      x: 2 + 4 * i,
      y: 1,
      w: 2,
      h: 1,
      to,
    })),
  ),
  homeGoods: room(18, 12),
  gallery: room(18, 12),
  grocery: room(18, 13),
  petStore: room(16, 12),
  carDealer: room(20, 12),
  mechanic: room(16, 12),
  nursery: room(18, 13),
  greenhouse: room(20, 13),
  // Off the arcade's back wall: all-gender, a row of stalls and the sinks.
  arcadeRestroom: room(14, 10),
  // Old Town's shops, in its terrace: a counter at the back where you browse.
  otAntiques: room(16, 12),
  otGarden: room(16, 12),
  // The tracks and the platform at the back, the turnstiles, the ticket hall by the door.
  station: room(26, 16),
  ...(Object.fromEntries(TOWN_SCREEN_KINDS.map((k) => [k, SCREEN_ROOM])) as Record<
    TownScreenKind,
    TownInteriorLayout
  >),
};

/** Max gates the row shows (yours + others); the rest are on the signpost. */
export const TOWN_GATE_SLOTS = TOWN_SQUARE_LAYOUT.gateSlots.length;

const H = TOWN_HOME_LAYOUT;
const N = TOWN_NEIGHBORHOOD_LAYOUT;
const S = TOWN_SQUARE_LAYOUT;
const A = TOWN_ARCADE_LAYOUT;

export const TOWN_LAYOUTS: Record<TownSceneKind, TownLayout> = {
  home: {
    w: H.w,
    h: H.h,
    doorways: [{ ...H.door, to: 'neighborhood' }],
    arrivals: {},
    spawn: between(H.door.x, H.door.y - 1, DIR_UP),
  },
  neighborhood: {
    w: N.w,
    h: N.h,
    doorways: [
      { ...N.door, to: 'home' },
      { ...N.gate, to: 'square' },
    ],
    // In through the gate (walking, or off the train from Downtown Station).
    arrivals: {
      square: between(N.gate.x, N.gate.y - 1, DIR_UP),
      station: between(N.gate.x, N.gate.y - 1, DIR_UP),
      oldTown: between(N.gate.x, N.gate.y - 1, DIR_UP),
    },
    // On the doormat, facing out.
    spawn: between(N.door.x, N.door.y + 1, DIR_DOWN),
  },
  square: {
    w: S.w,
    h: S.h,
    doorways: [
      ...S.gateSlots.map((x, slot) => ({
        x,
        y: S.fenceY,
        w: 2,
        h: 1,
        to: 'neighborhood' as const,
        slot,
      })),
      { ...TOWN_ARCADE_DOOR, to: 'arcade' },
      ...TOWN_SHOP_KINDS.map((to) => ({ ...TOWN_SHOP_DOORS[to], to })),
    ],
    // Out of a building: on the sidewalk below its doors, facing the street.
    arrivals: {
      arcade: between(TOWN_ARCADE_DOOR.x, TOWN_ARCADE_DOOR.y + 1, DIR_DOWN),
      ...Object.fromEntries(
        TOWN_SHOP_KINDS.map((k) => {
          const d = TOWN_SHOP_DOORS[k];
          // Up the station's stairs: on the sidewalk above them, facing the street.
          return [
            k,
            k === 'station' ? between(d.x, d.y - 1, DIR_UP) : between(d.x, d.y + 1, DIR_DOWN),
          ];
        }),
      ),
    },
    spawn: townGateArrival(S.ownSlot),
  },
  arcade: {
    w: A.w,
    h: A.h,
    doorways: [
      { ...A.door, to: 'square' },
      { ...TOWN_ARCADE_RESTROOM_DOOR, to: 'arcadeRestroom' },
    ],
    // Just inside the doors, facing in; out of the restrooms, below their door.
    arrivals: {
      arcadeRestroom: between(
        TOWN_ARCADE_RESTROOM_DOOR.x - 0.5,
        TOWN_ARCADE_RESTROOM_DOOR.y + 1,
        DIR_DOWN,
      ),
    },
    spawn: between(A.door.x, A.door.y - 1, DIR_UP),
  },
  ...(Object.fromEntries(
    TOWN_INTERIOR_KINDS.map((kind) => [
      kind,
      kind === 'station' ? withTrainArrivals(interiorLayout(kind)) : interiorLayout(kind),
    ]),
  ) as Record<TownInteriorKind, TownLayout>),
  // Reached only by train: you step off onto the platform, facing the town.
  oldTown: {
    w: TOWN_OLD_TOWN_LAYOUT.w,
    h: TOWN_OLD_TOWN_LAYOUT.h,
    // Its shops' front doors; back out of one, on the sidewalk below it.
    doorways: TOWN_SHOP_IDS.map((id) => ({
      ...TOWN_OLD_TOWN_LAYOUT.shopDoors[id],
      to: TOWN_SHOPS[id].scene,
    })),
    arrivals: Object.fromEntries(
      TOWN_SHOP_IDS.map((id) => {
        const d = TOWN_OLD_TOWN_LAYOUT.shopDoors[id];
        return [TOWN_SHOPS[id].scene, between(d.x + d.w / 2 - 1, d.y + 1, DIR_DOWN)];
      }),
    ),
    spawn: {
      x: TOWN_OLD_TOWN_LAYOUT.platform.x * TOWN_TILE,
      y: TOWN_OLD_TOWN_LAYOUT.platform.y * TOWN_TILE + TOWN_TILE / 2,
      dir: DIR_DOWN,
    },
  },
};

/** Where a building's room's front door leads: the square, or the room it's off. */
export function townInteriorOut(kind: TownInteriorKind): TownSceneKind {
  const screen = (TOWN_SCREEN_KINDS as readonly string[]).indexOf(kind);
  if (screen >= TOWN_LOBBY_SCREENS) return 'theaterHall';
  if (screen >= 0 || kind === 'theaterHall') return 'theater';
  if (kind === 'arcadeRestroom') return 'arcade';
  if ((TOWN_DISTRICT_SHOP_KINDS as readonly string[]).includes(kind)) return 'oldTown';
  return 'square';
}

/** A building's room as a scene: out the front door, on through the inner doors. */
function interiorLayout(kind: TownInteriorKind): TownLayout {
  const L = TOWN_INTERIOR_LAYOUTS[kind];
  return {
    w: L.w,
    h: L.h,
    doorways: [{ ...L.door, to: townInteriorOut(kind) }, ...L.inner],
    // Back from a room further in: just below its door (or beside an opening
    // in the side wall), facing into this one.
    arrivals: Object.fromEntries(
      L.inner.map((d) => [
        d.to,
        d.x === L.w - 1
          ? {
              x: d.x * TOWN_TILE - TOWN_TILE / 2,
              y: d.y * TOWN_TILE + TOWN_TILE / 2,
              dir: DIR_LEFT,
            }
          : between(d.x, d.y + 1, DIR_DOWN),
      ]),
    ),
    // Just inside the front door, facing in.
    spawn: between(L.door.x, L.door.y - 1, DIR_UP),
  };
}

/** Off a train at Downtown Station (from any district): on the platform, facing in. */
function withTrainArrivals(layout: TownLayout): TownLayout {
  const off = {
    x: TOWN_STATION_PLATFORM.x * TOWN_TILE,
    y: TOWN_STATION_PLATFORM.y * TOWN_TILE + TOWN_TILE / 2,
    dir: DIR_DOWN,
  };
  return {
    ...layout,
    arrivals: {
      ...layout.arrivals,
      ...Object.fromEntries(TOWN_DISTRICT_KINDS.map((k) => [k, off])),
    },
  };
}

/** Just inside the square, below gate `slot`, facing in. */
export function townGateArrival(slot: number): TownSpawn {
  const x =
    TOWN_SQUARE_LAYOUT.gateSlots[slot] ?? TOWN_SQUARE_LAYOUT.gateSlots[TOWN_SQUARE_LAYOUT.ownSlot];
  return between(x, TOWN_SQUARE_LAYOUT.fenceY + 1, DIR_DOWN);
}

/** Where you appear entering `to` from `from` (null = fresh join). */
export function townArrival(to: TownSceneKind, from: TownSceneKind | null): TownSpawn {
  const layout = TOWN_LAYOUTS[to];
  return (from && layout.arrivals[from]) || layout.spawn;
}

export function townDoorwayAtTile(kind: TownSceneKind, tx: number, ty: number): TownDoorway | null {
  for (const d of TOWN_LAYOUTS[kind].doorways) {
    if (tx >= d.x && tx < d.x + d.w && ty >= d.y && ty < d.y + d.h) return d;
  }
  return null;
}

/**
 * The scene a doorway leads to. Homes and neighborhoods come in pairs per
 * owner; a square gate leads to whoever owns its slot (null = an empty slot).
 */
export function townDoorwayTarget(
  from: TownScene,
  door: TownDoorway,
  gates: readonly TownGate[],
): TownScene | null {
  if (townScenePublic(door.to)) return { kind: door.to };
  if ('owner' in from) return { kind: door.to, owner: from.owner };
  const gate = gates.find((g) => g.slot === door.slot);
  return gate ? { kind: 'neighborhood', owner: gate.owner } : null;
}

/** Clamp a world-px position to a scene's bounds (one tile in from the edge). */
export function townClamp(kind: TownSceneKind, x: number, y: number): { x: number; y: number } {
  const { w, h } = TOWN_LAYOUTS[kind];
  const c = (v: number, hi: number) => Math.min(Math.max(v, TOWN_TILE), (hi - 1) * TOWN_TILE);
  return { x: c(x, w), y: c(y, h) };
}

/** How long a knock waits for an answer before it's "no answer". */
export const TOWN_KNOCK_MS = 30_000;

/** How long a request to join a conversation waits for everyone's answer. */
export const TOWN_JOIN_ASK_MS = 30_000;

/**
 * Area of interest, in world px: the server only sends you avatars within
 * this box around you (comfortably larger than the viewport at 2× zoom on a
 * large monitor). Keeps move fan-out O(neighbours), not O(everyone).
 */
export const TOWN_VIEW = { halfWidth: 720, halfHeight: 480 } as const;

/**
 * Proximity voice ("aura mesh") radii, in world px. Two avatars link when they
 * come within JOIN and stay linked until they drift past LEAVE — the gap is
 * hysteresis so standing at the edge doesn't flap the conversation — and even
 * then the link holds for `linkGraceMs`, so walking around a table or
 * stepping aside for a moment doesn't end it.
 */
export const TOWN_PROXIMITY = {
  /** 4 tiles. */
  joinRadius: TOWN_TILE * 4,
  /** 6 tiles. */
  leaveRadius: TOWN_TILE * 6,
  /** How long a link outlives drifting past LEAVE. */
  linkGraceMs: 3000,
  /** Max avatars in one conversation — bounds who each mic is sent to. */
  maxClusterSize: 12,
  /** Max distance from a cluster's seed — stops daisy chains spanning the map. */
  maxSpan: TOWN_TILE * 12,
} as const;

/**
 * Scene voice: everyone who joined audio in a scene shares one LiveKit room
 * for as long as they're in it (Gather-style). Conversations never reconnect
 * anything — the server only changes who may hear whom, and each client
 * grants its tracks to its current conversation alone.
 */
export const TOWN_VOICE = {
  /** LiveKit participant cap for one scene's room. */
  sceneCap: 100,
  /** A dropped socket keeps its voice identity this long, so a reconnect resumes it. */
  resumeMs: 10_000,
} as const;

/** What's showing in one of the theater's screening rooms (picked by the server). */
export interface TownTheaterShow {
  /** Which room: 'screen1' | 'screen2' | 'screen3'. */
  screen: TownScreenKind;
  kind: 'live' | 'video';
  /** The streamer. */
  did: string;
  handle: string;
  title: string;
  /** The past stream's at-uri (kind 'video'). */
  uri?: string;
  /** A still of it, for the lobby (https). */
  thumb?: string;
}

/** A past stream on stream.place that a free screen can play. */
export interface TownTheaterVideo {
  /** Its at-uri (a `place.stream.video` record). */
  uri: string;
  did: string;
  handle: string;
  title: string;
  durationMs: number | null;
  createdAt: string;
}

/** Someone with past streams to pick from (the theater's picker). */
export interface TownTheaterPerson {
  did: string;
  handle: string;
  displayName: string;
  /** Their Bluesky avatar (https), if they have one. */
  avatar?: string;
  /** How many past streams of theirs we know of, and when the latest was. */
  count: number;
  latestAt: string;
}

/**
 * A free screen (a screening room with nothing live in it), as everyone in
 * the room sees it: what's picked, who has the remote, and where playback is.
 */
export interface TownTheaterScreenView {
  screen: TownScreenKind;
  video: TownTheaterVideo | null;
  /** Who has the remote (null: up for grabs; '': someone you can't see here). */
  holder: string | null;
  /** The remote, offered by its holder to someone in the room ('': someone you can't see). */
  offer: { from: string; to: string } | null;
  playing: boolean;
  /** Where playback is, in seconds, as of when this was sent. */
  position: number;
}
