/**
 * GENERATED CODE - DO NOT MODIFY
 */
import { ValidationResult, BlobRef } from '@atproto/lexicon';
import { isObj, hasProp } from '../../../../util';
import { lexicons } from '../../../../lexicons';
import { CID } from 'multiformats/cid';

export interface Record {
  /** Which space this layout furnishes. Matches the record key. */
  space: 'home' | 'yard' | (string & {});
  /** Objects placed in the space: furniture (at most 200), walls and doors (at most 150) and painted floor tiles (at most 450). */
  placements: Placement[];
  /** How the space looks: the house in the yard, or the rooms inside the home. Unknown or missing values show the default. */
  style?: 'suburb' | 'georgian' | 'villa' | 'cottage' | (string & {});
  updatedAt: string;
  /** Which version of the layout rules this record was saved under. 2: homes are open plan (a home saved before gets the new rooms' starter furniture once). 3: the front room is the living room (a bed there moves to the bedroom once). Missing means 1. */
  version?: number;
  [k: string]: unknown;
}

export function isRecord(v: unknown): v is Record {
  return (
    isObj(v) &&
    hasProp(v, '$type') &&
    (v.$type === 'app.protoimsg.town.layout#main' || v.$type === 'app.protoimsg.town.layout')
  );
}

export function validateRecord(v: unknown): ValidationResult {
  return lexicons.validate('app.protoimsg.town.layout#main', v);
}

/** One placed object. Set exactly one of `item` (an object you own) or `builtin` (a starter object every space has). */
export interface Placement {
  /** An equipment.rpg.item world object in the layout owner's own repo. */
  item?: string;
  /** A starter object id from the app's built-in catalog (e.g. 'couch', 'pine'). */
  builtin?:
    | 'bed'
    | 'nightstand'
    | 'couch'
    | 'armchair'
    | 'table'
    | 'bookshelf'
    | 'plant'
    | 'rug'
    | 'pine'
    | 'bush'
    | 'flowerbed'
    | 'bench'
    | 'lamppost'
    | 'pumpkins'
    | 'garden'
    | 'boulder'
    | 'stone'
    | 'chest'
    | 'barrel'
    | 'wildflowers'
    | 'wardrobe'
    | 'screen'
    | 'kitchenCounter'
    | 'stove'
    | 'fridge'
    | 'kitchenSink'
    | 'kitchenIsland'
    | 'diningTable'
    | 'diningChair'
    | 'bathtub'
    | 'toilet'
    | 'bathSink'
    | 'shower'
    | 'washer'
    | 'tallBookcase'
    | 'readingChair'
    | 'floorLamp'
    | 'fireplace'
    | 'bigPlant'
    | 'wall'
    | 'door'
    | 'floorOak'
    | 'floorParquet'
    | 'floorWalnut'
    | 'floorCherry'
    | 'floorBoards'
    | 'floorGrey'
    | 'floorChecker'
    | 'floorBath'
    | 'floorMosaic'
    | 'floorMarble'
    | 'floorStone'
    | (string & {});
  /** Tile column of the object's top-left footprint tile. */
  x: number;
  /** Tile row of the object's top-left footprint tile. */
  y: number;
  /** Facing: 0 down, 1 left, 2 right, 3 up (within what the object supports). */
  rotation: number;
  /** Wardrobes only: the layout owner's rpg.actor items shown on this piece, in order. */
  display?: Displayed[];
  [k: string]: unknown;
}

export function isPlacement(v: unknown): v is Placement {
  return isObj(v) && hasProp(v, '$type') && v.$type === 'app.protoimsg.town.layout#placement';
}

export function validatePlacement(v: unknown): ValidationResult {
  return lexicons.validate('app.protoimsg.town.layout#placement', v);
}

/** One item shown on a wardrobe. */
export interface Displayed {
  /** An equipment.rpg.item record in the layout owner's own repo. */
  item: string;
  /** How it shows: 'icon' (its icon; the default) or 'worn' (the front-facing frame of how it looks on a character). */
  look: 'icon' | 'worn' | (string & {});
  [k: string]: unknown;
}

export function isDisplayed(v: unknown): v is Displayed {
  return isObj(v) && hasProp(v, '$type') && v.$type === 'app.protoimsg.town.layout#displayed';
}

export function validateDisplayed(v: unknown): ValidationResult {
  return lexicons.validate('app.protoimsg.town.layout#displayed', v);
}
