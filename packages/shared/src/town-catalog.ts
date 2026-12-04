// The things people collect in the districts' shops and place in their home
// or yard. Each comes from an art pack, and its id says which: `<pack>/<item>`
// (`georgianRow/2-4-7`). A pack's items are registered when its manifest
// is read: by the server for every pack, by a browser only for the packs it
// needs (a shop it's in, a home it's visiting, its owner's own collection).
//
// What someone owns is an `app.protoimsg.town.collection` record in their
// repo: item ids only (never art). A layout may place a collected item only
// if its owner's collection has it.

import type { TownBuiltin } from './town-build.js';

export const TOWN_COLLECTION_COLLECTION = 'app.protoimsg.town.collection';
/** The record key of someone's collection (one per person). */
export const TOWN_COLLECTION_RKEY = 'self';

/** Most items a collection may hold. */
export const TOWN_COLLECTION_MAX = 400;
/** From here on, the shop and the builder say you're getting close. */
export const TOWN_COLLECTION_WARN = 350;

// A pack's folder name, then the item's sheet and the cell its middle is in.
const ITEM_ID = /^([a-zA-Z][a-zA-Z0-9-]{0,31})\/(\d{1,2}-\d{1,2}-\d{1,2})$/;

/** Whether `id` is a collected item's id (not a starter piece's). */
export function isTownItemId(id: string | undefined): boolean {
  return !!id && ITEM_ID.test(id);
}

/** The pack an item's art comes from (null: not an item id). */
export function townItemPack(id: string | undefined): string | null {
  return id ? (ITEM_ID.exec(id)?.[1] ?? null) : null;
}

/** Shop shelves: what kind of thing an item is. */
export const TOWN_ITEM_CATEGORIES = [
  'furniture',
  'lighting',
  'plants',
  'decor',
  'rugs',
  'garden',
  'fences',
  'paving',
] as const;
export type TownItemCategory = (typeof TOWN_ITEM_CATEGORIES)[number];

/**
 * One item as a pack's manifest lists it (the art's place on the pack's
 * sheet, then what the rules need): `[page, x, y, w, h, tilesW, tilesH, flags, category]`.
 * Flags: 1 solid, 2 lies flat, 4 goes indoors, 8 goes in the yard.
 */
export type TownItemEntry = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  string,
];

/** A pack's manifest: its sheet pages and its items. */
export interface TownPackManifest {
  pack: string;
  pages: readonly string[];
  items: Readonly<Record<string, TownItemEntry>>;
}

export const TOWN_ITEM_SOLID = 1;
export const TOWN_ITEM_FLAT = 2;
export const TOWN_ITEM_HOME = 4;
export const TOWN_ITEM_YARD = 8;
/** Hangs on the home's back wall. */
export const TOWN_ITEM_WALL = 16;
/** Small: stands on a surface (or the floor). */
export const TOWN_ITEM_TABLETOP = 32;
/** Its top takes tabletop items. */
export const TOWN_ITEM_SURFACE = 64;
/** Stands up, but you walk through it (an arch, an arbor, a pergola). */
export const TOWN_ITEM_THROUGH = 128;

const registry = new Map<string, TownBuiltin & { category: TownItemCategory }>();

function category(raw: string): TownItemCategory {
  return (TOWN_ITEM_CATEGORIES as readonly string[]).includes(raw)
    ? (raw as TownItemCategory)
    : 'decor';
}

/** What the rules need of an item: its footprint, whether it's solid, where it goes. */
export function townItemDef(entry: TownItemEntry): TownBuiltin & { category: TownItemCategory } {
  const [, , , , , w, h, flags, cat] = entry;
  const wall = (flags & TOWN_ITEM_WALL) !== 0;
  const table = !wall && (flags & TOWN_ITEM_TABLETOP) !== 0;
  const through = !wall && !table && (flags & TOWN_ITEM_THROUGH) !== 0;
  const spaces: ('home' | 'yard')[] = [];
  if (flags & TOWN_ITEM_HOME) spaces.push('home');
  // Hung in the yard: on the house's front.
  if (flags & TOWN_ITEM_YARD) spaces.push('yard');
  return {
    // Hung, it fits the back wall's two rows; on a table, one tile.
    w: table ? 1 : Math.max(1, Math.min(8, Math.trunc(w))),
    h: table ? 1 : Math.max(1, Math.min(wall ? 2 : 8, Math.trunc(h))),
    // Hung or on a table: never in your way.
    solid: !wall && !table && !through && (flags & TOWN_ITEM_SOLID) !== 0,
    spaces,
    // Drawn from above and in front: turned, it would lie on its side; it
    // mirrors instead (faces the other way). Hung pieces always face the
    // room, as the rpg.actor proposal has it (rotations 1).
    rotates: false,
    mirrors: !wall,
    category: category(cat),
    ...(wall ? { mount: 'wall' as const } : table ? { mount: 'table' as const } : {}),
    ...((flags & TOWN_ITEM_SURFACE) !== 0 ? { surface: true } : {}),
    ...(through ? { through: true } : {}),
  };
}

/** Learn a pack's items (from its manifest). */
export function registerTownPack(manifest: TownPackManifest): void {
  for (const [item, entry] of Object.entries(manifest.items)) {
    const id = `${manifest.pack}/${item}`;
    if (isTownItemId(id)) registry.set(id, townItemDef(entry));
  }
}

/** A collected item's rules, if its pack has been registered. */
export function townItem(
  id: string | undefined,
): (TownBuiltin & { category: TownItemCategory }) | null {
  return (id && registry.get(id)) || null;
}

/**
 * The item ids a collection record holds: known ids only once registered
 * (`known`), each once, at most `TOWN_COLLECTION_MAX`, in the order kept.
 * Records come from anyone's repo, so everything is checked.
 */
export function townCollection(record: unknown, known = true): string[] {
  const raw = (record as { items?: unknown } | null)?.items;
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (out.length >= TOWN_COLLECTION_MAX) break;
    const id = typeof entry === 'string' ? entry : (entry as { id?: unknown } | null)?.id;
    if (typeof id !== 'string' || seen.has(id) || !isTownItemId(id)) continue;
    if (known && !registry.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}
