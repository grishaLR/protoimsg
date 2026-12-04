// The Decorator's catalog: which shelf each piece sits on. Every piece the
// builder offers needs a category here (the Record makes a new one fail to
// typecheck until it has one), so adding a pack means adding entries, not UI.

import { isTownItemId } from '@protoimsg/shared';
import type { TownBuiltinId } from '@protoimsg/shared';

/** The Decorator's tabs, in order. */
export const DECOR_CATEGORIES = [
  'collected',
  'living',
  'kitchen',
  'bedroom',
  'bath',
  'plants',
  'storage',
  'outdoor',
  'floors',
  'structure',
] as const;

export type DecorCategory = (typeof DECOR_CATEGORIES)[number];

/** A piece's shelf: what you've collected in the shops has a shelf of its own. */
export function decorShelf(id: string): DecorCategory {
  return isTownItemId(id) ? 'collected' : DECOR_CATEGORY[id as TownBuiltinId];
}

export const DECOR_CATEGORY: Record<TownBuiltinId, Exclude<DecorCategory, 'collected'>> = {
  // Living room
  couch: 'living',
  armchair: 'living',
  table: 'living',
  rug: 'living',
  readingChair: 'living',
  floorLamp: 'living',
  fireplace: 'living',
  // Kitchen and dining
  kitchenCounter: 'kitchen',
  stove: 'kitchen',
  fridge: 'kitchen',
  kitchenSink: 'kitchen',
  kitchenIsland: 'kitchen',
  diningTable: 'kitchen',
  diningChair: 'kitchen',
  // Bedroom
  bed: 'bedroom',
  nightstand: 'bedroom',
  wardrobe: 'bedroom',
  // Bathroom
  bathtub: 'bath',
  toilet: 'bath',
  bathSink: 'bath',
  shower: 'bath',
  washer: 'bath',
  // Plants
  plant: 'plants',
  bigPlant: 'plants',
  pine: 'plants',
  bush: 'plants',
  flowerbed: 'plants',
  garden: 'plants',
  wildflowers: 'plants',
  pumpkins: 'plants',
  // Shelves and storage
  bookshelf: 'storage',
  tallBookcase: 'storage',
  chest: 'storage',
  barrel: 'storage',
  // Out in the yard
  boulder: 'outdoor',
  stone: 'outdoor',
  bench: 'outdoor',
  lamppost: 'outdoor',
  screen: 'outdoor',
  // The home itself
  floorOak: 'floors',
  floorParquet: 'floors',
  floorWalnut: 'floors',
  floorCherry: 'floors',
  floorBoards: 'floors',
  floorGrey: 'floors',
  floorChecker: 'floors',
  floorBath: 'floors',
  floorMosaic: 'floors',
  floorMarble: 'floors',
  floorStone: 'floors',
  wall: 'structure',
  door: 'structure',
};

/** The piece each shelf's button shows (its first piece if this one isn't offered here). */
export const DECOR_SHELF_ICON: Record<Exclude<DecorCategory, 'collected'>, TownBuiltinId> = {
  living: 'couch',
  kitchen: 'stove',
  bedroom: 'bed',
  bath: 'bathtub',
  plants: 'plant',
  storage: 'bookshelf',
  outdoor: 'bench',
  floors: 'floorParquet',
  structure: 'door',
};
