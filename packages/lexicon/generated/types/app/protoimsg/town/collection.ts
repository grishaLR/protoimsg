/**
 * GENERATED CODE - DO NOT MODIFY
 */
import { ValidationResult, BlobRef } from '@atproto/lexicon';
import { isObj, hasProp } from '../../../../util';
import { lexicons } from '../../../../lexicons';
import { CID } from 'multiformats/cid';

export interface Record {
  /** Collected items, oldest first (at most 400). */
  items: Item[];
  updatedAt: string;
  [k: string]: unknown;
}

export function isRecord(v: unknown): v is Record {
  return (
    isObj(v) &&
    hasProp(v, '$type') &&
    (v.$type === 'app.protoimsg.town.collection#main' ||
      v.$type === 'app.protoimsg.town.collection')
  );
}

export function validateRecord(v: unknown): ValidationResult {
  return lexicons.validate('app.protoimsg.town.collection#main', v);
}

/** One collected item. */
export interface Item {
  /** The item's id in the app's catalog: '<pack>/<item>' (e.g. 'georgianRow/2-4-7'). */
  id: string;
  /** The shop it came from (e.g. 'oldTown.decor'). */
  from?: string;
  addedAt?: string;
  [k: string]: unknown;
}

export function isItem(v: unknown): v is Item {
  return isObj(v) && hasProp(v, '$type') && v.$type === 'app.protoimsg.town.collection#item';
}

export function validateItem(v: unknown): ValidationResult {
  return lexicons.validate('app.protoimsg.town.collection#item', v);
}
