import { describe, expect, it } from 'vitest';
import {
  TOWN_COLLECTION_MAX,
  TOWN_ITEM_HOME,
  TOWN_ITEM_SOLID,
  TOWN_ITEM_YARD,
  TOWN_ITEM_WALL,
  TOWN_ITEM_TABLETOP,
  TOWN_ITEM_SURFACE,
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

registerTownPack({
  pack: 'decorPack',
  pages: [],
  items: {
    // A tapestry for the back wall, a globe for a table, a console table.
    '1-0-0': [0, 0, 0, 92, 96, 2, 2, TOWN_ITEM_HOME | TOWN_ITEM_WALL, 'decor'],
    // A window box: on the back wall indoors, or under a window outside.
    '1-6-0': [0, 0, 0, 90, 40, 2, 1, TOWN_ITEM_HOME | TOWN_ITEM_YARD | TOWN_ITEM_WALL, 'plants'],
    '1-2-0': [
      0,
      0,
      0,
      30,
      40,
      1,
      1,
      TOWN_ITEM_SOLID | TOWN_ITEM_HOME | TOWN_ITEM_TABLETOP,
      'decor',
    ],
    '1-4-0': [
      0,
      0,
      0,
      96,
      60,
      2,
      1,
      TOWN_ITEM_SOLID | TOWN_ITEM_HOME | TOWN_ITEM_SURFACE,
      'furniture',
    ],
  },
});

describe('wall and tabletop items', () => {
  const tapestry = 'decorPack/1-0-0';
  const globe = 'decorPack/1-2-0';
  const console_ = 'decorPack/1-4-0';
  const owned = new Set([tapestry, globe, console_]);

  it('hang on the back wall only, one thing a tile', () => {
    expect(townItem(tapestry)).toMatchObject({ mount: 'wall', solid: false, spaces: ['home'] });
    // Hung pieces face the room: never mirrored.
    expect(townItem(tapestry)?.mirrors).toBe(false);
    expect(
      validateTownLayout(
        'home',
        [{ builtin: tapestry, x: 3, y: 0, rotation: 2 }],
        'did:plc:a',
        owned,
      ),
    ).toEqual([{ builtin: tapestry, x: 3, y: 0 }]);
    const hung = { builtin: tapestry, x: 3, y: 0 };
    expect(validateTownLayout('home', [hung], 'did:plc:a', owned)).toEqual([hung]);
    // Off the wall, or overlapping another.
    expect(validateTownLayout('home', [{ ...hung, y: 4 }], 'did:plc:a', owned)).toEqual([]);
    expect(validateTownLayout('home', [{ ...hung, x: 0 }], 'did:plc:a', owned)).toEqual([]);
    expect(validateTownLayout('home', [hung, { ...hung, x: 4 }], 'did:plc:a', owned)).toEqual([
      hung,
    ]);
  });

  it('stand on a surface or the floor, never on other furniture', () => {
    expect(townItem(globe)).toMatchObject({ mount: 'table', solid: false, w: 1, h: 1 });
    const table = { builtin: console_, x: 3, y: 4 };
    const onIt = { builtin: globe, x: 4, y: 4 };
    expect(validateTownLayout('home', [table, onIt], 'did:plc:a', owned)).toEqual([table, onIt]);
    // Listed before its surface: still fine (checked once every surface is in).
    expect(validateTownLayout('home', [onIt, table], 'did:plc:a', owned)).toEqual([onIt, table]);
    // On the floor.
    expect(validateTownLayout('home', [{ ...onIt, y: 6 }], 'did:plc:a', owned)).toHaveLength(1);
    // On an armchair (not a surface): no.
    const chair = { builtin: 'armchair', x: 6, y: 6 };
    expect(
      validateTownLayout('home', [chair, { builtin: globe, x: 6, y: 6 }], 'did:plc:a', owned),
    ).toEqual([chair]);
    // Two on one tile: the first.
    expect(validateTownLayout('home', [table, onIt, { ...onIt }], 'did:plc:a', owned)).toEqual([
      table,
      onIt,
    ]);
  });

  it('starter counters and tables are surfaces', () => {
    const counter = { builtin: 'kitchenCounter', x: 3, y: 4 };
    expect(
      validateTownLayout('home', [counter, { builtin: globe, x: 3, y: 4 }], 'did:plc:a', owned),
    ).toHaveLength(2);
  });
});

describe('the house front and mirroring', () => {
  const box = 'decorPack/1-6-0';
  const owned = new Set([box, 'decorPack/1-4-0']);

  it('hangs on the house front in the yard, never over its door', () => {
    expect(townItem(box)?.spaces).toEqual(['home', 'yard']);
    // The house is 8×4 at (12, 8); its door is at (15–16, 11).
    const under = { builtin: box, x: 12, y: 10 };
    expect(validateTownLayout('yard', [under], 'did:plc:a', owned)).toEqual([under]);
    expect(
      validateTownLayout('yard', [{ builtin: box, x: 15, y: 11 }], 'did:plc:a', owned),
    ).toEqual([]);
    expect(validateTownLayout('yard', [{ builtin: box, x: 5, y: 5 }], 'did:plc:a', owned)).toEqual(
      [],
    );
  });

  it('mirrors collected items (kept as rotation 2); other turns are dropped', () => {
    const table = { builtin: 'decorPack/1-4-0', x: 3, y: 4 };
    expect(validateTownLayout('home', [{ ...table, rotation: 2 }], 'did:plc:a', owned)).toEqual([
      { ...table, rotation: 2 },
    ]);
    expect(validateTownLayout('home', [{ ...table, rotation: 1 }], 'did:plc:a', owned)).toEqual([
      table,
    ]);
  });
});
