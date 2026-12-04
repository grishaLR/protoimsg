// CSP-friendly shader path — our `script-src` does not allow `unsafe-eval`,
// and Pixi v8's default shader system uses Function() to compile shaders.
// This side-effect import swaps in a precompiled runtime.
import 'pixi.js/unsafe-eval';
import {
  Application,
  Container,
  Graphics,
  Rectangle,
  Sprite,
  Text,
  Texture,
  CanvasSource,
  type FederatedPointerEvent,
} from 'pixi.js';
import {
  TOWN_ARCADE_LAYOUT,
  TOWN_ARCADE_STATION_IDS,
  TOWN_BUILDING_IDS,
  TOWN_BUILD_AREA,
  TOWN_DEFAULT_STYLE,
  TOWN_BUILTINS,
  TOWN_MAX_PLACEMENTS,
  TOWN_MAX_STRUCTURE,
  TOWN_MAX_FLOORS,
  TOWN_PROXIMITY,
  TOWN_NEIGHBORHOOD_LAYOUT,
  TOWN_SQUARE_LAYOUT,
  townBoardingAt,
  townArrival,
  townBuiltin,
  townShopIn,
  isTownItemId,
  townItem,
  townDoorwayAtTile,
  townSceneInterior,
  townDisplaySlots,
  TOWN_SCREEN_KINDS,
  TOWN_THEATER_HALL_DOOR,
  townFootprint,
  townRotation,
  validateTownLayout,
} from '@protoimsg/shared';
import type {
  TownArcadeStationId,
  TownShopId,
  TownBuiltin,
  TownBuiltinId,
  TownDisplayed,
  TownDoorway,
  TownGate,
  TownHouseStyle,
  TownPeer,
  TownPlacement,
  TownSceneKind,
  TownSpace,
  TownScreenKind,
  TownSpawn,
  TownTheaterShow,
  TownRect,
} from '@protoimsg/shared';
import { currentSpriteUrl, normalizedSpriteUrl } from '../lib/actor-sprite';
import { GAME_MASTER_DID } from '../lib/config';
import { resolveDisplayNameForDid } from '../lib/resolve-pds';
import { Avatar, DIR_BACK, DIR_FORWARD, FRAME, DIR_LEFT, DIR_RIGHT, buildFrames } from './Avatar';
import {
  WARDROBE_SPOTS,
  arrangeWardrobe,
  buildLampGlow,
  buildArcadeKept,
  buildParkedCars,
  buildStructures,
  buildWindowGlow,
  drawPlacement,
  sceneSigns,
  type SignId,
  type SignSpec,
} from './structures';
import { loadDisplayArt } from './displayArt';
import { PeerClock, PeerTrack, type PeerSample } from './peerMotion';
import { pictureKey, type WardrobeItem } from './wardrobeItems';
import { CHALKBOARD_TEXT, POOL_CHALKBOARD } from './arcade';
import { ARCADE_PACK_SHEET, ArcadePack } from './arcadePack';
import { TOWN_CARS_SHEET, TownCars } from './cars';
import { Traffic } from './traffic';
import {
  SCKR_PIECES,
  SCKR_ROOMS_SHEET,
  SCKR_SCALE,
  SCREEN_PANEL,
  SCKR_TOWN_SHEET,
  SCKR_ZOOM,
  SckrArt,
  buildSckrHome,
  homeBakeKey,
  previewImage,
  buildSckrYard,
  sckrScenery,
  type SckrAutotile,
} from './sckr';
import { SCKR_AUTOTILES } from './sckrAtlas';
import { townCatalog } from './catalog';
import { TRAIN_LABEL, buildSckrOldTown } from './sckrOldTown';
import { OLD_TOWN_CATS } from './oldTown';
import { TownCats } from './cats';
import { SCKR_ROOF_ROWS, buildSckrGateRow, buildSckrSquare } from './sckrSquare';
import { STREAMPLACE_MARK_SVG } from './streamPlaceMark';
import {
  FRAME_LABEL,
  buildSckrInterior,
  frameRect,
  interiorPlan,
  stationHeight,
} from './sckrInterior';
import { SQUARE_TRAFFIC } from './city';
import { Marquee } from './marquee';
import { OPENPIXELS_SHEET, OpenPixels } from './openpixels';
import {
  ASSET_BASE,
  OBJ_SCALE,
  SCENE_MAPS,
  SPRITE_PIECES,
  TILE,
  gateSlotAt,
  layoutBlocks,
  sceneSpace,
  type SceneMap,
} from './map';
import { isTextEntry, panelOwnsKeys, spaceBelongsToFocus } from '../lib/key-focus';

export type { SignId };

const SCALE = 2; // world zoom
/** The furthest a home zooms out to fit the screen (beyond it, it scrolls). */
const HOME_MIN_ZOOM = 1;
/** The Decorator's thumbnails, in CSS px square. */
const THUMB_PX = 64;
/** Room the selection toolbar needs above a piece, and half its width (kept on screen). */
const TOOLBAR_ROOM_PX = 56;
const TOOLBAR_HALF_W = 110;
/** A selected piece's outline. */
const SELECT_COLOR = 0x5b8cff;

/** A sign that belongs to the square's gate row (a neighbor's gate, the signpost). */
function gateSign(id: SignId): boolean {
  return id.startsWith('gate:') || id === 'signpost';
}

/** How see-through a home's door is while someone's walking through it. */
const DOOR_OPEN_ALPHA = 0.2;
/** How long a train takes to pull out, or to pull in. */
const TRAIN_RUN_MS = 1800;
const SPEED = 132; // px/sec
// Holding Space: faster on foot, legs to match.
const SPRINT = 1.75;
const MOVE_SEND_MS = 110; // position broadcast throttle
const PEER_SNAP_DIST = 240; // snap a peer instead of interpolating past this
const MAX_FRAME_MS = 50; // clamp delta time — avoids tunneling on stalls

// Proximity aura mesh — drawn between everyone in your voice cluster.
// Anyone merely nearby (not in your voice room yet) gets a softer violet aura,
// so closeness is always visible; the connected mesh is brighter and bolder.
const NEAR_COLOR = 0x9f6bff;
const AURA_COLOR = 0xb794ff;
const AURA_SPEAKING = 0xf0e6ff;
const AURA_R = 15; // world px around the body centre
const MESH_Z = -4000; // above ground + pond, below y-sorted avatars/trees
const SIGN_Z = 9000; // door signs float over everything that walks
/** How often a marquee's bulbs swap. */
const MARQUEE_CHASE_MS = 450;

const reducedMotionQuery =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
function prefersReducedMotion(): boolean {
  return reducedMotionQuery?.matches ?? false;
}

// Build mode: the grid, the piece you're about to place, the piece you'd remove.
const GRID_Z = -4300; // over the floor and rugs, under everything solid
const GRID_COLOR = 0xffffff;
const GHOST_OK = 0x7ee08a;
const GHOST_BAD = 0xff6b6b;
const REMOVE_COLOR = 0xffc14d;

/** What build mode shows the panel: where, and which piece is in hand. */
/** The piece selected in build mode, for the floating toolbar. */
export interface TownBuildSelection {
  /** A starter piece's id, or a collected item's (`<pack>/<item>`). */
  builtin: string;
  canRotate: boolean;
}

export interface TownBuildView {
  space: TownSpace;
  /** Starter pieces' ids, then the collected items that go here. */
  items: string[];
  item: string;
  /** The piece in hand fits where it's aimed. */
  canPlace: boolean;
  /** The piece in hand turns. */
  canRotate: boolean;
  /** There's a piece where you're aiming to pick up and move. */
  canPickUp: boolean;
  /** There's something to take away: the piece aimed at, or the one carried. */
  canRemove: boolean;
  /** Carrying a piece you picked up (Escape puts it back). */
  carrying: boolean;
  /** No room for another piece of the kind in hand (furniture, walls and doors, or floors). */
  full: boolean;
  /** The piece in hand is painted by dragging (a floor, or a wall). */
  paint: boolean;
  /**
   * Your space has a wardrobe (one at most): how many items it can show,
   * and the ones chosen for it. Wherever you're aiming.
   */
  display: { slots: number; chosen: readonly TownDisplayed[] } | null;
  /** How the space looks (null: its art isn't loaded here, so there's nothing to choose). */
  style: TownHouseStyle | null;
}

/** Items on display art kept loaded at once (oldest dropped). */
const MAX_DISPLAY_ART = 64;
/** A wardrobe item's art that failed to load is tried again after this. */
const ART_RETRY_MS = 60_000;

export type TownBuildAction =
  | 'placed'
  | 'removed'
  | 'blocked'
  | 'full'
  | 'pickedUp'
  | 'putBack'
  | 'rotated'
  | 'oneWardrobe';

const BUILD_KEY = 'b';
const ROTATE_KEY = 'r';
const PICK_UP_KEY = 'e';
/** Outside build mode, the same key talks to the guide when you're beside him. */
const TALK_KEY = 'e';
/** The town guide's sprite sheet (a fixed character, shipped with the app). */
const GUIDE_SHEET = '/assets/town/protobuddy.png';
/** Close enough to talk to the guide, and how far to walk off before it ends. */
const GUIDE_NEAR = TILE * 1.75;
/** Close enough to an arcade station to use it, and how far to walk off before it lets go. */
/** How a free screen invites you in: beside its door, and on its door's sign. */
export interface FreeScreenText {
  /** "Screen's free!" */
  title: string;
  /** "Choose a VOD to play" */
  hint: string;
  /** The door sign's second line: "Free screen". */
  door: string;
}

/** The loader's mark, across (world px). */
const LOADER_MARK = 48;

/** Longest a streamer's handle runs on a screening room's door sign (the hallway's doors are 4 tiles apart). */
const DOOR_HANDLE_MAX = 16;

/** How far below its frame's top a door's still starts (world px; the frame's row is the wall's top). */
const THUMB_TOP = 6;

/** How far below the ceiling a screening room's screen hangs (world px). */
const SCREEN_TOP = 8;

/** The widest a screen's picture is copied at (px): the theater's big screens are ~900px across. */
const SCREEN_PICTURE_MAX = 1280;

/** How near a yard's screen you are to get its controls (and let go a little further out). */
const SCREEN_NEAR = TILE * 4;
const SCREEN_FAR = TILE * 5;
/** How far a piece standing on a surface (a globe on a counter) is raised onto its top. */
const TABLETOP_LIFT = TILE * 0.55;
const STATION_NEAR = TILE * 0.9;
const STATION_FAR = TILE * 1.4;
const GUIDE_FAR = TILE * 2.25;
/** The guide strolls about near his spot: this far (px), at an easy pace. */
const GUIDE_WANDER = TILE * 3;
const GUIDE_SPEED = 36; // px/s, well under a walking player's
/** He stands a while between strolls (ms, random within the range). */
const GUIDE_PAUSE_MIN_MS = 2_000;
const GUIDE_PAUSE_MAX_MS = 6_000;
/** Sent to the square: he says goodbye, then goes after this long. */
const GUIDE_LEAVE_MS = 2_500;
/** The guide's answers are longer than chat: wider bubbles, up long enough to read. */
const GUIDE_BUBBLE_WRAP = 190;
const GUIDE_BUBBLE_BASE_MS = 4_000;
const GUIDE_BUBBLE_MS_PER_CHAR = 55;

/**
 * Build keys belong to the town: the page itself, or anywhere in the town
 * panel except its cards and lists (the signpost, a knock), which keep their
 * own Escape and Delete. The tray (`data-town-build`) is the town's.
 */
function buildKeysApply(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement) || target === document.body) return true;
  if (!target.closest('[data-town-root]')) return false;
  const card = target.closest('section, dialog, [role="dialog"]');
  return !card || card.hasAttribute('data-town-build');
}

/** The starter pieces that fit a space, in catalog order (a streamer's screen only for streamers). */
/** A piece you can turn (or, collected art, mirror). */
function turnable(def: TownBuiltin | null | undefined): boolean {
  return !!def && (def.rotates || !!def.mirrors);
}

function buildItems(space: TownSpace, streamer: boolean, owned: ReadonlySet<string>): string[] {
  const starters = (Object.keys(TOWN_BUILTINS) as TownBuiltinId[]).filter((id) => {
    const def: TownBuiltin = TOWN_BUILTINS[id];
    return def.spaces.includes(space) && (streamer || !def.streamer);
  });
  // What you've collected that goes here (once its pack has loaded).
  const collected = [...owned].filter((id) => townItem(id)?.spaces.includes(space));
  return [...starters, ...collected];
}

/** A wardrobe's picks as one comparable string (item and look, in order). */
function displayKey(d: readonly TownDisplayed[] | undefined): string {
  return (d ?? []).map((x) => `${x.item} ${x.look ?? ''}`).join('\n');
}

function covers(p: TownPlacement, tx: number, ty: number): boolean {
  const fp = townFootprint(p);
  return !!fp && tx >= p.x && tx < p.x + fp.w && ty >= p.y && ty < p.y + fp.h;
}

/** rpg.actor confirms this sprite doesn't exist (as opposed to being unreachable). */
async function spriteMissing(url: string): Promise<boolean> {
  try {
    // GET, not HEAD: only called after the image failed, so the body is an error.
    const res = await fetch(url);
    return res.status === 404;
  } catch {
    return false;
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      resolve(img);
    };
    img.onerror = () => {
      reject(new Error(`failed to load ${src}`));
    };
    img.src = src;
  });
}

async function loadTexture(src: string): Promise<Texture | null> {
  try {
    const tex = Texture.from(await loadImage(src));
    tex.source.scaleMode = 'nearest';
    return tex;
  } catch {
    return null;
  }
}

interface Peer {
  avatar: Avatar;
  /** Where they're shown now (replayed slightly in the past; see peerMotion). */
  x: number;
  y: number;
  track: PeerTrack;
}

const MOVE_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'a', 'd', 'w', 's']);
const SPRINT_KEY = ' ';

/** How long the guide stands between strolls. */
function guidePause(): number {
  return GUIDE_PAUSE_MIN_MS + Math.random() * (GUIDE_PAUSE_MAX_MS - GUIDE_PAUSE_MIN_MS);
}

/** The direction to face for a move (or a look) of dx, dy. */
function facing(dx: number, dy: number): number {
  if (Math.abs(dx) > Math.abs(dy)) return dx < 0 ? DIR_LEFT : DIR_RIGHT;
  return dy < 0 ? DIR_BACK : DIR_FORWARD;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * World offset on one axis: follow the player, but stop at the map's edges —
 * and centre a map smaller than the screen (a room) instead of scrolling it.
 */
function cameraOffset(screen: number, mapSize: number, player: number): number {
  if (mapSize <= screen) return Math.round((screen - mapSize) / 2);
  return Math.round(clamp(screen / 2 - player, screen - mapSize, 0));
}

/**
 * PixiJS renderer for proto town: grass ground + objects + a keyboard-driven
 * local player and interpolated remote peers, with chat bubbles.
 */
export class WorldEngine {
  private app = new Application();
  private world = new Container();
  /** Speech bubbles, over everything in the world (nothing covers what's said). */
  private bubbleLayer = new Container();
  private player = new Avatar('');
  private peers = new Map<string, Peer>();
  /** Server → local time, shared by every peer (one server clock). */
  private peerClock = new PeerClock();
  private keys = new Set<string>();
  private fallbackTex: Texture | null = null;
  private ownedTextures: Texture[] = [];
  private selfDid = '';
  private mesh = new Graphics();
  private cluster: string[] = [];
  private speaking = new Set<string>();
  private meshClock = 0;
  private meshDrawn = false;
  /** Peers within proximity range of you (join/leave hysteresis, like the server). */
  private nearby = new Set<string>();
  private nearbyUnlinked = 0;

  /** Current scene: its map, and every display object built for it. */
  private map: SceneMap = SCENE_MAPS.home;
  private sceneNodes: Container[] = [];
  /** The OpenPixels sheet everything in the world is drawn from. */
  private art: OpenPixels | null = null;
  /** The arcade's own art (its walls, cabinets, counter); null if it didn't load. */
  private pack: ArcadePack | null = null;
  /** The square's parked cars (one sheet). */
  private cars: TownCars | null = null;
  /** Homes and yards in the Cute SCKR art (null: not loaded — they use OpenPixels). */
  private sckr: SckrArt | null = null;
  /** How the home here looks: its house in the yard, its rooms inside. */
  private houseStyle: TownHouseStyle = TOWN_DEFAULT_STYLE;
  /** The world's zoom now: 1.5× in scenes drawn in the SCKR art (1:1 pixels), else 2×. */
  private zoom = SCALE;
  /** The square's cars driving laps of its roads (only while you're in the square). */
  private traffic: Traffic | null = null;
  /** The square's gate row as drawn (its fence and signpost art, its signs, the neighbors at them). */
  private gateNodes: Container[] = [];
  /** Which gate row they're for, and its drawing's generation (a late avatar for an old row is dropped). */
  private gateKey = '';
  private gateGen = 0;
  /** Old Town's cats, wandering. */
  private cats: TownCats | null = null;
  /** A train pulling out (you aboard) or pulling in: its cars, how far along, and what's next. */
  private trainRun: {
    cars: { node: Container; x: number }[];
    /** World px it travels: out to the right, or in from the left. */
    distance: number;
    leaving: boolean;
    elapsedMs: number;
    done: () => void;
  } | null = null;
  /** Arriving by train: the next scene runs its train in, then lets you off. */
  private trainArriving = false;
  /** The train here left with you aboard (put it back if the ride fails). */
  private rodeOut = false;
  /** Pack art for placeable pieces, by builtin id. */
  private pieceTextures = new Map<string, Texture>();
  private signTexts = new Map<SignId, Text>();
  /** The pool waitlist chalked up on the arcade's easel: its lines, and what shows them. */
  private poolBoardLines: string[] = [];
  private poolBoardNode: Container | null = null;
  /** The square's name boards, one over each building's door. */
  private marquees: Marquee[] = [];
  private marqueeMs = 0;
  /** Text for each sign — supplied by the panel (it owns i18n and names). */
  private signText: (id: SignId) => string = () => '';
  /** The square's gate row: open slots are doorways, the rest stay fence. */
  private gates: TownGate[] = [];
  private openSlots = new Set<number>();
  private hasMoreGates = false;
  private onSignpostTile = false;
  /** On Downtown Station's platform edge (the route map's open). */
  private platformEdgeTile = false;
  /** The square's guide (ProtoBuddy), while you're in the square. */
  private guide: Avatar | null = null;
  private guideFrames: Promise<Texture[][] | null> | null = null;
  private guideNear = false;
  /** The arcade station you're standing beside, if any. */
  private stationNear: TownArcadeStationId | null = null;
  private shopNear: TownShopId | null = null;
  /** You stream on stream.place: the builder offers you a screen for your yard. */
  private streamer = false;
  /** What a yard's screen shows (a stream, playing in this video), and whether you're near it. */
  private screenVideo: HTMLVideoElement | null = null;
  private screenTexture: Texture | null = null;
  /** The video time of the frame last sent to the screen's texture. */
  private screenFrameAt = -1;
  /** While a screening room's stream starts: the loader's caption (null: no loader). */
  private screenLoading: string | null = null;
  /** stream.place's mark, once loaded (the loader spins it). */
  private markTexture: Texture | null = null;
  private markLoading = false;
  /** The loader's spinning mark, while it's up. */
  private loaderMark: Sprite | null = null;
  private loaderMs = 0;
  /** The screen's picture: its size and canvas (null: no frame yet; draw nothing with it). */
  private screenShown: { w: number; h: number; ctx: CanvasRenderingContext2D } | null = null;
  private screenNear = false;
  private screenPresent = false;
  /** This room's frames (the theater's: its screen, the lobby's stills), by id. */
  private frames = new Map<string, Container>();
  /** The theater lobby's stills of what's on in each screening room. */
  private theaterThumbs = new Map<TownScreenKind, { url: string; tex: Texture | null }>();
  /** What's on in each screening room (for the handles beside their doors). */
  private theaterShows = new Map<TownScreenKind, TownTheaterShow>();
  /** The lineup's in: a room with nothing in it is a free screen, and says so. */
  private theaterKnown = false;
  /** How a free screen invites you in (the panel's words), beside its door and on it. */
  private freeText: FreeScreenText | null = null;
  /** On a free screen with nothing picked: what to do (null: say nothing). */
  private screenIdle: { title: string; hint: string } | null = null;
  /** Crops of the stills, freed when the frames are filled again. */
  private frameCrops: Texture[] = [];
  /** Where he is now, where he's strolling to, and how long until he moves on. */
  private guideX = 0;
  private guideY = 0;
  private guideTarget: { x: number; y: number } | null = null;
  private guideWaitMs = 0;
  /** In your own yard (the panel decides: it knows whose yard, and your choice). */
  private guideInYard = false;
  /** Counting down to leaving your yard (0: not leaving). */
  private guideLeaveMs = 0;
  private guideName = '';
  private guideGreeting = '';
  /** Each gate owner's front-facing frame, loaded once per DID. */
  private gateFrames = new Map<string, Promise<Texture | null>>();
  /** The default sprite sheet, shared by every owner without one. */
  private defaultSheet: Promise<Texture | null> | null = null;
  /** Frame sub-textures we made (destroyed before their sheets). */
  private frameTextures: Texture[] = [];
  /** The neighborhood house's lit windows (shown while its owner is home to you). */
  private windowGlow: Container | null = null;
  private windowLit = false;
  /** Bumped per scene build: async work from an older build drops its result. */
  private sceneGen = 0;
  /** Doorways fire only when walked onto — not when you arrive standing on one. */
  private doorArmed = false;
  /** Waiting on a doorway hand-off: movement and further doorways are paused. */
  private atDoor = false;
  private lastSafe = { x: 0, y: 0 };

  /** Items the scene's wardrobes show (read from the owner's PDS), by item URI. */
  private displayItems = new Map<string, WardrobeItem>();
  /** Their art, by pictureKey (image, mask and colours). */
  private displayArt = new Map<string, Texture>();
  private displayLoading = new Map<string, AbortController>();
  /** Art that failed to load, and when (tried again a minute later). */
  private displayFailed = new Map<string, number>();
  private redrawQueued = false;

  /** The current scene's design (homes and yards), and what it blocks. */
  private layout: TownPlacement[] = [];
  private layoutBlocked = new Set<string>();
  private layoutNodes: Container[] = [];
  /** The home's doors, which open (fade) while someone's in or beside them. */
  private doorNodes: Array<{ node: Container; x: number; y: number }> = [];
  /** The home's baked room (floors and walls), and what it was baked from. */
  private homeRoom: Container | null = null;
  private homeRoomKey = '';
  /** The piece clicked on in build mode (the floating toolbar acts on it). */
  private selected: TownPlacement | null = null;
  /** Pressed on the selected piece: dragging it away picks it up, letting go puts it down. */
  private drag: { x: number; y: number; carrying: boolean } | null = null;
  /** Where the selection's toolbar was last told to sit (screen px). */
  private selectAt = '';
  /** Catalog thumbnails, made once each. */
  private thumbs = new Map<string, string>();
  /** Screen px covered by panels at the right and bottom: the view keeps clear of them. */
  private inset = { right: 0, bottom: 0 };
  /** Dragging to paint floors or walls: the button held, and the tiles done this drag. */
  private painting: {
    remove: boolean;
    done: Set<string>;
    changed?: boolean;
    /** The last tile painted, to paint the line from it to the next. */
    last?: { x: number; y: number };
  } | null = null;
  /** The home's room needs baking again (its walls or floors changed): done once, next frame. */
  private homeRoomDirty = false;
  /** The space you may design here (your own home or yard), if any. */
  private buildable: TownSpace | null = null;
  /** Build mode: which piece is in hand (null = not building). */
  private build: {
    space: TownSpace;
    items: string[];
    index: number;
    /** Quarter turns for the piece in hand. */
    rotation: number;
    /** Picked up to move: the layout as it was, to put it back on Escape. */
    carrying: { piece: TownPlacement; before: TownPlacement[] } | null;
  } | null = null;
  /** The on-screen joystick's push (touch), -1..1 each way, y up. */
  private stick = { x: 0, y: 0 };
  /** The tile under the mouse (or last tap) in build mode; null = aim in front of you. */
  private pointerTile: { x: number; y: number } | null = null;
  private buildGrid: Graphics | null = null;
  private buildGhost: Container | null = null;
  /** What the ghost was last drawn for, so it's only redrawn on change. */
  private ghostKey = '';
  /** Build mode on hold (choosing wardrobe items): nothing in hand, no ghost. */
  private buildPaused = false;
  /** Bumped whenever the layout changes (part of the ghost's key). */
  private layoutVersion = 0;
  /** The last view sent to the panel. */
  private lastView: TownBuildView | null = null;

  private px = 0;
  private py = 0;
  private sentX = -1;
  private sentY = -1;
  private sentDir = -1;
  private sentSprint = false;
  private sendAccumMs = 0;

  private inputEnabled = true;
  /** A game (pool) is open: the town's keys and joystick belong to it. Apart from inputEnabled, which text fields toggle. */
  private gamePaused = false;
  private destroyed = false;
  private ready = false;
  private readyPromise: Promise<void>;
  private resolveReady: () => void = () => {};

  /** Called (throttled) when the local player moves (or starts/stops running). */
  onMove?: (x: number, y: number, dir: number, sprint: boolean) => void;
  /** Your own sprite loaded: `borrowed` when you have no rpg.actor sprite yet. */
  onOwnSprite?: (borrowed: boolean) => void;

  /** Called when the local player steps onto a doorway into another scene. */
  onDoorway?: (door: TownDoorway) => void;

  /** Stepped onto (true) or off (false) the station platform's edge: show the route map. */
  onPlatformEdge?: (on: boolean) => void;
  /** Stepped onto (true) or off (false) the square's signpost. */
  onSignpost?: (on: boolean) => void;

  /** Walked up to (true) or away from (false) the square's guide. */
  onGuideNear?: (near: boolean) => void;

  /** Asked to talk to the guide: E beside him, or clicked / tapped him. */
  onGuideTalk?: () => void;
  /** The yard here has (true) or no longer has (false) a screen. */
  onScreenPresent?: (present: boolean) => void;
  /** Walked up to (true) or away from (false) the yard's screen. */
  onScreenNear?: (near: boolean) => void;
  /** Walked up to (an id) or away from (null) one of the arcade's stations. */
  onStationNear?: (station: TownArcadeStationId | null) => void;
  /** Asked to use the station you're beside: E, or the panel's button. */
  onStationUse?: (station: TownArcadeStationId) => void;
  /** Walked up to (an id) or away from (null) a district shop's door. */
  onShopNear?: (shop: TownShopId | null) => void;
  /** Asked to browse the shop you're at: E, or the panel's button. */
  onShopUse?: (shop: TownShopId) => void;

  /** Build mode started, changed (piece, what's in front of you) or ended (null). */
  onBuildChange?: (view: TownBuildView | null) => void;

  /** Something happened in build mode worth saying out loud. */
  onBuildAction?: (action: TownBuildAction) => void;

  /** You put down a new wardrobe (`piece`, as placed): offer to fill it. */
  onWardrobePlaced?: (piece: TownPlacement) => void;

  /** You changed your design: save it. */
  onLayoutEdit?: (space: TownSpace, placements: TownPlacement[]) => void;

  /** Count of nearby avatars you are NOT in a voice room with changed. */
  onNearbyUnlinkedChange?: (count: number) => void;

  /**
   * Pointer over / tapped a door sign (screen px relative to the canvas),
   * or null when the pointer leaves it.
   */
  onSignHover?: (sign: SignId | null, x: number, y: number) => void;

  constructor() {
    this.readyPromise = new Promise<void>((resolve) => {
      this.resolveReady = resolve;
    });
  }

  async init(container: HTMLElement, did: string, kind: TownSceneKind): Promise<void> {
    this.selfDid = did;
    this.map = SCENE_MAPS[kind];
    const spawn = townArrival(kind, null);
    this.px = spawn.x;
    this.py = spawn.y;
    this.player.dir = spawn.dir;
    await this.app.init({
      resizeTo: container,
      background: this.map.background,
      antialias: false,
      roundPixels: true,
    });
    if (this.destroyed) {
      this.app.destroy();
      return;
    }
    this.ready = true;
    // 120 Hz displays would otherwise render twice as often for no visible gain,
    // competing with video encode/decode for CPU.
    this.app.ticker.maxFPS = 60;
    this.app.canvas.style.display = 'block';
    container.appendChild(this.app.canvas);

    this.world.scale.set(SCALE);
    this.world.sortableChildren = true;
    this.app.stage.addChild(this.world);
    this.bubbleLayer.zIndex = SIGN_Z + 1;
    this.world.addChild(this.bubbleLayer);
    this.player.setBubbleLayer(this.bubbleLayer);
    // Build mode aims and acts with the pointer too (mouse and touch).
    this.app.stage.eventMode = 'static';
    this.app.stage.hitArea = this.app.screen;
    this.app.stage.on('pointermove', this.onStagePointerMove);
    this.app.stage.on('pointerdown', this.onStagePointerDown);
    this.app.stage.on('pointerup', this.onStagePointerUp);
    this.app.stage.on('pointerupoutside', this.onStagePointerUp);
    this.app.stage.on('pointercancel', this.onStagePointerCancel);
    // Touches drive the avatar, not the page.
    this.app.canvas.style.touchAction = 'none';
    this.app.canvas.addEventListener('pointerleave', this.onCanvasPointerLeave);
    this.app.canvas.addEventListener('contextmenu', this.onCanvasContextMenu);

    const fallback = this.makePortalTexture();
    this.fallbackTex = fallback;

    this.mesh.zIndex = MESH_Z;
    this.world.addChild(this.mesh);

    if (!(await this.loadAssets())) return;
    this.player.setFallbackTexture(fallback);
    this.world.addChild(this.player.container);
    void this.dressAvatar(this.player, did);
    this.buildScene();

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    this.app.ticker.add(this.tick);
    this.resolveReady();
  }

  whenReady(): Promise<void> {
    return this.readyPromise;
  }

  getPosition(): { x: number; y: number; dir: number } {
    return { x: this.px, y: this.py, dir: this.player.dir };
  }

  /** How to label signs; call `refreshSigns` when the answers change. */
  setSignText(fn: (id: SignId) => string): void {
    this.signText = fn;
    this.refreshSigns();
  }

  /**
   * Whether the guide keeps you company in this yard: on in your own
   * neighborhood unless you've sent him to the square. Turned off while he's
   * here, he says goodbye (via `guideSay`) and leaves shortly after.
   */
  setGuideInYard(on: boolean): void {
    if (on === this.guideInYard) return;
    this.guideInYard = on;
    if (this.map.kind !== 'neighborhood' || !this.ready || this.destroyed) return;
    if (on) {
      this.guideLeaveMs = 0;
      if (!this.guide) void this.addGuide();
    } else if (this.guide) this.guideLeaveMs = GUIDE_LEAVE_MS;
  }

  /** The guide's name label and the greeting he says when you walk up. */
  setGuide(name: string, greeting: string): void {
    this.guideName = name;
    this.guideGreeting = greeting;
    this.guide?.setName(name);
  }

  /** The guide says `text` in a speech bubble (up longer the more he says). */
  guideSay(text: string): void {
    const ms = GUIDE_BUBBLE_BASE_MS + text.length * GUIDE_BUBBLE_MS_PER_CHAR;
    this.guide?.showBubble(text, ms, GUIDE_BUBBLE_WRAP);
  }

  /** What the arcade's chalkboard says: a heading, then the pool waitlist (or who's playing). */
  setPoolBoard(lines: string[]): void {
    if (lines.join('\n') === this.poolBoardLines.join('\n') && this.poolBoardNode) return;
    this.poolBoardLines = lines;
    this.drawPoolBoard();
  }

  /** Chalk the lines onto the easel by the pool table (arcade only). */
  private drawPoolBoard(): void {
    if (this.poolBoardNode) {
      this.sceneNodes = this.sceneNodes.filter((n) => n !== this.poolBoardNode);
      this.poolBoardNode.destroy({ children: true });
      this.poolBoardNode = null;
    }
    if (this.map.kind !== 'arcade' || this.poolBoardLines.length === 0) return;
    const easel = POOL_CHALKBOARD;
    // The easel art (64×56) stands on its tiles, centred: find its board.
    const left = Math.round((easel.x + easel.w / 2) * TILE - 32) + CHALKBOARD_TEXT.x;
    const top = (easel.y + easel.h) * TILE - 56 - 2 + CHALKBOARD_TEXT.y;
    const node = new Container();
    this.poolBoardLines.slice(0, 4).forEach((line, i) => {
      const text = new Text({
        text: line,
        style: {
          fontFamily: 'monospace',
          fontSize: i === 0 ? 7 : 6,
          fontWeight: i === 0 ? 'bold' : 'normal',
          fill: 0xf2f0e6,
          wordWrap: false,
        },
      });
      text.position.set(left, top + i * 8);
      // Long names stop at the board's edge.
      if (text.width > CHALKBOARD_TEXT.w) text.scale.x = CHALKBOARD_TEXT.w / text.width;
      node.addChild(text);
    });
    node.eventMode = 'none';
    // Over the easel, under anyone standing in front of it.
    node.zIndex = (easel.y + easel.h) * TILE - 1 + 0.6;
    this.poolBoardNode = node;
    this.addSceneNode(node);
  }

  /** Re-read every sign's text (language changed, a name resolved, …). */
  refreshSigns(): void {
    for (const [id, text] of this.signTexts) text.text = this.signLabel(id);
    for (const m of this.marquees) m.setName(this.signText(`marquee:${m.id}`));
  }

  /** Light (or darken) the windows of the house you're outside. */
  setWindowLit(lit: boolean): void {
    this.windowLit = lit;
    if (this.windowGlow) this.windowGlow.visible = lit;
  }

  /** The square's gate row (and whether the signpost lists more). */
  setGates(gates: TownGate[], hasMore: boolean): void {
    const key = `${gates.map((g) => `${String(g.slot)}:${g.owner}`).join(',')}|${String(hasMore)}`;
    // Nothing's changed (on arrival the row can come more than once): leave it be.
    if (key === this.gateKey) return;
    this.gateKey = key;
    this.gates = gates;
    this.openSlots = new Set(gates.map((g) => g.slot));
    this.hasMoreGates = hasMore;
    if (!this.ready || this.destroyed || this.map.kind !== 'square') return;
    if (this.sckrScene()) {
      // Only the gate row: its fence and signpost, its signs and the
      // neighbors standing at them. The rest (the cars) carries on.
      this.drawGateRow();
      this.drawGateSigns();
    } else {
      // The old art draws the gates into the square: redraw it around the
      // player (they may be mid-doorway, or reading the signpost list, which
      // a scene entry would reset).
      this.buildScene(false);
    }
    if (!hasMore && this.onSignpostTile) {
      this.onSignpostTile = false;
      this.onSignpost?.(false);
    }
  }

  /** Is this scene a home or yard drawn in the SCKR art? */
  private sckrScene(): boolean {
    const kind = this.map.kind;
    if (this.sckr === null) return false;
    // A room keeps its old art until its sheet is in (and if it has no plan).
    if (kind === 'arcade' || townSceneInterior(kind)) {
      return this.sckr.hasSheet(1) && interiorPlan(kind) !== null;
    }
    return true;
  }

  /** Zoom the world (and keep everyone's sprites pixel for pixel). */
  private setZoom(zoom: number): void {
    this.zoom = zoom;
    this.world.scale.set(zoom);
    this.player.setZoom(zoom);
    for (const p of this.peers.values()) p.avatar.setZoom(zoom);
    this.guide?.setZoom(zoom);
  }

  /**
   * The zoom for a scene in the SCKR art: its 1:1 zoom, except that a home
   * zooms out (as far as one world px per screen px) to fit on the screen,
   * so you see your whole home at once.
   */
  private sckrZoom(): number {
    if (this.map.kind !== 'home') return SCKR_ZOOM;
    const fit = Math.min(
      Math.max(1, this.app.screen.width - this.inset.right) / (this.map.w * TILE),
      Math.max(1, this.app.screen.height - this.inset.bottom) / (this.map.h * TILE),
    );
    // As big as fits (filling the space beside the panels), up to the art's
    // own zoom; the furniture re-snaps to the screen's pixels when it changes.
    return clamp(fit, HOME_MIN_ZOOM, SCKR_ZOOM);
  }

  /** A world position on the screen's pixel grid at this zoom (no half-pixel shimmer). */
  private snap(v: number): number {
    return Math.round(v * this.zoom) / this.zoom;
  }

  /**
   * How the home here looks (its owner's choice; the yard's and the home's
   * are kept apart). Redraws only if it changed.
   */
  setHouseStyle(style: TownHouseStyle): void {
    if (style === this.houseStyle) return;
    this.houseStyle = style;
    if (this.ready && !this.destroyed && this.sckrScene() && sceneSpace(this.map.kind)) {
      this.buildScene(false);
    }
  }

  /** How the space here looks now. */
  getHouseStyle(): TownHouseStyle {
    return this.houseStyle;
  }

  /** Designing: change the house (or the rooms) to another style, and save it. */
  chooseHouseStyle(style: TownHouseStyle): void {
    const build = this.build;
    if (!build || style === this.houseStyle) return;
    this.setHouseStyle(style);
    this.onLayoutEdit?.(build.space, this.layout);
    this.updateGhost();
  }

  /**
   * Swap to another scene: tear down the old one (and its peers — they belong
   * to that scene), build the new one and stand the player at `spawn`.
   */
  enterScene(
    kind: TownSceneKind,
    spawn: TownSpawn,
    layout: TownPlacement[] = [],
    style: TownHouseStyle = TOWN_DEFAULT_STYLE,
  ): void {
    if (!this.ready || this.destroyed) return;
    this.houseStyle = style;
    this.endBuild();
    this.setPeers([]);
    this.nearby.clear();
    this.cluster = [];
    this.map = SCENE_MAPS[kind];
    // Whose yard this is comes from the panel after the swap: no guide until then.
    this.guideInYard = false;
    this.setLayoutData(layout);
    this.app.renderer.background.color = this.map.background;
    this.px = spawn.x;
    this.py = spawn.y;
    this.player.dir = spawn.dir;
    this.sentX = this.px;
    this.sentY = this.py;
    this.sentDir = this.player.dir;
    this.buildScene();
  }

  /**
   * The scene's design changed (its owner saved). Ignored while you're
   * designing it yourself: your edits are newer than any echo of a save.
   */
  setLayout(placements: TownPlacement[], style?: TownHouseStyle): void {
    if (this.build) return;
    this.setLayoutData(placements);
    if (!this.ready || this.destroyed) return;
    if (style && style !== this.houseStyle) this.setHouseStyle(style);
    this.drawLayout();
    this.unstick();
  }

  private setLayoutData(placements: TownPlacement[]): void {
    const space = sceneSpace(this.map.kind);
    this.layout = space ? placements : [];
    this.layoutBlocked = layoutBlocks(this.layout);
    this.layoutVersion++;
    if (this.selected && !this.layout.includes(this.selected)) this.select(null);
    // Collected items show once their packs have loaded (only those this
    // space uses): then they're drawn, and block where they stand.
    const waiting = this.layout.filter(
      (p) => isTownItemId(p.builtin) && !townCatalog.ready(p.builtin),
    );
    if (waiting.length === 0) return;
    const layout = this.layout;
    void townCatalog.ensure(waiting.map((p) => p.builtin)).then(() => {
      if (this.destroyed || this.layout !== layout) return;
      this.layoutBlocked = layoutBlocks(this.layout);
      this.layoutVersion++;
      if (this.ready) this.drawLayout();
    });
  }

  /** B pressed where you may design: the panel loads your design and begins. */
  onBuildRequest?: () => void;

  /** Where you may design right now (null: nowhere — not your space). */
  setBuildable(space: TownSpace | null): void {
    this.buildable = space;
    if (this.build && this.build.space !== space) this.endBuild();
  }

  isBuilding(): boolean {
    return this.build !== null;
  }

  /**
   * Start designing with `placements` (the owner's own record, read fresh, so
   * a stale or default view is never what gets saved over their design).
   */
  beginBuild(placements: TownPlacement[], style: TownHouseStyle = this.houseStyle): void {
    if (this.build) return;
    this.setLayoutData(placements);
    this.setHouseStyle(style);
    if (this.ready && !this.destroyed) this.drawLayout();
    this.startBuild();
  }

  private startBuild(): void {
    const space = this.buildable;
    if (!space || space !== sceneSpace(this.map.kind) || !this.ready) return;
    this.build = {
      space,
      items: buildItems(space, this.streamer, this.owned),
      index: 0,
      rotation: 0,
      carrying: null,
    };
    // What you've collected (its packs load now, the first time you design).
    this.offerCollection();
    this.pointerTile = null;
    const grid = new Graphics();
    const area = TOWN_BUILD_AREA[space];
    for (let x = area.x; x <= area.x + area.w; x++) {
      grid.moveTo(x * TILE, area.y * TILE).lineTo(x * TILE, (area.y + area.h) * TILE);
    }
    for (let y = area.y; y <= area.y + area.h; y++) {
      grid.moveTo(area.x * TILE, y * TILE).lineTo((area.x + area.w) * TILE, y * TILE);
    }
    grid.stroke({ width: 1, color: GRID_COLOR, alpha: 0.18 });
    grid.zIndex = GRID_Z;
    grid.eventMode = 'none';
    this.buildGrid = grid;
    this.world.addChild(grid);
    this.ghostKey = '';
    this.updateGhost();
  }

  /** Leave build mode (no-op when not building). A carried piece goes back. */
  endBuild(): void {
    this.buildPaused = false;
    if (!this.build) return;
    this.putBack();
    this.select(null);
    this.drag = null;
    this.painting = null;
    this.build = null;
    this.pointerTile = null;
    this.buildGrid?.destroy({ context: true });
    this.buildGrid = null;
    this.buildGhost?.destroy({ children: true, context: true });
    this.buildGhost = null;
    this.ghostKey = '';
    this.lastView = null;
    this.onBuildChange?.(null);
  }

  /** Take a different piece in hand (a carried one goes back first). */
  selectBuildItem(id: string): void {
    if (!this.build) return;
    const i = this.build.items.indexOf(id);
    if (i < 0) return;
    this.select(null);
    this.putBack();
    if (i !== this.build.index) this.build.rotation = 0;
    this.build.index = i;
    this.updateGhost();
  }

  private cycleBuildItem(step: number): void {
    if (!this.build) return;
    this.putBack();
    const n = this.build.items.length;
    this.build.index = (this.build.index + step + n) % n;
    this.build.rotation = 0;
    this.updateGhost();
  }

  /** Turn the piece in hand a quarter turn clockwise. */
  rotateBuildItem(): void {
    if (this.selected && !this.build?.carrying) {
      this.rotateSelected();
      return;
    }
    const build = this.build;
    const def = townBuiltin(build?.items[build.index]);
    if (!build || !turnable(def)) return;
    // Mirroring pieces flip between their two ways; the rest turn a quarter.
    build.rotation = def?.mirrors ? (build.rotation === 2 ? 0 : 2) : (build.rotation + 1) % 4;
    this.updateGhost();
    this.onBuildAction?.('rotated');
  }

  /** The tile you're facing, one step ahead. */
  private frontTile(): { x: number; y: number } {
    const tx = Math.floor(this.px / TILE);
    const ty = Math.floor(this.py / TILE);
    const d = this.player.dir;
    if (d === DIR_LEFT) return { x: tx - 1, y: ty };
    if (d === DIR_RIGHT) return { x: tx + 1, y: ty };
    if (d === DIR_BACK) return { x: tx, y: ty - 1 };
    return { x: tx, y: ty + 1 };
  }

  /** Where you're aiming: the tile under the pointer, else the one you face. */
  private aimTile(): { x: number; y: number } {
    return this.pointerTile ?? this.frontTile();
  }

  /**
   * Where the piece in hand would go. Aimed with the pointer, it's centred
   * on that tile; aimed on foot, its footprint starts just in front of you.
   */
  private candidate(): TownPlacement | null {
    const build = this.build;
    if (!build) return null;
    const id = build.items[build.index];
    const def = townBuiltin(id);
    if (!id || !def) return null;
    const rotation = def.mirrors
      ? build.rotation === 2
        ? 2
        : 0
      : def.rotates
        ? build.rotation
        : 0;
    // A wardrobe you're moving keeps what's on it.
    const display = build.carrying?.piece.display;
    const piece = {
      builtin: id,
      ...(rotation ? { rotation } : {}),
      ...(display?.length ? { display } : {}),
    };
    const fp = townFootprint(piece);
    if (!fp) return null;
    const midW = Math.floor((fp.w - 1) / 2);
    const midH = Math.floor((fp.h - 1) / 2);
    if (this.pointerTile) {
      return { ...piece, x: this.pointerTile.x - midW, y: this.pointerTile.y - midH };
    }
    const tx = Math.floor(this.px / TILE);
    const ty = Math.floor(this.py / TILE);
    const d = this.player.dir;
    if (d === DIR_LEFT) return { ...piece, x: tx - fp.w, y: ty - midH };
    if (d === DIR_RIGHT) return { ...piece, x: tx + 1, y: ty - midH };
    if (d === DIR_BACK) return { ...piece, x: tx - midW, y: ty - fp.h };
    return { ...piece, x: tx - midW, y: ty + 1 };
  }

  /**
   * The layout with `c` put down: a floor paints over the floor on its tile,
   * a door replaces the wall it goes in. (Null: it's already there.)
   */
  private withPiece(c: TownPlacement): TownPlacement[] | null {
    const kind = townBuiltin(c.builtin)?.kind;
    const here = (p: TownPlacement) => p.x === c.x && p.y === c.y;
    if (kind === 'floor' || c.builtin === 'wall' || c.builtin === 'door') {
      if (this.layout.some((p) => here(p) && p.builtin === c.builtin)) return null;
    }
    const replaced = (p: TownPlacement) =>
      here(p) &&
      ((kind === 'floor' && townBuiltin(p.builtin)?.kind === 'floor') ||
        (c.builtin === 'door' && p.builtin === 'wall'));
    return [...this.layout.filter((p) => !replaced(p)), c];
  }

  /** Is there room for one more of this kind of piece (each kind has its own cap)? */
  private roomFor(id: string | undefined): boolean {
    const kind = townBuiltin(id)?.kind;
    const max =
      kind === 'floor'
        ? TOWN_MAX_FLOORS
        : kind === 'structure'
          ? TOWN_MAX_STRUCTURE
          : TOWN_MAX_PLACEMENTS;
    return this.layout.filter((p) => townBuiltin(p.builtin)?.kind === kind).length < max;
  }

  /** The same rules the server applies to everyone's layouts. */
  private fits(c: TownPlacement): boolean {
    if (!this.build) return false;
    const next = this.withPiece(c);
    if (!next) return false;
    if (next.length > this.layout.length && !this.roomFor(c.builtin)) return false;
    return (
      validateTownLayout(this.build.space, next, this.selfDid, this.owned).length === next.length
    );
  }

  /** Is the piece in hand a floor (then you aim at floors, and nothing else)? */
  private holdingFloor(): boolean {
    const build = this.build;
    return !!build && townBuiltin(build.items[build.index])?.kind === 'floor';
  }

  /**
   * The topmost piece covering the tile you're aiming at: with a floor in
   * hand, the floor there; otherwise anything but a floor.
   */
  private pieceAimed(): number {
    const f = this.aimTile();
    const floors = this.holdingFloor();
    for (let i = this.layout.length - 1; i >= 0; i--) {
      const p = this.layout[i];
      if (!p || (townBuiltin(p.builtin)?.kind === 'floor') !== floors) continue;
      if (covers(p, f.x, f.y)) return i;
    }
    return -1;
  }

  /** Floors and walls are painted, a tile at a time, by dragging. */
  private holdingPaint(): boolean {
    const build = this.build;
    const id = build?.items[build.index];
    return !!id && (townBuiltin(id)?.kind === 'floor' || id === 'wall');
  }

  /** Put the piece in hand (new, or the one you're moving) down where you aim. */
  placeAtCursor(): void {
    const build = this.build;
    if (!build) return;
    const c = this.candidate();
    if (!c) return;
    const next = this.withPiece(c);
    if (!next) return; // already there
    if (next.length > this.layout.length && !this.roomFor(c.builtin)) {
      this.onBuildAction?.('full');
      return;
    }
    if (!this.fits(c)) {
      const def = townBuiltin(c.builtin);
      const taken =
        !!def &&
        'max' in def &&
        this.layout.filter((p) => p.builtin === c.builtin).length >= (def.max ?? Infinity);
      this.onBuildAction?.(taken ? 'oneWardrobe' : 'blocked');
      return;
    }
    const moved = !!build.carrying;
    build.carrying = null;
    this.commitLayout(next);
    this.onBuildAction?.('placed');
    // A new wardrobe: choosing what goes on it is the obvious next step.
    if (!moved && townDisplaySlots(c.builtin) > 0) this.onWardrobePlaced?.(c);
  }

  /** Pick up the piece you're aiming at (or the selected one), to move it (it rides in your hand). */
  pickUpAtCursor(): void {
    if (this.selected) {
      this.moveSelected();
      return;
    }
    this.pickUp(this.pieceAimed());
  }

  /** Pick up the piece at `i` in the layout. */
  private pickUp(i: number): void {
    const build = this.build;
    if (!build || build.carrying) return;
    const piece = i >= 0 ? this.layout[i] : undefined;
    const index = piece?.builtin ? build.items.indexOf(piece.builtin) : -1;
    if (!piece || index < 0) return;
    build.carrying = { piece, before: this.layout };
    build.index = index;
    build.rotation = piece.rotation ?? 0;
    // Shown lifted, not saved: Escape puts it back as it was.
    this.setLayoutData(this.layout.filter((_, j) => j !== i));
    this.drawLayout();
    this.updateGhost();
    this.onBuildAction?.('pickedUp');
  }

  /** Take away the piece you're carrying, or else the one you're aiming at. */
  removeAtCursor(): void {
    const build = this.build;
    if (!build) return;
    if (build.carrying) {
      build.carrying = null;
      this.commitLayout(this.layout);
      this.onBuildAction?.('removed');
      return;
    }
    if (this.selected) {
      this.removeSelected();
      return;
    }
    const i = this.pieceAimed();
    if (i < 0) return;
    this.commitLayout(this.layout.filter((_, j) => j !== i));
    this.onBuildAction?.('removed');
  }

  /** A carried piece goes back where it was (nothing to save). */
  private putBack(): boolean {
    const carrying = this.build?.carrying;
    if (!this.build || !carrying) return false;
    this.build.carrying = null;
    this.setLayoutData(carrying.before);
    this.drawLayout();
    this.updateGhost();
    this.onBuildAction?.('putBack');
    return true;
  }

  /** Aim with the pointer (mouse or touch), in world tiles. */
  private aimAt(e: FederatedPointerEvent): void {
    const local = this.world.toLocal(e.global);
    const x = Math.floor(local.x / TILE);
    const y = Math.floor(local.y / TILE);
    if (this.pointerTile?.x === x && this.pointerTile.y === y) return;
    this.pointerTile = { x, y };
    this.updateGhost();
  }

  private onStagePointerMove = (e: FederatedPointerEvent): void => {
    if (!this.build || this.buildPaused) return;
    if (this.painting) {
      this.aimAt(e);
      this.paintHere();
      return;
    }
    const drag = this.drag;
    if (drag) {
      this.aimAt(e);
      const f = this.pointerTile;
      // Dragged off where it was: it's in hand now, following the pointer.
      if (!drag.carrying && f && (f.x !== drag.x || f.y !== drag.y) && this.selected) {
        drag.carrying = true;
        this.moveSelected();
      }
      return;
    }
    if (e.pointerType === 'mouse') this.aimAt(e);
  };

  /** Painting: put down (or take away) the piece in hand on the tile aimed at, once a drag. */
  private paintHere(): void {
    const paint = this.painting;
    const f = this.pointerTile;
    if (!paint || !f) return;
    // A quick stroke skips tiles between pointer moves: paint the line between.
    const from = paint.last ?? f;
    paint.last = f;
    const steps = Math.max(Math.abs(f.x - from.x), Math.abs(f.y - from.y));
    for (let i = 1; i < steps; i++) {
      this.pointerTile = {
        x: Math.round(from.x + ((f.x - from.x) * i) / steps),
        y: Math.round(from.y + ((f.y - from.y) * i) / steps),
      };
      this.paintTile();
    }
    this.pointerTile = f;
    this.paintTile();
  }

  /** Paint (or clear) the one tile aimed at, once a drag. */
  private paintTile(): void {
    const paint = this.painting;
    const f = this.pointerTile;
    if (!paint || !f) return;
    const k = `${String(f.x)},${String(f.y)}`;
    if (paint.done.has(k)) return;
    paint.done.add(k);
    if (paint.remove) {
      const i = this.pieceAimed();
      const p = i >= 0 ? this.layout[i] : undefined;
      // A wall brush takes away walls (and only walls); a floor brush, floors.
      if (p && (this.holdingFloor() || p.builtin === 'wall')) {
        this.paintLayout(this.layout.filter((_, j) => j !== i));
      }
      return;
    }
    const c = this.candidate();
    const next = c ? this.withPiece(c) : null;
    if (c && next && this.fits(c)) this.paintLayout(next);
  }

  /**
   * One tile of a paint drag: shown at once (the room re-bakes at most once
   * a frame), but saved and announced once, when the drag ends.
   */
  private paintLayout(next: TownPlacement[]): void {
    if (!this.build || !this.painting) return;
    this.painting.changed = true;
    this.setLayoutData(validateTownLayout(this.build.space, next, this.selfDid, this.owned));
    this.drawLayout();
    this.ghostKey = '';
    this.updateGhost();
  }

  /** A paint drag is over: save what it changed, and say so once. */
  private endPaint(): void {
    const paint = this.painting;
    this.painting = null;
    const build = this.build;
    if (!paint?.changed || !build) return;
    this.onLayoutEdit?.(build.space, this.layout);
    this.onBuildAction?.(paint.remove ? 'removed' : 'placed');
  }

  /** The pointer's gone (cancelled, or the window lost focus): stop painting or dragging. */
  private cancelPointer(): void {
    this.endPaint();
    if (this.drag?.carrying && this.build?.carrying) {
      const piece = this.build.carrying.piece;
      this.putBack();
      this.select(piece);
    }
    this.drag = null;
  }

  private onStagePointerUp = (): void => {
    this.endPaint();
    const drag = this.drag;
    this.drag = null;
    const build = this.build;
    if (!drag?.carrying || !build?.carrying) return;
    // Let go: put it down here if it fits (and the pointer's over the world:
    // let go over a panel, it goes back), else back where it was. Either way
    // it stays selected.
    const piece = build.carrying.piece;
    const before = this.layout.length;
    if (this.pointerTile) this.placeAtCursor();
    // (Placing it may have let go of it: read it again.)
    if (this.build?.carrying) {
      this.putBack();
      this.select(piece);
    } else if (this.layout.length > before) {
      this.select(this.layout[this.layout.length - 1] ?? null);
    }
  };

  private onStagePointerCancel = (): void => {
    this.cancelPointer();
  };

  /**
   * The on-screen joystick (touch): -1..1 each way, y up. Walks like the
   * arrow keys, slower when it's only partly pushed.
   */
  setStick(x: number, y: number): void {
    if (this.gamePaused) return;
    this.stick = { x, y };
  }

  /**
   * Click or tap in build mode: pick up the piece there, or put down the one
   * in hand. Right-click takes the piece there away.
   */
  private onStagePointerDown = (e: FederatedPointerEvent): void => {
    if (!this.build || this.buildPaused) return;
    this.aimAt(e);
    // A floor or a wall: paint (or, with the right button, clear) as you drag.
    if (this.holdingPaint() && !this.build.carrying && (e.button === 0 || e.button === 2)) {
      this.painting = { remove: e.button === 2, done: new Set() };
      this.paintHere();
      return;
    }
    if (e.button === 2) {
      this.removeAtCursor();
      return;
    }
    if (e.button !== 0) return;
    if (this.build.carrying) {
      this.placeAtCursor();
      return;
    }
    // A piece: select it (drag it to move it). Empty floor: let go of the
    // selection, or else put down the piece in hand.
    const i = this.pieceAimed();
    const piece = i >= 0 ? this.layout[i] : undefined;
    if (piece) {
      this.select(piece);
      const f = this.pointerTile;
      if (f) this.drag = { x: f.x, y: f.y, carrying: false };
      return;
    }
    if (this.selected) this.select(null);
    else this.placeAtCursor();
  };

  /** The pointer left the world: aim in front of you again. */
  private onCanvasPointerLeave = (): void => {
    if (!this.pointerTile) return;
    this.pointerTile = null;
    this.updateGhost();
  };

  /** No browser menu over the world while building: right-click removes. */
  private onCanvasContextMenu = (e: MouseEvent): void => {
    if (this.build) e.preventDefault();
  };

  private commitLayout(next: TownPlacement[]): void {
    if (!this.build) return;
    const space = this.build.space;
    // Only what the rules keep: take a wall out from beside a door and the
    // door goes too (left in, nothing else would ever fit again).
    next = validateTownLayout(space, next, this.selfDid, this.owned);
    this.setLayoutData(next);
    this.drawLayout();
    this.ghostKey = '';
    this.updateGhost();
    this.onLayoutEdit?.(space, next);
  }

  /** Redraw the ghost (and tell the panel) when what you're aiming at changes. */
  private updateGhost(): void {
    const build = this.build;
    if (!build) return;
    const c = this.candidate();
    const aim = this.aimTile();
    // Cheap key first: the placement rules only run when something moved.
    const key = `${String(this.selected?.x)},${String(this.selected?.y)},${String(this.selected?.rotation)}|${String(build.index)}|${String(build.rotation)}|${String(c?.x)}|${String(c?.y)}|${String(aim.x)},${String(aim.y)}|${String(this.layoutVersion)}|${String(!!build.carrying)}`;
    if (key === this.ghostKey) return;
    this.ghostKey = key;
    const aimed = this.pieceAimed();
    const ok = c ? this.fits(c) : false;

    this.buildGhost?.destroy({ children: true, context: true });
    const ghost = new Container();
    ghost.zIndex = SIGN_Z - 1;
    ghost.eventMode = 'none';
    const marks = new Graphics();
    const target = aimed >= 0 && !build.carrying ? this.layout[aimed] : undefined;
    const wardrobe = this.wardrobe();
    const targetFp = target ? townFootprint(target) : null;
    if (target && targetFp) {
      marks
        .rect(
          target.x * TILE + 1,
          target.y * TILE + 1,
          targetFp.w * TILE - 2,
          targetFp.h * TILE - 2,
        )
        .stroke({ width: 2, color: REMOVE_COLOR, alpha: 0.9 });
    }
    const sel = this.selected;
    const selFp = sel ? townFootprint(sel) : null;
    if (sel && selFp) {
      marks
        .rect(sel.x * TILE, sel.y * TILE, selFp.w * TILE, selFp.h * TILE)
        .fill({ color: SELECT_COLOR, alpha: 0.12 })
        .stroke({ width: 2, color: SELECT_COLOR, alpha: 0.95 });
    }
    const fp = c ? townFootprint(c) : null;
    // Aiming at a piece (and not carrying one): the outline says "this one";
    // a ghost on top of it would just be noise. A piece selected: no ghost
    // (a click on the floor lets the selection go, it doesn't place).
    if (c && fp && !target && !sel) {
      const color = ok ? GHOST_OK : GHOST_BAD;
      marks
        .rect(c.x * TILE, c.y * TILE, fp.w * TILE, fp.h * TILE)
        .fill({ color, alpha: 0.18 })
        .stroke({ width: 1, color, alpha: 0.85 });
      const piece = this.placementNode(c);
      if (piece) {
        piece.zIndex = 0;
        piece.alpha = ok ? 0.75 : 0.35;
        ghost.addChild(piece);
      }
    }
    ghost.addChild(marks);
    ghost.visible = !this.buildPaused;
    this.buildGhost = ghost;
    this.world.addChild(ghost);

    const item = build.items[build.index];
    if (!item) return;
    const view: TownBuildView = {
      space: build.space,
      items: build.items,
      item,
      canPlace: ok,
      canRotate: turnable(townBuiltin(item)),
      canPickUp: !build.carrying && aimed >= 0,
      canRemove: !!build.carrying || aimed >= 0,
      carrying: !!build.carrying,
      full: !this.roomFor(item),
      paint: this.holdingPaint(),
      display: wardrobe
        ? { slots: townDisplaySlots(wardrobe.builtin), chosen: wardrobe.display ?? [] }
        : null,
      style: this.sckr ? this.houseStyle : null,
    };
    // Tell the panel only when the tray would change, not on every step.
    const last = this.lastView;
    if (
      last?.space === view.space &&
      // The pieces on offer too: your collection's arrive once their packs load.
      last.items === view.items &&
      last.item === view.item &&
      last.canPlace === view.canPlace &&
      last.canRotate === view.canRotate &&
      last.canPickUp === view.canPickUp &&
      last.canRemove === view.canRemove &&
      last.carrying === view.carrying &&
      last.full === view.full &&
      last.paint === view.paint &&
      last.display?.slots === view.display?.slots &&
      last.style === view.style &&
      displayKey(last.display?.chosen) === displayKey(view.display?.chosen)
    ) {
      return;
    }
    this.lastView = view;
    this.onBuildChange?.(view);
  }

  /** One placed piece as a display object (sheet art, or a pack sprite of its own). */
  private placementNode(p: TownPlacement): Container | null {
    // Floors and walls are baked into the room (refreshHomeRoom).
    if (p.builtin === 'wall' || townBuiltin(p.builtin)?.kind === 'floor') return null;
    if (isTownItemId(p.builtin)) return this.itemNode(p);
    const art = this.sckrScene() ? this.sckr : null;
    const sckrId = art && p.builtin ? SCKR_PIECES[p.builtin] : undefined;
    const fp = townFootprint(p);
    const def = townBuiltin(p.builtin);
    if (art && sckrId && fp && def) {
      // Centred on its tiles, its feet on their bottom row; a turned piece
      // turns about its middle. Rugs and beds of flowers lie on the floor.
      const s = art.object(sckrId);
      const turns = townRotation(p);
      if (turns) {
        s.anchor.set(0.5, 0.5);
        s.rotation = (turns * Math.PI) / 2;
        s.position.set(this.snap((p.x + fp.w / 2) * TILE), this.snap((p.y + fp.h / 2) * TILE));
      } else {
        // A door stands in its wall, like anything solid (you walk through it).
        const upright = def.solid || p.builtin === 'door';
        const feet = (p.y + fp.h) * TILE - (upright ? 2 : (fp.h * TILE - s.height) / 2);
        s.position.set(this.snap((p.x + fp.w / 2) * TILE), this.snap(feet));
      }
      s.zIndex = def.solid || p.builtin === 'door' ? (p.y + fp.h) * TILE - 1 : -9500;
      if (p.builtin === 'screen' && !turns) return this.dressScreen(s);
      return s;
    }
    const tex = p.builtin ? this.pieceTextures.get(p.builtin) : undefined;
    if (tex && def) {
      // Centred on its tiles; anything taller than them stands on the bottom row.
      const s = new Sprite(tex);
      s.scale.set(OBJ_SCALE);
      const w = def.w * TILE;
      const h = def.h * TILE;
      const top = Math.max(0, h - s.height) / 2;
      s.anchor.set(0.5, 1);
      const baseY = p.y * TILE + h - top;
      s.position.set(p.x * TILE + w / 2, baseY);
      // Walk-over pieces lie on the ground; the rest sort with whoever's near.
      s.zIndex = def.solid ? p.y * TILE + h - 1 : -4400;
      return s;
    }
    const node = drawPlacement(this.art, p);
    if (node && p.builtin === 'wardrobe' && p.display?.length) this.dressWardrobe(node, p.display);
    return node;
  }

  /**
   * A collected item, at the world's scale: centred on its tiles, standing
   * on their bottom row (or lying flat across them). Nothing until its pack
   * has loaded (setLayoutData draws it then).
   */
  private itemNode(p: TownPlacement): Container | null {
    const id = p.builtin ?? '';
    const tex = townCatalog.texture(id);
    const def = townItem(id);
    if (!tex || !def) return null;
    const s = new Sprite(tex);
    s.anchor.set(0.5, 1);
    s.scale.set(SCKR_SCALE);
    // Mirrored: facing the other way.
    if (townRotation(p) === 2) s.scale.x = -SCKR_SCALE;
    const x = this.snap((p.x + def.w / 2) * TILE);
    if (def.mount === 'wall') {
      // Hung: centred on its wall tiles, over the wall (indoors the back
      // wall, in the yard the house's front).
      s.position.set(x, this.snap((p.y + def.h / 2) * TILE + s.height / 2));
      const N = TOWN_NEIGHBORHOOD_LAYOUT;
      s.zIndex = sceneSpace(this.map.kind) === 'yard' ? (N.house.y + N.house.h) * TILE : -9600;
      return s;
    }
    if (def.mount === 'table') {
      const under = this.layout.find(
        (q) => q !== p && !!townBuiltin(q.builtin)?.surface && covers(q, p.x, p.y),
      );
      if (under) {
        // On its surface: raised onto the top, just in front of it.
        const ufp = townFootprint(under);
        const front = (under.y + (ufp?.h ?? 1)) * TILE;
        s.position.set(x, this.snap((p.y + 1) * TILE - TABLETOP_LIFT));
        s.zIndex = front;
        return s;
      }
    }
    // Standing (solid, or an arch you walk through) on its bottom row; else lying flat.
    const upright = def.solid || !!def.through;
    const feet = upright
      ? (p.y + def.h) * TILE - 2
      : (p.y + def.h) * TILE - (def.h * TILE - s.height) / 2;
    s.position.set(x, this.snap(feet));
    s.zIndex = upright
      ? (p.y + def.h) * TILE - 1
      : def.mount === 'table'
        ? (p.y + 1) * TILE - 1
        : -9500;
    return s;
  }

  /**
   * A yard's screen, showing its video (when one's playing) on the screen's
   * panel: scaled to fit, letterboxed, the panel dark around it.
   */
  private dressScreen(screen: Sprite): Container {
    const node = new Container();
    node.zIndex = screen.zIndex;
    screen.zIndex = 0;
    node.addChild(screen);
    const tex = this.screenTexture;
    const shown = this.screenShown;
    if (tex && shown) {
      // The panel, in world px, from the screen's feet (its anchor).
      const left = screen.x - screen.width / 2 + SCREEN_PANEL.x * SCKR_SCALE;
      const top = screen.y - screen.height + SCREEN_PANEL.y * SCKR_SCALE;
      const pw = SCREEN_PANEL.w * SCKR_SCALE;
      const ph = SCREEN_PANEL.h * SCKR_SCALE;
      const panel = new Graphics().rect(left, top, pw, ph).fill(0x05060a);
      const fit = Math.min(pw / shown.w, ph / shown.h);
      const picture = new Sprite(tex);
      picture.width = shown.w * fit;
      picture.height = shown.h * fit;
      picture.position.set(left + (pw - picture.width) / 2, top + (ph - picture.height) / 2);
      node.addChild(panel, picture);
    }
    return node;
  }

  /**
   * What the yard's screen shows: a playing video (the owner's stream), or
   * nothing. The engine draws it; the panel runs the player and its controls.
   */
  setScreenVideo(video: HTMLVideoElement | null): void {
    if (video === this.screenVideo) return;
    this.screenTexture?.destroy(true);
    this.screenTexture = null;
    this.screenShown = null;
    this.screenFrameAt = -1;
    this.screenVideo = video;
    this.redrawScreen();
  }

  /**
   * Show stream.place's mark, spinning, with `caption` under it, on a
   * screening room's screen until its stream's first frame (null: don't).
   */
  setScreenLoading(caption: string | null): void {
    if (caption === this.screenLoading) return;
    this.screenLoading = caption;
    if (caption) this.loadMark();
    this.fillFrames();
  }

  /** stream.place's mark, for the screen's loader and its free-screen message (once). */
  private loadMark(): void {
    if (this.markTexture || this.markLoading) return;
    this.markLoading = true;
    const img = new Image();
    img.onload = () => {
      if (this.destroyed) return;
      this.markTexture = Texture.from(img);
      this.fillFrames();
    };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(STREAMPLACE_MARK_SVG)}`;
  }

  /** The words a free screen uses to invite you in (beside its door, and on its door's sign). */
  setFreeScreenText(text: FreeScreenText | null): void {
    this.freeText = text;
    this.refreshSigns();
    this.fillFrames();
  }

  /** A free screen with nothing picked: say so on the big screen, and what to do. */
  setScreenIdle(idle: { title: string; hint: string } | null): void {
    if (idle?.title === this.screenIdle?.title && idle?.hint === this.screenIdle?.hint) return;
    this.screenIdle = idle;
    if (idle) this.loadMark();
    this.fillFrames();
  }

  /** A room the theater's lineup has nothing in: a free screen. */
  private isFreeScreen(screen: TownScreenKind): boolean {
    return this.theaterKnown && !this.theaterShows.has(screen);
  }

  /** The loader's mark turns about its upright, like a coin (still, if motion is reduced). */
  private spinLoader(dtMs: number): void {
    const mark = this.loaderMark;
    if (!mark || mark.destroyed || prefersReducedMotion()) return;
    this.loaderMs += dtMs;
    mark.width = Math.max(1, mark.height * Math.abs(Math.cos(this.loaderMs / 600)));
  }

  /**
   * The screen's stream stopped (ended, or nothing's picked): drop its last
   * frame, so the screen shows what it has instead (its idle message).
   */
  clearScreenPicture(): void {
    this.screenTexture?.destroy(true);
    this.screenTexture = null;
    this.screenShown = null;
    this.screenFrameAt = -1;
    this.redrawScreen();
  }

  /** Redraw what shows the screen's picture (the yard's screen, the room's frames). */
  private redrawScreen(): void {
    if (!this.ready || this.destroyed) return;
    if (this.layout.some((p) => p.builtin === 'screen')) this.drawLayout();
    this.fillFrames();
  }

  /**
   * Each tick: copy the screen's video frame (when there's a new one) onto a
   * canvas, and the canvas to the GPU. Not the video itself: Chrome can fail
   * to allocate a texture uploaded straight from a natively played stream,
   * and every later frame then fails to copy (GL_INVALID_OPERATION, a black
   * screen). Nothing is drawn with the picture until it has a frame; when the
   * video's size changes (a new stream) it starts again at the new size.
   */
  private pumpScreen(): void {
    const video = this.screenVideo;
    // HAVE_CURRENT_DATA: a frame to copy. Until then (or while it buffers),
    // whatever was last shown stays.
    if (!video || video.videoWidth === 0 || video.readyState < 2) return;
    const w = Math.min(SCREEN_PICTURE_MAX, video.videoWidth);
    const h = Math.max(1, Math.round((video.videoHeight * w) / video.videoWidth));
    const shown = this.screenShown;
    if (!this.screenTexture || !shown || shown.w !== w || shown.h !== h) {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, w, h);
      this.screenTexture?.destroy(true);
      this.screenTexture = new Texture({ source: new CanvasSource({ resource: canvas }) });
      this.screenShown = { w, h, ctx };
      this.screenFrameAt = video.currentTime;
      this.redrawScreen();
      return;
    }
    if (video.currentTime === this.screenFrameAt) return;
    this.screenFrameAt = video.currentTime;
    shown.ctx.drawImage(video, 0, 0, w, h);
    this.screenTexture.source.update();
  }

  /**
   * What's on in the theater (the server's lineup): beside each screening
   * room's door, a still of its stream and its streamer's handle (the
   * screening room's own screen plays it, through setScreenVideo).
   */
  setTheaterShows(shows: readonly TownTheaterShow[]): void {
    this.theaterShows = new Map(shows.map((s) => [s.screen, s]));
    this.theaterKnown = true;
    for (const screen of TOWN_SCREEN_KINDS) {
      const url = this.theaterShows.get(screen)?.thumb ?? '';
      const cur = this.theaterThumbs.get(screen);
      if ((cur?.url ?? '') === url) continue;
      cur?.tex?.destroy(true);
      if (!url) {
        this.theaterThumbs.delete(screen);
        continue;
      }
      const entry: { url: string; tex: Texture | null } = { url, tex: null };
      this.theaterThumbs.set(screen, entry);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        // Replaced (or the town closed) while it loaded: let it go.
        if (this.theaterThumbs.get(screen) !== entry || this.destroyed) return;
        entry.tex = Texture.from(img);
        this.fillFrames();
      };
      img.src = url;
    }
    this.refreshSigns();
    this.fillFrames();
  }

  /** The openings in this room's side walls (the lobby's onto its hallway). */
  private wallOpenings(): TownRect[] {
    return this.map.kind === 'theater' ? [TOWN_THEATER_HALL_DOOR] : [];
  }

  /**
   * Put the pictures in this room's frames. A screening room's screen plays
   * its stream, fitted inside (letterboxed). Beside each door to a screening
   * room: a still of what's on, filling its frame (the door's sign says whose).
   */
  private fillFrames(): void {
    if (!this.ready || this.destroyed || this.frames.size === 0) return;
    this.loaderMark = null; // goes with the frame's old children, below
    for (const t of this.frameCrops) t.destroy(false);
    this.frameCrops = [];
    const kind = this.map.kind;
    for (const [id, frame] of this.frames) {
      // The dark panel stays; whatever was in it goes.
      if (frame.children.length > 1) {
        for (const child of frame.removeChildren(1)) child.destroy();
      }
      const rect = townSceneInterior(kind) ? frameRect(kind, id) : null;
      if (!rect) continue;
      const thumb = /^thumb([1-9])$/.exec(id);
      if (thumb) {
        const screen = `screen${thumb[1] ?? ''}` as TownScreenKind;
        this.dressThumb(frame, rect, screen);
        continue;
      }
      if (id !== 'screen') continue;
      // The big screen hangs a little below the ceiling, not flush with it.
      const plan = frame.children[0];
      if (plan) plan.visible = false;
      const top = rect.y + SCREEN_TOP;
      const sh = rect.h - SCREEN_TOP;
      frame.addChild(
        new Graphics()
          .rect(rect.x, top, rect.w, sh)
          .fill(0x10121c)
          .rect(rect.x + 0.5, top + 0.5, rect.w - 1, sh - 1)
          .stroke({ width: 1, color: 0x3a4a66 }),
      );
      const shown = this.screenShown;
      const tex = this.screenTexture;
      if (!tex || !shown) {
        if (this.screenLoading) this.drawLoader(frame, rect.x + rect.w / 2, top + sh / 2);
        else if (this.screenIdle) this.drawIdle(frame, rect.x + rect.w / 2, top + sh / 2);
        continue;
      }
      // A pixel in from the frame's edge, so its rim still shows.
      const pw = rect.w - 2;
      const ph = sh - 2;
      const fit = Math.min(pw / shown.w, ph / shown.h);
      const picture = new Sprite(tex);
      picture.width = shown.w * fit;
      picture.height = shown.h * fit;
      picture.position.set(
        rect.x + 1 + (pw - picture.width) / 2,
        top + 1 + (ph - picture.height) / 2,
      );
      frame.addChild(picture);
    }
  }

  /**
   * A sign's words. A screening room's door also says whose stream is on in
   * there, on a second line: their handle (a Bluesky-hosted one without its
   * suffix), cut short if it would run into the next door's.
   */
  private signLabel(id: SignId): string {
    const text = this.signText(id);
    const screen = /^door:(screen[1-9])$/.exec(id)?.[1] as TownScreenKind | undefined;
    const show = screen ? this.theaterShows.get(screen) : undefined;
    if (screen && !show && this.freeText && this.isFreeScreen(screen)) {
      return `${text}\n${this.freeText.door}`;
    }
    if (!show) return text;
    let handle = `@${show.handle.replace(/\.bsky\.social$/, '')}`;
    if (handle.length > DOOR_HANDLE_MAX) handle = `${handle.slice(0, DOOR_HANDLE_MAX - 1)}…`;
    return `${text}\n${handle}`;
  }

  /** A free screen with nothing on: stream.place's mark (still), what it is, and what to do. */
  private drawIdle(frame: Container, cx: number, cy: number): void {
    const idle = this.screenIdle;
    if (!idle) return;
    const resolution = this.zoom * (window.devicePixelRatio || 1);
    const title = new Text({
      text: idle.title,
      resolution,
      style: {
        fontFamily: 'monospace',
        fontSize: 16,
        fontWeight: 'bold',
        fill: 0xffffff,
        letterSpacing: 1,
      },
    });
    title.anchor.set(0.5, 0);
    title.position.set(cx, cy + LOADER_MARK / 2 + 4);
    const hint = new Text({
      text: idle.hint,
      resolution,
      style: {
        fontFamily: 'monospace',
        fontSize: 11,
        fill: 0xc8c8d0,
        letterSpacing: 1,
        align: 'center',
        wordWrap: true,
        wordWrapWidth: 360,
      },
    });
    hint.anchor.set(0.5, 0);
    hint.position.set(cx, title.y + title.height + 6);
    frame.addChild(title, hint);
    if (!this.markTexture) return;
    const mark = new Sprite(this.markTexture);
    mark.anchor.set(0.5);
    mark.width = LOADER_MARK;
    mark.height = LOADER_MARK;
    mark.position.set(cx, cy - 8);
    frame.addChild(mark);
  }

  /** The loader: stream.place's mark (spun each tick) over its caption, centred on (cx, cy). */
  private drawLoader(frame: Container, cx: number, cy: number): void {
    const caption = new Text({
      text: this.screenLoading ?? '',
      resolution: this.zoom * (window.devicePixelRatio || 1),
      style: { fontFamily: 'monospace', fontSize: 11, fill: 0xe8e8ec, letterSpacing: 1 },
    });
    caption.anchor.set(0.5, 0);
    caption.position.set(cx, cy + LOADER_MARK / 2 + 6);
    frame.addChild(caption);
    if (!this.markTexture) return;
    const mark = new Sprite(this.markTexture);
    mark.anchor.set(0.5);
    mark.width = LOADER_MARK;
    mark.height = LOADER_MARK;
    mark.position.set(cx, cy - 4);
    frame.addChild(mark);
    this.loaderMark = mark;
  }

  /** A screening room's still beside its door: a 16:9 picture filling its frame (cropped to fit). */
  private dressThumb(
    frame: Container,
    rect: { x: number; y: number; w: number; h: number },
    screen: TownScreenKind,
  ): void {
    const plan = frame.children[0];
    if (plan) plan.visible = false; // drawn here instead, taller
    const w = rect.w;
    const pw = w - 2;
    const ph = Math.round((pw * 9) / 16);
    const top = rect.y + THUMB_TOP;
    const bezel = new Graphics()
      .rect(rect.x, top, w, ph + 2)
      .fill(0x10121c)
      .rect(rect.x + 0.5, top + 0.5, w - 1, ph + 1)
      .stroke({ width: 1, color: 0x3a4a66 });
    frame.addChild(bezel);
    const tex = this.theaterThumbs.get(screen)?.tex;
    if (tex && tex.width > 0 && tex.height > 0) {
      // Cover: crop the still to the frame's shape, centred.
      const scale = Math.max(pw / tex.width, ph / tex.height);
      const cw = Math.min(tex.width, pw / scale);
      const ch = Math.min(tex.height, ph / scale);
      const crop = new Texture({
        source: tex.source,
        frame: new Rectangle((tex.width - cw) / 2, (tex.height - ch) / 2, cw, ch),
      });
      this.frameCrops.push(crop);
      const picture = new Sprite(crop);
      picture.width = pw;
      picture.height = ph;
      picture.position.set(rect.x + 1, top + 1);
      frame.addChild(picture);
      return;
    }
    // Nothing on in there: a free screen invites you in.
    const free = this.freeText;
    if (!free || !this.isFreeScreen(screen)) return;
    const cx = rect.x + w / 2;
    const play = new Graphics()
      .poly([cx - 4, top + 6, cx - 4, top + 16, cx + 5, top + 11])
      .fill(0xffffff);
    const resolution = this.zoom * (window.devicePixelRatio || 1);
    const title = new Text({
      text: free.title,
      resolution,
      style: { fontFamily: 'monospace', fontSize: 7, fontWeight: 'bold', fill: 0xffffff },
    });
    title.anchor.set(0.5, 0);
    title.position.set(cx, top + 18);
    const hint = new Text({
      text: free.hint,
      resolution,
      style: { fontFamily: 'monospace', fontSize: 6, fill: 0xc8c8d0 },
    });
    hint.anchor.set(0.5, 0);
    hint.position.set(cx, top + 27);
    // Never wider than the frame.
    for (const label of [title, hint]) {
      if (label.width > pw - 2) label.scale.set((pw - 2) / label.width);
    }
    frame.addChild(play, title, hint);
  }

  /** Whether you stream on stream.place (the builder then offers a screen for your yard). */
  setStreamer(streamer: boolean): void {
    if (streamer === this.streamer) return;
    this.streamer = streamer;
    if (this.build) this.build.items = buildItems(this.build.space, streamer, this.owned);
  }

  /** What you've collected in the shops (your collection record's item ids). */
  private owned: ReadonlySet<string> = new Set();

  /**
   * Your collection changed (read, or an item added or taken out): its packs
   * load, and the builder offers what goes in the space you're designing.
   */
  setCollection(ids: readonly string[]): void {
    this.owned = new Set(ids);
    // Only while designing: arriving in town never fetches your packs.
    if (this.build) this.offerCollection();
  }

  /** Load your collection's packs, then offer what goes in the space you're designing. */
  private offerCollection(): void {
    void townCatalog.ensure(this.owned).then(() => {
      if (this.destroyed) return;
      const build = this.build;
      if (!build) return;
      const item = build.items[build.index];
      build.items = buildItems(build.space, this.streamer, this.owned);
      const keep = item ? build.items.indexOf(item) : -1;
      build.index = keep >= 0 ? keep : Math.min(build.index, build.items.length - 1);
      this.ghostKey = '';
      this.updateGhost();
    });
  }

  /** Hang a wardrobe's items on it: hats up top, clothes on the rail, the rest below. */
  private dressWardrobe(node: Container, display: readonly TownDisplayed[]): void {
    const shown = display
      .map((d) => this.displayItems.get(d.item))
      .filter((i): i is WardrobeItem => i !== undefined);
    const spots = arrangeWardrobe(shown.map((i) => i.category));
    shown.forEach((item, n) => {
      const spot = WARDROBE_SPOTS[spots[n] ?? -1];
      const tex = this.displayArt.get(pictureKey(item));
      if (!spot || !tex) return;
      const s = new Sprite(tex);
      // Whole-pixel scaling when it fits at 1× or more, so pixel art stays crisp.
      const fit = Math.min(spot.w / tex.width, spot.h / tex.height);
      s.scale.set(fit >= 1 ? Math.floor(fit) : fit);
      const hung = spot.kind === 'hang';
      s.anchor.set(0.5, hung ? 0 : 1);
      s.position.set(spot.x, spot.y);
      node.addChild(s);
    });
  }

  /**
   * The items the scene's wardrobes show, read from the owner's PDS. Applied
   * even mid-design: they're art, not layout. Their art loads in the
   * background and the room redraws as it arrives.
   */
  setDisplayItems(items: readonly WardrobeItem[]): void {
    const same =
      items.length === this.displayItems.size &&
      items.every((i) => {
        const had = this.displayItems.get(i.uri);
        return !!had && pictureKey(had) === pictureKey(i);
      });
    this.displayItems = new Map(items.map((i) => [i.uri, i]));
    for (const item of items) {
      const key = pictureKey(item);
      if (this.displayLoading.has(key)) continue;
      // Loaded, or failed under a minute ago: nothing to do yet.
      if (
        this.displayArt.get(key) ||
        Date.now() - (this.displayFailed.get(key) ?? 0) < ART_RETRY_MS
      ) {
        continue;
      }
      const ac = new AbortController();
      this.displayLoading.set(key, ac);
      void loadDisplayArt(item, ac.signal).then((tex) => {
        this.displayLoading.delete(key);
        if (this.destroyed || ac.signal.aborted) {
          tex?.destroy(true);
          return;
        }
        if (tex) {
          this.displayFailed.delete(key);
          this.rememberArt(key, tex);
          this.redrawDisplays();
        } else {
          this.displayFailed.set(key, Date.now());
        }
      });
    }
    if (!same) this.redrawDisplays();
  }

  /** Some wardrobe here (placed, or in your hands) shows items. */
  private showsItems(): boolean {
    return (
      this.layout.some((p) => p.display?.length) || !!this.build?.carrying?.piece.display?.length
    );
  }

  /** Redraw dressed wardrobes once this frame, however many pictures arrived. */
  private redrawDisplays(): void {
    if (this.redrawQueued || !this.ready || this.destroyed || !this.showsItems()) return;
    this.redrawQueued = true;
    requestAnimationFrame(() => {
      this.redrawQueued = false;
      if (this.destroyed || !this.ready) return;
      this.drawLayout();
      this.ghostKey = '';
      this.updateGhost();
    });
  }

  private rememberArt(key: string, tex: Texture): void {
    this.displayArt.set(key, tex);
    if (this.displayArt.size <= MAX_DISPLAY_ART) return;
    // Drop the oldest art nothing here shows any more.
    const inUse = new Set([...this.displayItems.values()].map(pictureKey));
    for (const [old, t] of this.displayArt) {
      if (this.displayArt.size <= MAX_DISPLAY_ART) break;
      if (inUse.has(old)) continue;
      this.displayArt.delete(old);
      t.destroy(true);
    }
  }

  /**
   * Put build mode on hold while you choose what your wardrobe shows: the
   * piece in hand and its ghost go away, and come back when you're done.
   */
  setBuildPaused(paused: boolean): void {
    if (this.buildPaused === paused) return;
    this.buildPaused = paused;
    if (paused) this.pointerTile = null;
    if (this.buildGhost) this.buildGhost.visible = !paused;
    this.ghostKey = '';
    this.updateGhost();
  }

  /** Your space's wardrobe while designing (not while it's in your hands). */
  wardrobe(): TownPlacement | null {
    if (!this.build) return null;
    return this.layout.find((p) => townDisplaySlots(p.builtin) > 0) ?? null;
  }

  /**
   * Show `uris` on `piece` (from wardrobe()), then save. False (nothing
   * changed) if it's gone or been moved since.
   */
  setDisplay(piece: TownPlacement, display: readonly TownDisplayed[]): boolean {
    if (!this.build) return false;
    const i = this.layout.indexOf(piece);
    if (i < 0) return false;
    const { display: _old, ...rest } = piece;
    const next: TownPlacement = display.length ? { ...rest, display: [...display] } : rest;
    this.commitLayout(this.layout.map((p, j) => (j === i ? next : p)));
    return true;
  }

  /** Draw the scene's design (and its lamplight indoors). */
  /** A piece in hand was selected (clicked) in build mode, or let go (null). */
  onBuildSelect?: (sel: TownBuildSelection | null) => void;
  /**
   * Where the selected piece's toolbar goes on the screen (px from the
   * canvas's top left): above the piece's top centre, or (`below`) under its
   * feet when there's no room above.
   */
  onBuildSelectMove?: (x: number, y: number, below: boolean) => void;

  /**
   * A small picture of a piece for the Decorator (a data URL), from the
   * art the town is drawn in. Null until that art is in.
   */
  thumbnail(id: string): string | null {
    if (isTownItemId(id)) return townCatalog.preview(id, THUMB_PX) || null;
    const key = id === 'wall' ? `wall:${this.houseStyle}` : id;
    const known = this.thumbs.get(key);
    if (known) return known;
    let url: string | null = null;
    const art = this.sckr;
    if (art) {
      const tile =
        townBuiltin(id)?.kind === 'floor'
          ? `paint.${id}`
          : id === 'wall'
            ? `ceiling.${this.houseStyle}`
            : null;
      const object = SCKR_PIECES[id as TownBuiltinId];
      if (tile && tile in SCKR_AUTOTILES) {
        url = art.preview({ tile: tile as SckrAutotile }, THUMB_PX);
      } else if (object) {
        url = art.preview({ object }, THUMB_PX);
      }
    }
    if (!url) {
      const tex = this.pieceTextures.get(id);
      const src: unknown = tex?.source.resource;
      if (tex && (src instanceof HTMLImageElement || src instanceof HTMLCanvasElement)) {
        const f = tex.frame;
        url = previewImage(src, f.x, f.y, f.width, f.height, THUMB_PX);
      }
    }
    if (url) this.thumbs.set(key, url);
    return url;
  }

  /** Keep the view clear of panels over the canvas (px at its right and bottom edges). */
  setViewInset(right: number, bottom: number): void {
    this.inset = { right: Math.max(0, right), bottom: Math.max(0, bottom) };
  }

  /** Select a piece (or nothing): the toolbar shows for it. */
  private select(piece: TownPlacement | null): void {
    if (piece === this.selected) return;
    this.selected = piece;
    this.selectAt = '';
    this.ghostKey = '';
    this.updateGhost();
    const def = piece ? townBuiltin(piece.builtin) : undefined;
    this.onBuildSelect?.(
      piece?.builtin && def ? { builtin: piece.builtin, canRotate: turnable(def) } : null,
    );
  }

  /** Tell the toolbar where the selected piece is, when it moves on screen. */
  private placeSelectionToolbar(): void {
    const p = this.selected;
    const fp = p ? townFootprint(p) : null;
    if (!p || !fp || !this.build) return;
    const id = p.builtin ? SCKR_PIECES[p.builtin] : undefined;
    const tall =
      this.sckrScene() && this.sckr && id && !townRotation(p)
        ? Math.max(fp.h * TILE, this.sckr.objectHeight(id))
        : fp.h * TILE;
    const top = this.world.toGlobal({ x: (p.x + fp.w / 2) * TILE, y: (p.y + fp.h) * TILE - tall });
    // On screen, whatever the piece: below it when there's no room above (a
    // piece against the top wall), and never past either side of the view.
    const below = top.y < TOOLBAR_ROOM_PX;
    const y = below ? this.world.toGlobal({ x: 0, y: (p.y + fp.h) * TILE }).y : top.y;
    const right = this.app.screen.width - this.inset.right - TOOLBAR_HALF_W;
    const x = Math.max(TOOLBAR_HALF_W, Math.min(right, top.x));
    const at = `${String(Math.round(x))},${String(Math.round(y))},${String(below)}`;
    if (at === this.selectAt) return;
    this.selectAt = at;
    this.onBuildSelectMove?.(Math.round(x), Math.round(y), below);
  }

  /** Turn the selected piece a quarter turn where it stands (the next way that fits). */
  rotateSelected(): void {
    const build = this.build;
    const p = this.selected;
    const i = p ? this.layout.indexOf(p) : -1;
    const def = townBuiltin(p?.builtin);
    if (!build || !p || i < 0 || !turnable(def)) return;
    // Mirroring pieces have one other way to face; the rest, three more turns.
    const turns = def?.mirrors ? [2] : [1, 2, 3];
    for (const turn of turns) {
      const rotation = ((p.rotation ?? 0) + turn) % 4;
      const { rotation: _old, ...rest } = p;
      const turned: TownPlacement = rotation ? { ...rest, rotation } : rest;
      const next = this.layout.map((q, j) => (j === i ? turned : q));
      if (validateTownLayout(build.space, next, this.selfDid, this.owned).length === next.length) {
        this.commitLayout(next);
        this.select(turned);
        this.onBuildAction?.('rotated');
        return;
      }
    }
    this.onBuildAction?.('blocked');
  }

  /** Take the selected piece away. */
  removeSelected(): void {
    const p = this.selected;
    if (!this.build || !p || !this.layout.includes(p)) return;
    this.commitLayout(this.layout.filter((q) => q !== p));
    this.select(null);
    this.onBuildAction?.('removed');
  }

  /** Pick the selected piece up to move it (it rides with the pointer, or in front of you). */
  moveSelected(): void {
    const p = this.selected;
    const i = p ? this.layout.indexOf(p) : -1;
    if (i < 0) return;
    this.select(null);
    this.pickUp(i);
  }

  /**
   * The scene's train cars (Downtown Station's, Old Town's), drawn only
   * inside the scene: in a station, between its side walls (the train goes
   * into the tunnel, not over the wall); outdoors, inside the map.
   */
  private trainCars(): Container[] {
    const cars = this.sceneNodes.filter((n) => (n.label as string | null) === TRAIN_LABEL);
    const loose = cars.filter((c) => c.parent === this.world);
    if (loose.length === 0) return cars;
    const side = townSceneInterior(this.map.kind) ? TILE : 0;
    const mask = new Graphics()
      .rect(side, 0, this.map.w * TILE - 2 * side, this.map.h * TILE)
      .fill(0xffffff);
    const layer = new Container();
    layer.zIndex = Math.min(...loose.map((c) => c.zIndex));
    for (const c of loose) layer.addChild(c);
    layer.mask = mask;
    this.addSceneNode(mask);
    this.addSceneNode(layer);
    return cars;
  }

  /**
   * Board the train and ride out: you step aboard (out of sight), the
   * train pulls away down the line, and then `gone` (the scene change).
   * With reduced motion, or no train here, straight to `gone`.
   */
  departByTrain(gone: () => void): void {
    this.freeze();
    this.player.container.visible = false;
    this.rodeOut = true;
    const cars = this.trainCars();
    if (cars.length === 0 || prefersReducedMotion()) {
      gone();
      return;
    }
    this.trainRun = {
      cars: cars.map((node) => ({ node, x: node.x })),
      distance: this.map.w * TILE,
      leaving: true,
      elapsedMs: 0,
      done: gone,
    };
  }

  /** The next scene you enter, you arrive by train (it pulls in, then you step off). */
  expectTrainArrival(): void {
    this.trainArriving = true;
  }

  /** Run a train in from the left, slowing to a stop; you step off once it has. */
  private arriveByTrain(): void {
    this.trainArriving = false;
    const cars = this.trainCars();
    if (cars.length === 0 || prefersReducedMotion()) return;
    this.freeze();
    this.player.container.visible = false;
    const distance = this.map.w * TILE;
    for (const node of cars) node.x -= distance;
    this.trainRun = {
      cars: cars.map((node) => ({ node, x: node.x + distance })),
      distance,
      leaving: false,
      elapsedMs: 0,
      done: () => {
        this.player.container.visible = true;
        this.atDoor = false;
      },
    };
  }

  /** Move a running train along: speeding up as it leaves, slowing as it comes in. */
  private runTrain(dtMs: number): void {
    const run = this.trainRun;
    if (!run) return;
    run.elapsedMs += dtMs;
    const t = Math.min(1, run.elapsedMs / TRAIN_RUN_MS);
    // Leaving: from where it stood, out (ease in). Arriving: from off to the left, in (ease out).
    const off = run.leaving ? run.distance * t * t : -run.distance * (1 - t) * (1 - t);
    for (const c of run.cars) if (!c.node.destroyed) c.node.x = c.x + off;
    if (t < 1) return;
    this.trainRun = null;
    run.done();
  }

  /** Screen px the camera may show above the map's top edge (the square's gate row needs it). */
  private topRoom(): number {
    return this.map.kind === 'square' ? TILE * this.zoom : 0;
  }

  /** A door is open (see-through) while anyone stands in it or right beside it. */
  private openDoors(): void {
    if (this.doorNodes.length === 0) return;
    const near = (d: { x: number; y: number }, px: number, py: number) =>
      Math.abs(px - (d.x + 0.5) * TILE) < TILE * 1.2 &&
      Math.abs(py - (d.y + 0.5) * TILE) < TILE * 1.6;
    for (const d of this.doorNodes) {
      let open = near(d, this.px, this.py);
      if (!open)
        for (const peer of this.peers.values()) if ((open = near(d, peer.x, peer.y))) break;
      d.node.alpha = open ? DOOR_OPEN_ALPHA : 1;
    }
  }

  /**
   * Bake the home's room again if its walls or floors (or its style) changed
   * since it was last baked, and let go of the old bake.
   */
  private refreshHomeRoom(): void {
    const sckr = this.sckrScene() ? this.sckr : null;
    if (this.map.kind !== 'home' || !sckr || !this.ready) return;
    const key = homeBakeKey(this.houseStyle, this.layout);
    if (key === this.homeRoomKey && this.homeRoom && !this.homeRoom.destroyed) return;
    const [room] = buildSckrHome(sckr, this.houseStyle, this.layout);
    if (!room) return;
    const old = this.homeRoom;
    if (old) {
      this.sceneNodes = this.sceneNodes.filter((n) => n !== old);
      old.destroy();
    }
    this.addSceneNode(room);
    this.homeRoom = room;
    this.homeRoomKey = key;
    sckr.forget('home:', key);
  }

  private drawLayout(): void {
    for (const node of this.layoutNodes) node.destroy({ children: true, context: true });
    this.layoutNodes = [];
    this.doorNodes = [];
    for (const p of this.layout) {
      const node = this.placementNode(p);
      if (!node) continue;
      this.layoutNodes.push(node);
      if (p.builtin === 'door') this.doorNodes.push({ node, x: p.x, y: p.y });
    }
    if (this.map.kind === 'home') {
      const glow = buildLampGlow(this.layout);
      if (glow) this.layoutNodes.push(glow);
      this.homeRoomDirty = true;
    }
    for (const node of this.layoutNodes) this.world.addChild(node);
    const screen =
      this.map.kind === 'neighborhood' && this.layout.some((p) => p.builtin === 'screen');
    if (screen !== this.screenPresent) {
      this.screenPresent = screen;
      this.onScreenPresent?.(screen);
    }
  }

  /**
   * Standing where a piece just appeared (the owner placed it on you): step
   * to the nearest open tile rather than being stuck inside it.
   */
  private unstick(): void {
    const sx = Math.floor(this.px / TILE);
    const sy = Math.floor(this.py / TILE);
    if (!this.isBlocked(sx, sy)) return;
    const seen = new Set<string>([`${String(sx)},${String(sy)}`]);
    const queue: Array<[number, number]> = [[sx, sy]];
    while (queue.length > 0) {
      const next = queue.shift();
      if (!next) break;
      const [x, y] = next;
      if (!this.isBlocked(x, y)) {
        this.px = x * TILE + TILE / 2;
        this.py = y * TILE + TILE / 2;
        this.player.setPosition(this.px, this.py);
        return;
      }
      for (const [nx, ny] of [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ] as const) {
        const k = `${String(nx)},${String(ny)}`;
        if (seen.has(k) || nx < 0 || ny < 0 || nx >= this.map.w || ny >= this.map.h) continue;
        seen.add(k);
        queue.push([nx, ny]);
      }
    }
  }

  /** The doorway hand-off failed — step back off the doorway and walk on. */
  leaveDoorway(): void {
    this.atDoor = false;
    // A ride that didn't happen: back off the train, and no train to meet;
    // the train's back at the platform, and the route map opens again.
    this.player.container.visible = true;
    this.trainArriving = false;
    if (this.rodeOut) {
      this.rodeOut = false;
      this.platformEdgeTile = false;
      if (this.ready && !this.destroyed) this.buildScene(false);
    }
    this.keys.clear(); // a key held through the wait shouldn't walk you straight back
    this.doorArmed = false;
    this.px = this.lastSafe.x;
    this.py = this.lastSafe.y;
  }

  private buildSignLabels(): void {
    this.signTexts.clear();
    // Scene nodes: the old scene's went with it.
    this.marquees = [];
    if (this.map.kind === 'square') {
      for (const id of TOWN_BUILDING_IDS) {
        const m = new Marquee(
          id,
          this.signText(`marquee:${id}`),
          this.sckrScene() ? SCKR_ROOF_ROWS[id] : undefined,
        );
        this.marquees.push(m);
        this.addSceneNode(m.node);
      }
    }
    const sckr = this.sckrScene() ? this.sckr : null;
    const heights = sckr
      ? (id: TownArcadeStationId) => (id === 'restrooms' ? null : stationHeight(sckr, id))
      : undefined;
    for (const pos of sceneSigns(this.map.kind, this.gates, this.hasMoreGates, heights)) {
      const label = this.addSign(pos);
      if (gateSign(pos.id)) this.gateNodes.push(label);
    }
  }

  /** The gate row's signs again (and who stands at each), for a new row. */
  private drawGateSigns(): void {
    this.gateGen++;
    for (const id of [...this.signTexts.keys()]) if (gateSign(id)) this.signTexts.delete(id);
    for (const pos of sceneSigns(this.map.kind, this.gates, this.hasMoreGates)) {
      if (gateSign(pos.id)) this.gateNodes.push(this.addSign(pos));
    }
  }

  /** The gate row's art again: its fence (closed gates fenced over) and signpost. */
  private drawGateRow(): void {
    const sckr = this.sckrScene() ? this.sckr : null;
    if (!sckr) return;
    // Out with the old row (its art, signs and the neighbors at them).
    const old = new Set(this.gateNodes);
    this.sceneNodes = this.sceneNodes.filter((n) => !old.has(n));
    for (const n of old) n.destroy({ children: true });
    this.gateNodes = [];
    for (const n of buildSckrGateRow(sckr, this.openSlots, this.hasMoreGates)) {
      this.addSceneNode(n);
      this.gateNodes.push(n);
    }
  }

  /** One sign: its label, hover to explain it, and (someone else's gate) them standing above it. */
  private addSign(pos: SignSpec): Text {
    const sign = pos.id;
    const label = new Text({
      text: this.signLabel(sign),
      // Drawn at the zoom it's shown at (and the screen's density), not
      // scaled up from 1×: crisp, not grainy.
      resolution: this.zoom * (window.devicePixelRatio || 1),
      style: {
        align: 'center',
        fontFamily: 'monospace',
        fontSize: 10,
        fontWeight: 'bold',
        fill: 0xffffff,
        stroke: { color: 0x1a1726, width: 3 },
        letterSpacing: 1,
      },
    });
    label.anchor.set(0.5, pos.anchorY);
    label.position.set(pos.x, pos.y);
    label.zIndex = SIGN_Z;
    // Hover (desktop) or tap (touch) explains where the door goes.
    label.eventMode = 'static';
    label.cursor = 'help';
    const show = (e: FederatedPointerEvent): void => {
      this.onSignHover?.(sign, e.global.x, e.global.y);
    };
    label.on('pointerover', show);
    label.on('pointertap', show);
    label.on('pointerout', () => {
      this.onSignHover?.(null, 0, 0);
    });
    this.signTexts.set(sign, label);
    this.addSceneNode(label);
    // Someone else's gate also shows them, standing above their name.
    const owner = sign.startsWith('gate:') ? sign.slice(5) : null;
    if (owner && owner !== this.selfDid) void this.addGateAvatar(owner, pos.x, pos.y - 14);
    return label;
  }

  /** Where the guide stands: on his tile, feet near its bottom edge. */
  private guideHome(): { x: number; y: number } {
    const g =
      this.map.kind === 'neighborhood' ? TOWN_NEIGHBORHOOD_LAYOUT.guide : TOWN_SQUARE_LAYOUT.guide;
    return { x: (g.x + 0.5) * TILE, y: (g.y + 1) * TILE - 6 };
  }

  /** Somewhere the guide may stand: open ground (your design too), not a doorway. */
  private guideCanStand(x: number, y: number): boolean {
    const tx = Math.floor(x / TILE);
    const ty = Math.floor(y / TILE);
    return !this.isBlocked(tx, ty) && !townDoorwayAtTile(this.map.kind, tx, ty);
  }

  private async addGuide(): Promise<void> {
    const gen = this.sceneGen;
    this.guideFrames ??= loadTexture(GUIDE_SHEET).then((sheet) => {
      if (!sheet) return null;
      if (this.destroyed) {
        sheet.destroy(true);
        return null;
      }
      this.ownedTextures.push(sheet);
      const frames = buildFrames(sheet);
      this.frameTextures.push(...frames.flat());
      return frames;
    });
    const frames = await this.guideFrames;
    // Left (or rebuilt) the scene while the sheet loaded, sent away from the
    // yard meanwhile, or already here (on again before the first load landed).
    if (!frames || this.destroyed || gen !== this.sceneGen || this.guide) return;
    if (this.map.kind === 'neighborhood' && !this.guideInYard) return;
    const guide = new Avatar(this.guideName);
    guide.setZoom(this.zoom);
    guide.setBubbleLayer(this.bubbleLayer);
    guide.setFrames(frames);
    // His spot, or somewhere near it if your design stands there.
    const home = this.guideCanStand(this.guideHome().x, this.guideHome().y)
      ? this.guideHome()
      : (this.guideStrollTarget() ?? this.guideHome());
    this.guideX = home.x;
    this.guideY = home.y;
    this.guideTarget = null;
    this.guideWaitMs = guidePause();
    guide.setPosition(home.x, home.y);
    guide.container.eventMode = 'static';
    guide.container.cursor = 'pointer';
    // Only beside him (like E): walking away is what ends the chat.
    guide.container.on('pointertap', () => {
      if (this.guideNear && !this.atDoor && this.acceptsInput) this.onGuideTalk?.();
    });
    this.guide = guide;
    this.world.addChild(guide.container);
  }

  /** Somewhere open near his spot to stroll to (null: stay put this time). */
  private guideStrollTarget(): { x: number; y: number } | null {
    const home = this.guideHome();
    for (let i = 0; i < 8; i++) {
      const x = home.x + (Math.random() * 2 - 1) * GUIDE_WANDER;
      const y = home.y + (Math.random() * 2 - 1) * GUIDE_WANDER;
      if (this.guideCanStand(x, y)) return { x, y };
    }
    return null;
  }

  /** Stroll toward the target; false when there's nowhere to go right now. */
  private strollGuide(guide: Avatar, dtMs: number): boolean {
    const target = this.guideTarget;
    if (!target) {
      this.guideWaitMs -= dtMs;
      if (this.guideWaitMs <= 0) {
        this.guideTarget = this.guideStrollTarget();
        this.guideWaitMs = guidePause();
      }
      return false;
    }
    const dx = target.x - this.guideX;
    const dy = target.y - this.guideY;
    const d = Math.hypot(dx, dy);
    const step = Math.min(d, (GUIDE_SPEED * dtMs) / 1000);
    const nx = this.guideX + (dx / (d || 1)) * step;
    const ny = this.guideY + (dy / (d || 1)) * step;
    // Arrived, or the fountain / a bench is in the way: stand a while.
    if (d < 1 || !this.guideCanStand(nx, ny)) {
      this.guideTarget = null;
      return false;
    }
    this.guideX = nx;
    this.guideY = ny;
    guide.dir = facing(dx, dy);
    return true;
  }

  /**
   * The guide strolls about until you're beside him; then he stops and turns
   * to face you. Client-side only: everyone sees him wander his own way.
   */
  /**
   * Which arcade station you're beside, if any: the nearest whose tiles are
   * within reach of you. A little slack before letting go, so standing at the
   * edge doesn't flicker the prompt.
   */
  private updateStation(): void {
    let near: TownArcadeStationId | null = null;
    if (this.map.kind === 'arcade' && !this.atDoor) {
      let best = Infinity;
      for (const id of TOWN_ARCADE_STATION_IDS) {
        const r = TOWN_ARCADE_LAYOUT.stations[id];
        const dx = Math.max(r.x * TILE - this.px, 0, this.px - (r.x + r.w) * TILE);
        const dy = Math.max(r.y * TILE - this.py, 0, this.py - (r.y + r.h) * TILE);
        const d = Math.hypot(dx, dy);
        const reach = id === this.stationNear ? STATION_FAR : STATION_NEAR;
        if (d < reach && d < best) {
          best = d;
          near = id;
        }
      }
    }
    if (near === this.stationNear) return;
    this.stationNear = near;
    this.onStationNear?.(near);
  }

  /**
   * Which district shop you're in, if any: anywhere inside it, you can
   * browse (its counter is just where it's sold from).
   */
  private updateShop(): void {
    const near = this.atDoor ? null : townShopIn(this.map.kind);
    if (near === this.shopNear) return;
    this.shopNear = near;
    this.onShopNear?.(near);
  }

  /** Whether you're near the yard's screen (the panel then offers what's on and the sound). */
  private updateScreen(): void {
    let near = false;
    if (this.map.kind === 'neighborhood' && !this.atDoor) {
      const p = this.layout.find((q) => q.builtin === 'screen');
      const fp = p ? townFootprint(p) : null;
      if (p && fp) {
        const dx = Math.max(p.x * TILE - this.px, 0, this.px - (p.x + fp.w) * TILE);
        const dy = Math.max((p.y - 1) * TILE - this.py, 0, this.py - (p.y + fp.h) * TILE);
        near = Math.hypot(dx, dy) < (this.screenNear ? SCREEN_FAR : SCREEN_NEAR);
      }
    }
    if (near === this.screenNear) return;
    this.screenNear = near;
    this.onScreenNear?.(near);
  }

  private updateGuide(dtMs: number): void {
    const guide = this.guide;
    let near = false;
    // Sent to the square: goodbye said, gone once the moment's passed.
    if (guide && this.guideLeaveMs > 0) {
      this.guideLeaveMs -= dtMs;
      if (this.guideLeaveMs <= 0) {
        this.guideLeaveMs = 0;
        guide.destroy();
        this.guide = null;
      }
    }
    if (guide && this.guide) {
      const dx = this.px - this.guideX;
      const dy = this.py - this.guideY;
      // Leaving: he's done talking (the panel closed his card).
      near =
        this.guideLeaveMs === 0 && Math.hypot(dx, dy) < (this.guideNear ? GUIDE_FAR : GUIDE_NEAR);
      let walking = false;
      if (near) guide.dir = facing(dx, dy);
      else walking = this.strollGuide(guide, dtMs);
      guide.tick(dtMs, walking);
      guide.setPosition(this.guideX, this.guideY);
    }
    if (near === this.guideNear) return;
    this.guideNear = near;
    if (near && this.guideGreeting) guide?.showBubble(this.guideGreeting);
    this.onGuideNear?.(near);
  }

  private async addGateAvatar(owner: string, x: number, y: number): Promise<void> {
    const gen = this.sceneGen;
    const row = this.gateGen;
    let frame = this.gateFrames.get(owner);
    if (!frame) {
      frame = this.loadGateFrame(owner);
      this.gateFrames.set(owner, frame);
    }
    const tex = await frame;
    // The square (or its gate row) was redrawn, or left, while it loaded:
    // that one has its own.
    if (!tex || this.destroyed || gen !== this.sceneGen || row !== this.gateGen) return;
    const s = new Sprite(tex);
    s.anchor.set(0.5, 1);
    s.scale.set(0.5);
    s.position.set(x, y);
    s.zIndex = SIGN_Z;
    this.addSceneNode(s);
    this.gateNodes.push(s);
  }

  /** One front-facing frame of `owner`'s sheet (the default sheet if they have none). */
  private async loadGateFrame(owner: string): Promise<Texture | null> {
    let sheet = await loadTexture(await currentSpriteUrl(owner));
    if (sheet) this.ownedTextures.push(sheet);
    else {
      this.defaultSheet ??= loadTexture(normalizedSpriteUrl(GAME_MASTER_DID)).then((t) => {
        if (t) this.ownedTextures.push(t);
        return t;
      });
      sheet = await this.defaultSheet;
    }
    if (!sheet || this.destroyed) return null;
    const tex = new Texture({
      source: sheet.source,
      frame: new Rectangle(0, DIR_FORWARD * FRAME, FRAME, FRAME),
    });
    this.frameTextures.push(tex);
    return tex;
  }

  /** Blocked for walking: the map's own collision, plus closed gate slots. */
  private isBlocked(tx: number, ty: number): boolean {
    if (this.map.isBlockedTile(tx, ty)) return true;
    if (this.layoutBlocked.has(`${String(tx)},${String(ty)}`)) return true;
    if (this.map.kind !== 'square') return false;
    const slot = gateSlotAt(tx, ty);
    return slot !== null && !this.openSlots.has(slot);
  }

  /** Marquee bulbs chase, unless motion is reduced (then they stay lit). */
  private chaseMarquees(dtMs: number): void {
    if (this.marquees.length === 0 || prefersReducedMotion()) return;
    this.marqueeMs += dtMs;
    if (this.marqueeMs < MARQUEE_CHASE_MS) return;
    this.marqueeMs = 0;
    for (const m of this.marquees) m.chase();
  }

  private addSceneNode(node: Container): void {
    this.sceneNodes.push(node);
    this.world.addChild(node);
  }

  /** DIDs sharing your voice room (including you); [] clears the mesh. */
  setVoiceCluster(dids: string[]): void {
    this.cluster = dids;
  }

  setSpeaking(dids: Set<string>): void {
    this.speaking = dids;
  }

  /** World-px distance from you to a peer, or null if they're not in view. */
  distanceTo(did: string): number | null {
    const p = this.positionOf(did);
    return p ? Math.hypot(p.x - this.px, p.y - this.py) : null;
  }

  private positionOf(did: string): { x: number; y: number } | null {
    if (did === this.selfDid) return { x: this.px, y: this.py };
    const p = this.peers.get(did);
    return p ? { x: p.x, y: p.y } : null;
  }

  setInputEnabled(enabled: boolean): void {
    this.inputEnabled = enabled;
    if (!enabled) this.keys.clear();
  }

  /** Pause the town's own input while a game is open (focus moving in and out of a text field doesn't undo it). */
  setGamePaused(paused: boolean): void {
    this.gamePaused = paused;
    if (paused) {
      this.keys.clear();
      this.stick = { x: 0, y: 0 };
    }
  }

  /** Do the town's keys walk you around right now? */
  private get acceptsInput(): boolean {
    return this.inputEnabled && !this.gamePaused;
  }

  /** Load shared textures; false if the engine was destroyed meanwhile. */
  private async loadAssets(): Promise<boolean> {
    const [sheet, packSheet, carsSheet, sckrSheet, ...pieces] = await Promise.all([
      loadImage(OPENPIXELS_SHEET).catch(() => null),
      loadImage(ARCADE_PACK_SHEET).catch(() => null),
      loadImage(TOWN_CARS_SHEET).catch(() => null),
      loadImage(SCKR_TOWN_SHEET).catch(() => null),
      ...SPRITE_PIECES.map((id) => loadTexture(`${ASSET_BASE}/objects/${id}.png`)),
    ]);
    for (const t of pieces) {
      if (t) this.ownedTextures.push(t);
    }
    if (sheet) {
      const base = Texture.from(sheet);
      base.source.scaleMode = 'nearest';
      this.ownedTextures.push(base);
      this.art = new OpenPixels(base, sheet);
    }
    if (packSheet) {
      const base = Texture.from(packSheet);
      base.source.scaleMode = 'nearest';
      this.ownedTextures.push(base);
      this.pack = new ArcadePack(base, packSheet);
    }
    if (carsSheet) {
      const base = Texture.from(carsSheet);
      base.source.scaleMode = 'nearest';
      this.ownedTextures.push(base);
      this.cars = new TownCars(base);
    }
    if (sckrSheet) {
      const base = Texture.from(sckrSheet);
      base.source.scaleMode = 'nearest';
      this.ownedTextures.push(base);
      this.sckr = new SckrArt(base, sckrSheet);
      void this.loadRooms();
    }
    SPRITE_PIECES.forEach((id, i) => {
      const t = pieces[i];
      if (t) this.pieceTextures.set(id, t);
    });
    return !this.destroyed;
  }

  /**
   * The buildings' rooms come on their own sheet, fetched after town's so
   * the first scene doesn't wait for it. Already indoors? Redraw in it.
   */
  private async loadRooms(): Promise<void> {
    const image = await loadImage(SCKR_ROOMS_SHEET).catch(() => null);
    if (!image || this.destroyed || !this.sckr) return;
    const base = Texture.from(image);
    base.source.scaleMode = 'nearest';
    this.ownedTextures.push(base);
    this.sckr.addSheet(1, base, image);
    const kind = this.map.kind;
    if (this.sceneGen > 0 && (kind === 'arcade' || townSceneInterior(kind))) this.buildScene(false);
  }

  /**
   * Build the current scene's ground, structures, objects and signs.
   * `enter` = a fresh arrival: also reset the player's doorway/signpost state.
   */
  private buildScene(enter = true): void {
    this.sceneGen++;
    // The guide isn't a scene node: his bubble lives on the bubble layer, so
    // he's destroyed as an avatar (which takes the bubble with him).
    this.guide?.destroy();
    this.guide = null;
    this.guideLeaveMs = 0;
    // `context: true` frees each Graphics' geometry; textures are shared, keep them.
    for (const node of this.sceneNodes) node.destroy({ children: true, context: true });
    this.sceneNodes = [];
    this.homeRoom = null; // it was a scene node
    this.gateNodes = []; // so was the gate row
    this.gateGen++;
    this.homeRoomKey = '';
    this.frames.clear(); // they were scene nodes
    this.traffic = null; // its sprites were scene nodes
    this.cats = null; // so were its cats
    if (this.trainRun) {
      // A train mid-run torn down with the scene: whoever was hidden aboard is back.
      this.trainRun = null;
      this.player.container.visible = true;
      this.atDoor = false;
    }
    // Zoom first: the furniture snaps to the screen's pixels at this zoom.
    this.setZoom(this.sckrScene() ? this.sckrZoom() : SCALE);
    this.drawLayout();
    if (this.homeRoomDirty) {
      this.homeRoomDirty = false;
      this.refreshHomeRoom();
    }
    this.onSignHover?.(null, 0, 0);
    const art = this.art;
    const map = this.map;
    // Homes, yards and the square in the SCKR art, at its 1:1 zoom; the arcade as before.
    const sckr = this.sckrScene() ? this.sckr : null;
    this.setZoom(sckr ? this.sckrZoom() : SCALE);

    if (sckr) {
      const parts =
        map.kind === 'home'
          ? [] // the room is baked from the layout (refreshHomeRoom, from drawLayout)
          : map.kind === 'neighborhood'
            ? buildSckrYard(sckr, this.houseStyle)
            : townSceneInterior(map.kind)
              ? buildSckrInterior(sckr, map.kind, this.wallOpenings())
              : map.kind === 'arcade'
                ? [...buildSckrInterior(sckr, 'arcade'), ...(art ? buildArcadeKept(art) : [])]
                : map.kind === 'oldTown'
                  ? buildSckrOldTown(sckr)
                  : [...buildSckrSquare(sckr), ...(this.cars ? buildParkedCars(this.cars) : [])];
      for (const part of parts) {
        this.addSceneNode(part);
        // Pixi leaves `label` null on unlabelled nodes, whatever its type says.
        const label = part.label as string | null;
        if (label?.startsWith(FRAME_LABEL)) {
          this.frames.set(label.slice(FRAME_LABEL.length), part);
        }
      }
      this.fillFrames();
      if (map.kind === 'square') this.drawGateRow();
    } else if (art && map.outdoors) {
      const ground = art.tiled('grass', 0, 0, map.w, map.h);
      ground.zIndex = -10000;
      this.addSceneNode(ground);
    }

    if (art && !sckr) {
      for (const piece of buildStructures(
        art,
        map.kind,
        this.openSlots,
        this.hasMoreGates,
        this.pack,
        this.cars,
      )) {
        this.addSceneNode(piece);
      }
    }
    if (map.kind === 'square' && this.cars) {
      this.traffic = new Traffic(this.cars, SQUARE_TRAFFIC);
      for (const car of this.traffic.sprites()) this.addSceneNode(car);
    }
    if (map.kind === 'oldTown' && sckr) {
      this.cats = new TownCats(sckr, OLD_TOWN_CATS, (x, y) => map.isBlockedTile(x, y));
      for (const cat of this.cats.nodes()) this.addSceneNode(cat);
    }
    this.windowGlow = null;
    if (map.kind === 'neighborhood' && !sckr) {
      this.windowGlow = buildWindowGlow();
      this.windowGlow.visible = this.windowLit;
      this.addSceneNode(this.windowGlow);
    }
    this.buildSignLabels();
    this.poolBoardNode = null; // went with the old scene's nodes
    this.drawPoolBoard();
    if (map.kind === 'square' || (map.kind === 'neighborhood' && this.guideInYard)) {
      void this.addGuide();
    }

    for (const o of art || sckr ? map.objects : []) {
      if (sckr) {
        this.addSceneNode(sckrScenery(sckr, o.type, o.tx, o.ty));
        continue;
      }
      if (!art) break;
      if (o.type === 'pond') {
        // The yard's water feature: the sheet's stone well, centred on its tiles.
        const s = art.sprite('well', 0, 0);
        s.position.set((o.tx + 1.5) * TILE - s.width / 2, (o.ty + 2) * TILE - s.height);
        s.zIndex = (o.ty + 2) * TILE - 1;
        this.addSceneNode(s);
      } else {
        // The forest edge: trees standing on their tile, crowns spilling over.
        const s = art.sprite('tree', 0, 0);
        s.position.set((o.tx + 0.5) * TILE - s.width / 2, (o.ty + 1) * TILE - s.height + 6);
        s.zIndex = (o.ty + 1) * TILE - 1;
        this.addSceneNode(s);
      }
    }

    this.player.setPosition(this.px, this.py);
    if (!enter) return;
    this.unstick();
    this.lastSafe = { x: this.px, y: this.py };
    this.doorArmed = false;
    this.atDoor = false;
    this.rodeOut = false;
    // Off the train you rode in on (it pulls in first), or in through a door.
    this.player.container.visible = true;
    if (this.trainArriving) this.arriveByTrain();
    if (this.onSignpostTile) {
      this.onSignpostTile = false;
      this.onSignpost?.(false);
    }
    if (this.platformEdgeTile) {
      this.platformEdgeTile = false;
      this.onPlatformEdge?.(false);
    }
    if (this.guideNear) {
      this.guideNear = false;
      this.onGuideNear?.(false);
    }
    if (this.stationNear) {
      this.stationNear = null;
      this.onStationNear?.(null);
    }
    if (this.shopNear) {
      this.shopNear = null;
      this.onShopNear?.(null);
    }
  }

  /** Hold still while a hand-off not started from a doorway (the signpost) runs. */
  freeze(): void {
    this.atDoor = true;
    this.keys.clear();
  }

  /**
   * Procedural 16×16 pixel-art portal — drawn once at startup, then rotated by
   * each Avatar showing it while its real rpg.actor sprite is still loading.
   */
  private makePortalTexture(): Texture {
    const SIZE = 16;
    const grid: string[][] = Array.from({ length: SIZE }, () => new Array<string>(SIZE).fill(' '));
    const cx = 7.5;
    const cy = 7.5;
    const setPx = (x: number, y: number, c: string): void => {
      if (x >= 0 && x < SIZE && y >= 0 && y < SIZE) {
        const row = grid[y];
        if (row) row[x] = c;
      }
    };
    // Outer disc + mid ring (concentric rings, dark→purple inward).
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d < 7.2) setPx(x, y, '.');
        if (d < 5.6) setPx(x, y, 'b');
      }
    }
    // Two opposing spiral arms — the asymmetry makes rotation visible.
    for (let t = 0; t < Math.PI * 2.4; t += 0.18) {
      const r = 0.6 + t * 0.95;
      setPx(Math.round(cx + r * Math.cos(t)), Math.round(cy + r * Math.sin(t)), 'P');
      setPx(
        Math.round(cx + r * Math.cos(t + Math.PI)),
        Math.round(cy + r * Math.sin(t + Math.PI)),
        'c',
      );
    }
    // Bright core.
    setPx(7, 7, 'W');
    setPx(8, 7, 'W');
    setPx(7, 8, 'W');
    setPx(8, 8, 'W');

    const COLORS: Record<string, number> = {
      '.': 0x2a0e3a,
      b: 0x5a2080,
      P: 0xc068ff,
      c: 0x66d8ff,
      W: 0xffffff,
    };
    const gfx = new Graphics();
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const row = grid[y];
        if (!row) continue;
        const c = row[x];
        if (!c || c === ' ') continue;
        const color = COLORS[c];
        if (color !== undefined) gfx.rect(x, y, 1, 1).fill(color);
      }
    }
    const tex = this.app.renderer.generateTexture({
      target: gfx,
      resolution: 1,
      antialias: false,
    });
    tex.source.scaleMode = 'nearest';
    gfx.destroy();
    return tex;
  }

  /** Load a DID's rpg.actor sprite + display name onto an avatar. */
  private async dressAvatar(avatar: Avatar, did: string): Promise<void> {
    let img: HTMLImageElement | null = null;
    let borrowed = false;
    // Versioned by the current sprite, so a change shows at once (see actor-sprite).
    const url = await currentSpriteUrl(did);
    try {
      img = await loadImage(url);
    } catch {
      borrowed = true;
      img = await loadImage(normalizedSpriteUrl(GAME_MASTER_DID)).catch(() => null);
    }
    if (did === this.selfDid && avatar === this.player) {
      // Only a confirmed "no sprite" (404) — not a network blip or outage.
      const missing = borrowed && (await spriteMissing(url));
      if (!this.destroyed) this.onOwnSprite?.(missing);
    }
    if (!this.destroyed && img) {
      const base = Texture.from(img);
      base.source.scaleMode = 'nearest';
      this.ownedTextures.push(base);
      avatar.setFrames(buildFrames(base));
    }

    const name = await resolveDisplayNameForDid(did).catch(() => null);
    if (!this.destroyed && name) avatar.setName(name);
  }

  // ── Peer management ───────────────────────────────────────────────────

  setPeers(peers: TownPeer[]): void {
    for (const p of this.peers.values()) p.avatar.destroy();
    this.peers.clear();
    for (const p of peers) this.peerJoin(p);
  }

  peerJoin(p: TownPeer): void {
    if (p.did === this.selfDid || this.peers.has(p.did)) return;
    const avatar = new Avatar('');
    avatar.setZoom(this.zoom);
    avatar.setBubbleLayer(this.bubbleLayer);
    avatar.dir = p.dir;
    if (this.fallbackTex) avatar.setFallbackTexture(this.fallbackTex);
    avatar.setPosition(p.x, p.y);
    this.world.addChild(avatar.container);
    this.peers.set(p.did, {
      avatar,
      x: p.x,
      y: p.y,
      track: new PeerTrack(this.peerSample(p), PEER_SNAP_DIST, SPEED),
    });
    void this.dressAvatar(avatar, p.did);
  }

  peerMove(p: TownPeer): void {
    const peer = this.peers.get(p.did);
    if (!peer) {
      this.peerJoin(p);
      return;
    }
    peer.track.push(this.peerSample(p));
  }

  /** A peer update as a timed sample; feeds the shared clock. */
  private peerSample(p: TownPeer): PeerSample {
    // Monotonic: a wall-clock jump must never throw playback off.
    const now = performance.now();
    const pose = { x: p.x, y: p.y, dir: p.dir, pace: p.sprint ? SPRINT : 1 };
    if (p.t === undefined) {
      // Unstamped (someone standing still, or an older server): our best guess
      // at the server time, marked so a real stamp can re-time it. It must
      // never move the clock.
      return { ...pose, t: this.peerClock.serverNow(now), provisional: true };
    }
    this.peerClock.observe(p.t, now);
    return { ...pose, t: p.t };
  }

  peerLeave(did: string): void {
    const peer = this.peers.get(did);
    if (!peer) return;
    peer.avatar.destroy();
    this.peers.delete(did);
  }

  showChat(did: string, text: string): void {
    if (did === this.selfDid) {
      this.player.showBubble(text);
      return;
    }
    this.peers.get(did)?.avatar.showBubble(text);
  }

  // ── Input ─────────────────────────────────────────────────────────────

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.acceptsInput) return;
    if (this.onBuildKey(e)) return;
    if (
      this.guideNear &&
      e.key.toLowerCase() === TALK_KEY &&
      !e.repeat &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !isTextEntry(e.target) &&
      !panelOwnsKeys(e.target) &&
      buildKeysApply(e.target)
    ) {
      this.onGuideTalk?.();
      e.preventDefault();
      return;
    }
    if (
      this.stationNear &&
      e.key.toLowerCase() === TALK_KEY &&
      !e.repeat &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !isTextEntry(e.target) &&
      !panelOwnsKeys(e.target)
    ) {
      this.onStationUse?.(this.stationNear);
      e.preventDefault();
      return;
    }
    if (
      this.shopNear &&
      e.key.toLowerCase() === TALK_KEY &&
      !e.repeat &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !isTextEntry(e.target) &&
      !panelOwnsKeys(e.target)
    ) {
      this.onShopUse?.(this.shopNear);
      e.preventDefault();
      return;
    }
    if (e.key === SPRINT_KEY) {
      // Leave Space to a field or a keyboard-focused control; otherwise it's
      // the run key (and shouldn't scroll the page or click a stray button).
      if (spaceBelongsToFocus(e.target)) return;
      this.keys.add(e.key);
      e.preventDefault();
      return;
    }
    // Typing in any field (a DM, the buddy search) never walks you around.
    if (!MOVE_KEYS.has(e.key) || isTextEntry(e.target) || panelOwnsKeys(e.target)) return;
    this.keys.add(e.key);
    e.preventDefault();
  };

  /** Build mode's keys; true when the key was one of them. */
  private onBuildKey(e: KeyboardEvent): boolean {
    if (isTextEntry(e.target) || e.metaKey || e.ctrlKey || e.altKey) return false;
    if (!buildKeysApply(e.target)) return false;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (key === BUILD_KEY && !e.repeat && this.buildable) {
      if (this.build) this.endBuild();
      else this.onBuildRequest?.();
      e.preventDefault();
      return true;
    }
    if (!this.build) return false;
    // A control the keyboard focused keeps its own Enter; one you clicked
    // with the mouse doesn't (same rule as Space).
    const onControl = spaceBelongsToFocus(e.target);
    switch (key) {
      case 'Escape':
        // Carrying a piece: put it back. A piece selected: let it go. Otherwise: done designing.
        if (this.putBack()) break;
        if (this.selected) this.select(null);
        else this.endBuild();
        break;
      case ROTATE_KEY:
        this.rotateBuildItem();
        break;
      case PICK_UP_KEY:
        if (!e.repeat) this.pickUpAtCursor();
        break;
      case '[':
        this.cycleBuildItem(-1);
        break;
      case ']':
        this.cycleBuildItem(1);
        break;
      case 'Enter':
        if (onControl) return false;
        if (!e.repeat) this.placeAtCursor();
        break;
      case 'Delete':
      case 'Backspace':
        if (!e.repeat) this.removeAtCursor();
        break;
      default:
        return false;
    }
    e.preventDefault();
    return true;
  }

  /** Switching windows mid-stride: keyups never arrive, so let go of everything. */
  private onBlur = (): void => {
    this.keys.clear();
    this.cancelPointer();
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.key);
  };

  // ── Frame loop ────────────────────────────────────────────────────────

  private tick = (): void => {
    // Clamp delta — a tab-blur/GC stall otherwise produces one huge step that
    // tunnels the player through one-tile-thick collision footprints.
    const dtMs = Math.min(this.app.ticker.deltaMS, MAX_FRAME_MS);
    const dt = dtMs / 1000;
    this.chaseMarquees(dtMs);
    this.pumpScreen();
    this.spinLoader(dtMs);
    this.cats?.update(dtMs);
    this.runTrain(dtMs);
    if (this.homeRoomDirty) {
      this.homeRoomDirty = false;
      this.refreshHomeRoom();
    }
    if (this.traffic) {
      // Cars stop for anyone in the road: you, everyone you can see, the guide.
      const people = [{ x: this.px, y: this.py }];
      for (const p of this.peers.values()) people.push({ x: p.x, y: p.y });
      if (this.guide) people.push({ x: this.guideX, y: this.guideY });
      this.traffic.update(dtMs, people);
    }

    let dx = 0;
    let dy = 0;
    if (this.keys.has('ArrowLeft') || this.keys.has('a')) dx -= 1;
    if (this.keys.has('ArrowRight') || this.keys.has('d')) dx += 1;
    if (this.keys.has('ArrowUp') || this.keys.has('w')) dy -= 1;
    if (this.keys.has('ArrowDown') || this.keys.has('s')) dy += 1;

    // Keys win; otherwise the joystick, at the speed it's pushed to.
    let throttle = 1;
    if (dx === 0 && dy === 0 && (this.stick.x !== 0 || this.stick.y !== 0)) {
      dx = this.stick.x;
      dy = -this.stick.y;
      throttle = Math.min(1, Math.hypot(dx, dy));
    }
    const moving = !this.atDoor && (dx !== 0 || dy !== 0);
    if (moving) {
      if (Math.abs(dx) > Math.abs(dy)) this.player.dir = dx < 0 ? DIR_LEFT : DIR_RIGHT;
      else this.player.dir = dy < 0 ? DIR_BACK : DIR_FORWARD;

      const len = Math.hypot(dx, dy) || 1;
      const sprinting = this.keys.has(SPRINT_KEY);
      const step = ((sprinting ? SPEED * SPRINT : SPEED) * throttle * dt) / len;
      const nx = this.px + dx * step;
      const ny = this.py + dy * step;
      const map = this.map;
      if (!this.isBlocked(Math.floor(nx / TILE), Math.floor(this.py / TILE))) {
        this.px = clamp(nx, TILE, (map.w - 1) * TILE);
      }
      if (!this.isBlocked(Math.floor(this.px / TILE), Math.floor(ny / TILE))) {
        this.py = clamp(ny, TILE, (map.h - 1) * TILE);
      }
    }
    this.player.tick(dtMs, moving, moving && this.keys.has(SPRINT_KEY) ? SPRINT : 1);
    this.player.setPosition(this.px, this.py);
    this.checkDoorway();
    this.updateGuide(dtMs);
    this.updateStation();
    this.updateShop();
    this.updateScreen();
    // Walking aims in front of you again (until the mouse moves).
    if (moving && this.pointerTile) {
      this.pointerTile = null;
      this.ghostKey = '';
    }
    this.updateGhost();

    // Throttled position broadcast (sends the resting position too, since the
    // changed-check stays true until the latest pose is acknowledged).
    this.sendAccumMs += dtMs;
    // Running only counts while actually moving.
    const sprinting = moving && this.keys.has(SPRINT_KEY);
    const changed =
      this.px !== this.sentX ||
      this.py !== this.sentY ||
      this.player.dir !== this.sentDir ||
      sprinting !== this.sentSprint;
    if (changed && this.sendAccumMs >= MOVE_SEND_MS) {
      this.sendAccumMs = 0;
      this.sentX = this.px;
      this.sentY = this.py;
      this.sentDir = this.player.dir;
      this.sentSprint = sprinting;
      // Whole pixels: sub-pixel jitter isn't worth a network message.
      this.onMove?.(Math.round(this.px), Math.round(this.py), this.player.dir, sprinting);
    }

    // Peers: replayed a little in the past at a steady speed, by when the
    // server received each move — batched arrivals would make them surge.
    const playback = this.peerClock.playbackTime(performance.now());
    for (const peer of this.peers.values()) {
      const pose = peer.track.at(playback);
      peer.x = pose.x;
      peer.y = pose.y;
      peer.avatar.dir = pose.dir;
      peer.avatar.tick(dtMs, pose.moving, pose.pace);
      peer.avatar.setPosition(peer.x, peer.y);
    }

    this.drawMesh(dtMs);
    this.openDoors();
    this.placeSelectionToolbar();

    // A home refits when the window (or the panel beside it) changes size.
    if (this.map.kind === 'home' && this.sckrScene()) {
      const zoom = this.sckrZoom();
      if (Math.abs(zoom - this.zoom) > 0.001) {
        this.setZoom(zoom);
        // Snap the furniture to the new zoom's pixels.
        this.drawLayout();
      }
    }
    this.world.position.set(
      cameraOffset(
        this.app.screen.width - this.inset.right,
        this.map.w * TILE * this.zoom,
        this.px * this.zoom,
      ),
      // The square shows a row above its top edge: the neighbors standing at
      // their gates (above their names, on the top row) would be cut off.
      cameraOffset(
        this.app.screen.height - this.inset.bottom,
        this.map.h * TILE * this.zoom + this.topRoom(),
        this.py * this.zoom + this.topRoom(),
      ) + this.topRoom(),
    );
  };

  private checkDoorway(): void {
    const tx = Math.floor(this.px / TILE);
    const ty = Math.floor(this.py / TILE);
    const sp = TOWN_SQUARE_LAYOUT.signpost;
    const onPost = this.map.kind === 'square' && this.hasMoreGates && tx === sp.x && ty === sp.y;
    if (onPost !== this.onSignpostTile) {
      this.onSignpostTile = onPost;
      this.onSignpost?.(onPost);
    }
    const onEdge = townBoardingAt(this.map.kind, tx, ty);
    if (onEdge !== this.platformEdgeTile) {
      this.platformEdgeTile = onEdge;
      this.onPlatformEdge?.(onEdge);
    }

    const door = townDoorwayAtTile(this.map.kind, tx, ty);
    if (!door) {
      this.doorArmed = true;
      this.lastSafe = { x: this.px, y: this.py };
      return;
    }
    if (!this.doorArmed || this.atDoor) return;
    this.atDoor = true;
    this.keys.clear();
    this.onDoorway?.(door);
  }

  private updateNearby(): void {
    const { joinRadius, leaveRadius } = TOWN_PROXIMITY;
    for (const [did, p] of this.peers) {
      const d = Math.hypot(p.x - this.px, p.y - this.py);
      if (d < joinRadius) this.nearby.add(did);
      else if (d > leaveRadius) this.nearby.delete(did);
    }
    for (const did of this.nearby) if (!this.peers.has(did)) this.nearby.delete(did);
  }

  /**
   * Two layers: a soft white aura linking you to anyone nearby you aren't in a
   * voice room with, and the colorful mesh (rings, threads, speaking pulse)
   * for everyone you are connected to.
   */
  private drawMesh(dtMs: number): void {
    const g = this.mesh;
    this.updateNearby();
    const linked = new Set(this.cluster.length >= 2 ? this.cluster : []);
    const unlinked = [...this.nearby].filter((did) => !linked.has(did));
    if (unlinked.length !== this.nearbyUnlinked) {
      this.nearbyUnlinked = unlinked.length;
      this.onNearbyUnlinkedChange?.(unlinked.length);
    }

    const points: Array<{ x: number; y: number; speaking: boolean }> = [];
    for (const did of linked) {
      const pos = this.positionOf(did);
      if (pos)
        points.push({
          x: pos.x,
          y: pos.y - this.player.spriteHeight / 2,
          speaking: this.speaking.has(did),
        });
    }
    if (points.length < 2 && unlinked.length === 0) {
      // Clearing rebuilds the Graphics context — skip it on idle frames.
      if (this.meshDrawn) g.clear();
      this.meshDrawn = false;
      return;
    }
    g.clear();
    this.meshDrawn = true;

    this.meshClock += dtMs;
    const pulse = 0.5 + 0.5 * Math.sin(this.meshClock / 420);

    // Soft proximity aura: you + each nearby-but-not-connected avatar.
    if (unlinked.length > 0) {
      const self = { x: this.px, y: this.py - this.player.spriteHeight / 2 };
      const near = unlinked.flatMap((did) => {
        const pos = this.positionOf(did);
        return pos ? [{ x: pos.x, y: pos.y - this.player.spriteHeight / 2 }] : [];
      });
      for (const p of near) {
        g.moveTo(self.x, self.y)
          .lineTo(p.x, p.y)
          .stroke({ width: 1, color: NEAR_COLOR, alpha: 0.35 + 0.15 * pulse });
      }
      const selfLinked = linked.has(this.selfDid);
      for (const p of selfLinked ? near : [self, ...near]) {
        g.circle(p.x, p.y, AURA_R).fill({ color: NEAR_COLOR, alpha: 0.18 });
        g.circle(p.x, p.y, AURA_R).stroke({ width: 1, color: NEAR_COLOR, alpha: 0.7 });
      }
    }
    if (points.length < 2) return;

    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const a = points[i];
        const b = points[j];
        if (!a || !b) continue;
        const live = a.speaking || b.speaking;
        g.moveTo(a.x, a.y)
          .lineTo(b.x, b.y)
          .stroke({
            width: live ? 2 : 1.5,
            color: live ? AURA_SPEAKING : AURA_COLOR,
            alpha: live ? 0.95 : 0.55 + 0.2 * pulse,
          });
      }
    }
    for (const p of points) {
      const r = AURA_R + (p.speaking ? 2 + 2 * pulse : pulse);
      g.circle(p.x, p.y, r).fill({ color: AURA_COLOR, alpha: p.speaking ? 0.38 : 0.26 });
      g.circle(p.x, p.y, r).stroke({
        width: 1.5,
        color: p.speaking ? AURA_SPEAKING : AURA_COLOR,
        alpha: p.speaking ? 1 : 0.85,
      });
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.onBuildChange = undefined;
    this.endBuild();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    if (this.ready) {
      this.app.canvas.removeEventListener('pointerleave', this.onCanvasPointerLeave);
      this.app.canvas.removeEventListener('contextmenu', this.onCanvasContextMenu);
    }
    if (this.ready) this.app.ticker.remove(this.tick);
    // Free GPU memory — these base textures are shared by frame sub-textures
    // and are not released by app.destroy({ texture: false }). Before the
    // app: destroying a texture source notifies the renderer's GC, which
    // app.destroy nulls ("Cannot read properties of null (reading 'gc')").
    this.art?.destroy();
    this.art = null;
    this.pack?.destroy();
    this.pack = null;
    for (const t of this.frameTextures) t.destroy();
    this.frameTextures = [];
    for (const t of this.frameCrops) t.destroy(false);
    this.frameCrops = [];
    for (const t of this.theaterThumbs.values()) t.tex?.destroy(true);
    this.theaterThumbs.clear();
    this.screenTexture?.destroy(true);
    this.screenTexture = null;
    this.screenShown = null;
    this.markTexture?.destroy(true);
    this.markTexture = null;
    for (const ac of this.displayLoading.values()) ac.abort();
    this.displayLoading.clear();
    for (const t of this.displayArt.values()) t.destroy(true);
    this.displayArt.clear();
    for (const t of this.ownedTextures) t.destroy(true);
    this.ownedTextures = [];
    this.fallbackTex?.destroy(true);
    this.fallbackTex = null;
    if (this.ready) {
      this.app.destroy({ removeView: true }, { children: true, texture: false });
    }
  }
}
