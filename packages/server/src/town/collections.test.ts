import { beforeEach, describe, it, expect, vi } from 'vitest';
import { TOWN_COLLECTION_MAX, TOWN_ITEM_YARD, registerTownPack } from '@protoimsg/shared';
import type { Sql } from '../db/client.js';
import { IndexedTownCollections } from './collections.js';

const A = 'did:plc:a';

const table = new Map<string, { items: string[]; at: number }>();
let readGate: Promise<void> | null = null;

vi.mock('./queries.js', () => ({
  getTownCollection: async (_sql: unknown, did: string) => {
    const row = table.get(did);
    if (readGate) await readGate;
    return row ? row.items : null;
  },
  upsertTownCollection: (_sql: unknown, i: { did: string; items: string[]; updatedAt: Date }) => {
    const row = table.get(i.did);
    if (row && row.at > i.updatedAt.getTime()) return Promise.resolve(false);
    table.set(i.did, { items: i.items, at: i.updatedAt.getTime() });
    return Promise.resolve(true);
  },
  deleteTownCollection: (_sql: unknown, did: string) => {
    table.delete(did);
    return Promise.resolve();
  },
}));

registerTownPack({
  pack: 'testPack',
  pages: [],
  items: Object.fromEntries(
    Array.from({ length: 450 }, (_, i) => [
      `1-${String(i % 16)}-${String(Math.floor(i / 16))}`,
      [0, 0, 0, 10, 10, 1, 1, TOWN_ITEM_YARD, 'garden'],
    ]),
  ),
});

const sql = {} as Sql;
const record = (items: string[], updatedAt: string) => ({
  items: items.map((id) => ({ id, addedAt: updatedAt })),
  updatedAt,
});

describe('IndexedTownCollections', () => {
  beforeEach(() => {
    table.clear();
    readGate = null;
  });

  it('shows known items only, once each, and stores every well-formed one', async () => {
    const c = new IndexedTownCollections(sql, () => Promise.resolve(null));
    await c.apply(
      A,
      record(
        ['testPack/1-0-0', 'testPack/1-0-0', 'nope/1-0-0', 'couch', 'testPack/1-1-0'],
        '2026-12-03T10:00:00Z',
      ),
      'cid',
    );
    // Shown: what this server knows. Stored: every well-formed id (a pack
    // may arrive later), never junk.
    expect([...(c.owned(A) ?? [])]).toEqual(['testPack/1-0-0', 'testPack/1-1-0']);
    expect(table.get(A)?.items).toEqual(['testPack/1-0-0', 'nope/1-0-0', 'testPack/1-1-0']);
  });

  it('never keeps more than the most a collection may hold', async () => {
    const c = new IndexedTownCollections(sql, () => Promise.resolve(null));
    const all = Array.from(
      { length: 450 },
      (_, i) => `testPack/1-${String(i % 16)}-${String(Math.floor(i / 16))}`,
    );
    await c.apply(A, record(all, '2026-12-03T10:00:00Z'), 'cid');
    expect(c.owned(A)?.size).toBe(TOWN_COLLECTION_MAX);
  });

  it('never lets an older record replace a newer one', async () => {
    const c = new IndexedTownCollections(sql, () => Promise.resolve(null));
    await c.apply(A, record(['testPack/1-0-0'], '2026-12-03T10:00:02Z'), 'b');
    await c.apply(A, record(['testPack/1-1-0'], '2026-12-03T10:00:01Z'), 'a');
    expect([...(c.owned(A) ?? [])]).toEqual(['testPack/1-0-0']);
  });

  it('a late replay of an older record never brings back a deleted collection', async () => {
    const c = new IndexedTownCollections(sql, () => Promise.resolve(null));
    await c.apply(A, record(['testPack/1-0-0'], '2026-12-03T10:00:00Z'), 'cid');
    await c.apply(A, null, null);
    await c.apply(A, record(['testPack/1-0-0'], '2026-12-03T10:00:00Z'), 'cid');
    expect(c.owned(A)?.size).toBe(0);
  });

  it('empties when the record is deleted, and says so', async () => {
    const c = new IndexedTownCollections(sql, () => Promise.resolve(null));
    const changed = vi.fn();
    c.onChange = changed;
    await c.apply(A, record(['testPack/1-0-0'], '2026-12-03T10:00:00Z'), 'cid');
    await c.apply(A, null, null);
    expect(c.owned(A)?.size).toBe(0);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('loads on first ask (null meanwhile), and says when something arrived', async () => {
    table.set(A, { items: ['testPack/1-0-0'], at: 0 });
    const c = new IndexedTownCollections(sql, () => Promise.resolve(null));
    const changed = vi.fn();
    c.onChange = changed;
    expect(c.owned(A)).toBeNull();
    await vi.waitFor(() => {
      expect(changed).toHaveBeenCalledWith(A);
    });
    expect(c.owned(A)?.has('testPack/1-0-0')).toBe(true);
  });

  it("doesn't let a slow load undo a save that landed meanwhile", async () => {
    table.set(A, { items: ['testPack/1-0-0'], at: 0 });
    let open: () => void = () => {};
    readGate = new Promise<void>((r) => (open = r));
    const c = new IndexedTownCollections(sql, () => Promise.resolve(null));
    const loading = c.load(A);
    await c.apply(A, record(['testPack/1-1-0'], '2026-12-03T10:00:00Z'), null);
    open();
    await loading;
    expect([...(c.owned(A) ?? [])]).toEqual(['testPack/1-1-0']);
  });

  it('reads the PDS once at a time, and once more for a save mid-read', async () => {
    let release: () => void = () => {};
    let calls = 0;
    const c = new IndexedTownCollections(sql, async () => {
      calls++;
      if (calls === 1) await new Promise<void>((r) => (release = r));
      return {
        record: record([`testPack/1-${String(calls)}-0`], `2026-12-03T10:00:0${String(calls)}Z`),
        cid: null,
      };
    });
    const first = c.refresh(A);
    void c.refresh(A);
    void c.refresh(A);
    release();
    await first;
    expect(calls).toBe(2);
    expect([...(c.owned(A) ?? [])]).toEqual(['testPack/1-2-0']);
  });
});
