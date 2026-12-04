import {
  TOWN_COLLECTION_COLLECTION,
  TOWN_COLLECTION_RKEY,
  townCollection,
} from '@protoimsg/shared';
import type { Sql } from '../db/client.js';
import { createLogger } from '../logger.js';
import { fetchRepoRecord, recordTime } from './layouts.js';
import { getTownCollection, upsertTownCollection } from './queries.js';

const log = createLogger('town-collections');

/**
 * What people have collected in the districts' shops
 * (`app.protoimsg.town.collection` records, item ids only), cached so a
 * layout can be checked synchronously: an item shows in someone's home or
 * yard only while their collection has it. The record in their repo is the
 * truth; Postgres indexes it (from Jetstream, or straight from the PDS when
 * they save).
 */
export interface TownCollections {
  /** What `owner` has collected; null while it loads (it starts loading). */
  owned(owner: string): ReadonlySet<string> | null;
  /** Make sure `owner`'s collection is cached. */
  load(owner: string): Promise<void>;
  /** A record arrived (firehose): check, index, cache. `null` = deleted. */
  apply(owner: string, record: unknown, cid: string | null): Promise<void>;
  /** The owner just saved: read their record from their own PDS now. */
  refresh(owner: string): Promise<void>;
  /** Called after a cached collection changes (their spaces redraw). */
  onChange?: (owner: string) => void;
}

const EMPTY: ReadonlySet<string> = new Set();

/** Nobody has collected anything (tests, no database). */
export function emptyTownCollections(): TownCollections {
  return {
    owned: () => EMPTY,
    load: () => Promise.resolve(),
    apply: () => Promise.resolve(),
    refresh: () => Promise.resolve(),
  };
}

const MAX_CACHED = 5000;

export type CollectionFetcher = (
  owner: string,
) => Promise<{ record: unknown; cid: string | null } | null>;

// A full collection (400 items, each with its shop and when) runs past a
// layout's cap: room for it, still bounded.
const MAX_COLLECTION_BYTES = 192 * 1024;
/** After a failed load, wait this long before asking the database again. */
const RETRY_LOAD_MS = 30_000;

const fetchCollectionRecord: CollectionFetcher = (owner) =>
  fetchRepoRecord(owner, TOWN_COLLECTION_COLLECTION, TOWN_COLLECTION_RKEY, MAX_COLLECTION_BYTES);

export class IndexedTownCollections implements TownCollections {
  /** What each owner has (of the packs this server knows), and when it was written. */
  private cache = new Map<string, { items: ReadonlySet<string>; at: number }>();
  private loading = new Map<string, Promise<void>>();
  /** Owners whose load just failed: not asked again until then (the database is struggling). */
  private failedUntil = new Map<string, number>();
  /** Refreshes per owner: one in flight, plus at most one more after it. */
  private refreshing = new Map<string, { again: boolean; done: Promise<void> }>();
  onChange?: (owner: string) => void;

  constructor(
    private sql: Sql,
    private fetchRecord: CollectionFetcher = fetchCollectionRecord,
  ) {}

  owned(owner: string): ReadonlySet<string> | null {
    const hit = this.cache.get(owner);
    if (hit) {
      // In use: to the back of the line, so it's the last to go.
      this.cache.delete(owner);
      this.cache.set(owner, hit);
      return hit.items;
    }
    if ((this.failedUntil.get(owner) ?? 0) > Date.now()) return null;
    if (!this.loading.has(owner)) {
      void this.load(owner).then(() => {
        if (this.cache.get(owner)?.items.size) this.onChange?.(owner);
      });
    }
    return null;
  }

  load(owner: string): Promise<void> {
    if (this.cache.has(owner)) return Promise.resolve();
    const running = this.loading.get(owner);
    if (running) return running;
    const done = (async () => {
      try {
        const stored = await getTownCollection(this.sql, owner);
        // A save landed while we read: it's newer than what we read.
        if (this.cache.has(owner)) return;
        // Only the packs this server knows show (ids of others stay stored).
        this.remember(owner, new Set(townCollection({ items: stored ?? [] })), 0);
        this.failedUntil.delete(owner);
      } catch (err) {
        this.failedUntil.set(owner, Date.now() + RETRY_LOAD_MS);
        log.error({ err, owner }, 'Could not load a town collection; showing none of it');
      } finally {
        this.loading.delete(owner);
      }
    })();
    this.loading.set(owner, done);
    return done;
  }

  async apply(owner: string, record: unknown, cid: string | null): Promise<void> {
    // Deleted: kept as an empty collection as of now, so a late replay of an
    // older record can't bring it back (the newer-wins check needs a row).
    const items = record === null ? [] : townCollection(record, false);
    const updatedAt = record === null ? new Date() : recordTime(record);
    // Every well-formed id is stored, whatever packs this server knows:
    // which show is decided on the way out (a pack may arrive later).
    const stored = await upsertTownCollection(this.sql, { did: owner, items, cid, updatedAt });
    // Older than what's stored (a late firehose event): keep the newer one.
    if (!stored) return;
    this.update(owner, new Set(townCollection({ items })), updatedAt.getTime());
  }

  /**
   * Saves come in bursts: one read of the owner's PDS at a time, and one
   * trailing read so the last save is always seen.
   */
  refresh(owner: string): Promise<void> {
    const running = this.refreshing.get(owner);
    if (running) {
      running.again = true;
      return running.done;
    }
    const entry = { again: false, done: Promise.resolve() };
    const again = (): boolean => entry.again;
    entry.done = (async () => {
      try {
        do {
          entry.again = false;
          const fetched = await this.fetchRecord(owner);
          await this.apply(owner, fetched ? fetched.record : null, fetched?.cid ?? null);
        } while (again());
      } finally {
        this.refreshing.delete(owner);
      }
    })();
    this.refreshing.set(owner, entry);
    return entry.done;
  }

  private update(owner: string, items: ReadonlySet<string>, at: number): void {
    // Two writes finishing out of order: the newer one stays.
    if ((this.cache.get(owner)?.at ?? -Infinity) > at) return;
    this.remember(owner, items, at);
    this.onChange?.(owner);
  }

  private remember(owner: string, items: ReadonlySet<string>, at: number): void {
    this.cache.delete(owner);
    this.cache.set(owner, { items, at });
    if (this.cache.size > MAX_CACHED) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
  }
}
