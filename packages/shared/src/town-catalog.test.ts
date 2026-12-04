import { describe, expect, it } from 'vitest';
import {
  TOWN_COLLECTION_MAX,
  TOWN_ITEM_HOME,
  TOWN_ITEM_SOLID,
  TOWN_ITEM_YARD,
  isTownItemId,
  registerTownPack,
  townCollection,
  townItem,
  townItemPack,
} from './town-catalog.js';
import { townBuiltin, validateTownLayout } from './town-build.js';

registerTownPack({
  pack: 'testPack',
  pages: ['testPack.0.abc.webp'],
  items: {
    '1-2-3': [0, 0, 0, 40, 60, 1, 1, TOWN_ITEM_SOLID | TOWN_ITEM_YARD, 'garden'],
    '1-4-3': [0, 40, 0, 96, 48, 2, 1, TOWN_ITEM_SOLID | TOWN_ITEM_HOME, 'furniture'],
    '2-0-0': [0, 0, 60, 96, 96, 2, 2, TOWN_ITEM_YARD | 2, 'paving'],
    '2-9-9': [0, 0, 0, 10, 10, 1, 1, TOWN_ITEM_YARD, 'nonsense'],
  },
});

describe('item ids', () => {
  it('tell a collected item from a starter piece', () => {
    expect(isTownItemId('testPack/1-2-3')).toBe(true);
    expect(isTownItemId('couch')).toBe(false);
    expect(isTownItemId('testPack/../x')).toBe(false);
    expect(isTownItemId('a/1-2')).toBe(false);
    expect(townItemPack('georgianRow/12-0-15')).toBe('georgianRow');
    expect(townItemPack('couch')).toBeNull();
  });
});

describe('registered items', () => {
  it('know their footprint, where they go and what they are', () => {
    expect(townItem('testPack/1-4-3')).toMatchObject({
      w: 2,
      h: 1,
      solid: true,
      spaces: ['home'],
      rotates: false,
      category: 'furniture',
    });
    expect(townItem('testPack/2-0-0')).toMatchObject({ solid: false, spaces: ['yard'] });
    expect(townItem('testPack/2-9-9')?.category).toBe('decor');
    expect(townBuiltin('testPack/1-2-3')?.spaces).toEqual(['yard']);
    expect(townItem('testPack/7-7-7')).toBeNull();
    expect(townItem('otherPack/1-2-3')).toBeNull();
  });
});

describe('a collection record', () => {
  it('keeps known item ids once each', () => {
    expect(
      townCollection({
        items: [
          { id: 'testPack/1-2-3' },
          'testPack/1-4-3',
          { id: 'testPack/1-2-3' },
          { id: 'couch' },
          { id: 'testPack/7-7-7' },
          { id: 42 },
          null,
        ],
      }),
    ).toEqual(['testPack/1-2-3', 'testPack/1-4-3']);
  });

  it('can keep ids of packs not loaded yet', () => {
    expect(townCollection({ items: ['otherPack/1-2-3'] }, false)).toEqual(['otherPack/1-2-3']);
  });

  it('holds at most the maximum', () => {
    const items = Array.from(
      { length: TOWN_COLLECTION_MAX + 20 },
      (_, i) => `p/1-${String(i % 99)}-${String(Math.floor(i / 99))}`,
    );
    expect(townCollection({ items }, false)).toHaveLength(TOWN_COLLECTION_MAX);
  });

  it('is empty when malformed', () => {
    expect(townCollection(null)).toEqual([]);
    expect(townCollection({ items: 'nope' })).toEqual([]);
  });
});

describe('placing collected items', () => {
  const bench = { builtin: 'testPack/1-2-3', x: 5, y: 5 };

  it('needs them in the owner’s collection', () => {
    expect(validateTownLayout('yard', [bench], 'did:plc:a')).toEqual([]);
    expect(validateTownLayout('yard', [bench], 'did:plc:a', new Set())).toEqual([]);
    expect(validateTownLayout('yard', [bench], 'did:plc:a', new Set([bench.builtin]))).toEqual([
      bench,
    ]);
  });

  it('only where they go', () => {
    const owned = new Set([bench.builtin]);
    expect(validateTownLayout('home', [{ ...bench, x: 3, y: 4 }], 'did:plc:a', owned)).toEqual([]);
  });

  it('never turned', () => {
    const owned = new Set([bench.builtin]);
    expect(validateTownLayout('yard', [{ ...bench, rotation: 1 }], 'did:plc:a', owned)).toEqual([
      bench,
    ]);
  });
});
