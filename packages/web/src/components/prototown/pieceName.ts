import type { TFunction } from 'i18next';
import { isTownItemId, townItem, type TownBuiltinId } from '@protoimsg/shared';

/**
 * What a piece is called: a starter piece by its own name; a collected item
 * by its kind (a lamp, a garden ornament), as the shops shelve it.
 */
export function pieceName(t: TFunction, id: string): string {
  if (isTownItemId(id)) return t(`town.collect.kinds.${townItem(id)?.category ?? 'decor'}`);
  return t(`town.build.items.${id as TownBuiltinId}`);
}
