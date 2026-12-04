import {
  TOWN_DEFAULT_LAYOUT,
  TOWN_DEFAULT_STYLE,
  TOWN_LAYOUT_COLLECTION,
  isTownItemId,
  townHouseStyle,
  validateTownLayout,
  upgradeTownLayout,
  townLayoutVersion,
  TOWN_LAYOUT_VERSION,
  type TownHouseStyle,
  type TownPlacement,
  type TownSpace,
} from '@protoimsg/shared';
import type { Sql } from '../db/client.js';
import { resolvePdsEndpoint } from '../auth/verify.js';
import { createLogger } from '../logger.js';
import { deleteTownLayout, getTownLayout, upsertTownLayout } from './queries.js';
import { emptyTownCollections, type TownCollections } from './collections.js';

const log = createLogger('town-layouts');

/**
 * Designed spaces (`app.protoimsg.town.layout` records), validated and cached
 * so a scene can be sent synchronously. The record in its owner's repo is
 * the truth; Postgres indexes it (from Jetstream, or straight from the PDS
 * when the owner saves) and this caches what's in use.
 */
export interface TownLayouts {
  /** What to show for `owner`'s space: their layout if known, else the default. */
  get(owner: string, space: TownSpace): TownPlacement[];
  /** How `owner`'s space looks (their chosen style, else the default). */
  styleOf(owner: string, space: TownSpace): TownHouseStyle;
  /** Make sure `owner`'s layout is cached before their space is shown. */
  load(owner: string, space: TownSpace): Promise<void>;
  /** A record arrived (firehose): validate, index, cache. `null` = deleted. */
  apply(owner: string, space: TownSpace, record: unknown, cid: string | null): Promise<void>;
  /** The owner just saved: read their record from their own PDS now. */
  refresh(owner: string, space: TownSpace): Promise<void>;
  /** The owner just saved their collection: read it from their PDS now. */
  refreshCollection(owner: string): Promise<void>;
  /** Called after a cached layout changes, so open scenes can redraw. */
  onChange?: (owner: string, space: TownSpace) => void;
}

/** Only defaults: every space looks the same (tests, no database). */
export function defaultTownLayouts(): TownLayouts {
  return {
    get: (_owner, space) => TOWN_DEFAULT_LAYOUT[space],
    styleOf: () => TOWN_DEFAULT_STYLE,
    load: () => Promise.resolve(),
    apply: () => Promise.resolve(),
    refresh: () => Promise.resolve(),
    refreshCollection: () => Promise.resolve(),
  };
}

const MAX_CACHED = 5000;
const FETCH_TIMEOUT_MS = 5000;
// A layout record is a few KB at most; never buffer a hostile PDS's stream.
const MAX_RECORD_BYTES = 64 * 1024;
// A record dated far ahead would block its owner's own later saves; trust
// the owner's clock only this far.
const MAX_CLOCK_SKEW_MS = 5 * 60_000;

/**
 * Stored and cached layouts keep every collected item that fits: whether
 * its owner still has it is asked when the layout is shown (their
 * collection may load later, or change). Taking pieces out never walls
 * anything off, so what's kept stays valid.
 */
const ANY_OWNED = { has: () => true };

/**
 * The placements `owner`'s record may hold in `space` (wrong space,
 * malformed → none), collected items included: see `ANY_OWNED`.
 */
export function placementsFromRecord(
  owner: string,
  space: TownSpace,
  record: unknown,
): TownPlacement[] {
  if (!record || typeof record !== 'object') return [];
  const r = record as {
    space?: unknown;
    placements?: unknown;
    version?: unknown;
    updatedAt?: unknown;
  };
  if (r.space !== space) return [];
  // A home saved before open plan gets the new rooms' starter furniture (once:
  // it's stored brought up to date, and the owner's next save is current).
  const placements = upgradeTownLayout(
    space,
    r.placements,
    townLayoutVersion(r.version),
    r.updatedAt,
  );
  return validateTownLayout(space, placements, owner, ANY_OWNED);
}

/** The style `owner`'s record chose for this space (unknown or none → the default). */
export function styleFromRecord(record: unknown): TownHouseStyle {
  return townHouseStyle((record as { style?: unknown } | null)?.style);
}

/** A space as cached: its validated placements and its style. */
interface CachedLayout {
  placements: TownPlacement[];
  style: TownHouseStyle;
}

/** When the owner says they saved it (clamped), for ordering writes. */
export function recordTime(record: unknown, now = Date.now()): Date {
  const raw = (record as { updatedAt?: unknown } | null)?.updatedAt;
  const t = typeof raw === 'string' ? Date.parse(raw) : NaN;
  return new Date(Number.isFinite(t) ? Math.min(t, now + MAX_CLOCK_SKEW_MS) : now);
}

export type LayoutFetcher = (
  owner: string,
  space: TownSpace,
) => Promise<{ record: unknown; cid: string | null } | null>;

export class IndexedTownLayouts implements TownLayouts {
  /** `${did}|${space}` → validated placements and style (null = never designed). */
  private cache = new Map<string, CachedLayout | null>();
  /** Keys being loaded in the background (someone was shown the default). */
  private loading = new Set<string>();
  /** Refreshes per key: one in flight, plus at most one more after it. */
  private refreshing = new Map<string, { again: boolean; done: Promise<void> }>();
  onChange?: (owner: string, space: TownSpace) => void;

  constructor(
    private sql: Sql,
    private fetchRecord: LayoutFetcher = fetchLayoutRecord,
    private collections: TownCollections = emptyTownCollections(),
  ) {
    // What someone has collected changed (or just loaded): their spaces redraw.
    collections.onChange = (owner) => {
      for (const space of ['home', 'yard'] as const) {
        if (this.cache.get(cacheKey(owner, space))) this.onChange?.(owner, space);
      }
    };
  }

  /**
   * What to show now. A space nobody has loaded (someone was moved into it
   * by the server, not by joining) shows the default while it loads, then
   * redraws through onChange.
   */
  get(owner: string, space: TownSpace): TownPlacement[] {
    const k = cacheKey(owner, space);
    if (!this.cache.has(k) && !this.loading.has(k)) {
      this.loading.add(k);
      void this.load(owner, space).finally(() => {
        this.loading.delete(k);
        if (this.cache.get(k)) this.onChange?.(owner, space);
      });
    }
    const placements = this.cache.get(k)?.placements;
    return placements ? this.owned(owner, placements) : TOWN_DEFAULT_LAYOUT[space];
  }

  /** A layout as it shows: collected items only while their owner has them. */
  private owned(owner: string, placements: TownPlacement[]): TownPlacement[] {
    if (!placements.some((p) => isTownItemId(p.builtin))) return placements;
    const has = this.collections.owned(owner);
    return placements.filter((p) => !isTownItemId(p.builtin) || !!has?.has(p.builtin ?? ''));
  }

  styleOf(owner: string, space: TownSpace): TownHouseStyle {
    return this.cache.get(cacheKey(owner, space))?.style ?? TOWN_DEFAULT_STYLE;
  }

  async load(owner: string, space: TownSpace): Promise<void> {
    const k = cacheKey(owner, space);
    if (this.cache.has(k)) return;
    try {
      const stored = await getTownLayout(this.sql, owner, space);
      // A save landed while we read: it's newer than what we read.
      if (this.cache.has(k)) return;
      // Re-validate on the way out too: the rules may have changed since.
      // Stored before open-plan homes: bring it up to date the same way.
      this.remember(
        k,
        stored
          ? {
              placements: validateTownLayout(
                space,
                upgradeTownLayout(space, stored.placements, stored.version, stored.updatedAt),
                owner,
                ANY_OWNED,
              ),
              style: stored.style,
            }
          : null,
      );
    } catch (err) {
      log.error({ err, owner, space }, 'Could not load a town layout; showing the default');
    }
  }

  async apply(owner: string, space: TownSpace, record: unknown, cid: string | null): Promise<void> {
    // A record for the other space (or not a layout at all) isn't a design
    // of this one: show the default rather than an empty room.
    if ((record as { space?: unknown } | null)?.space !== space) record = null;
    if (record === null) {
      await deleteTownLayout(this.sql, owner, space);
      this.update(owner, space, null);
      return;
    }
    const placements = placementsFromRecord(owner, space, record);
    const style = styleFromRecord(record);
    const updatedAt = recordTime(record);
    // Older than what's stored (a late firehose event): keep the newer one.
    // What's stored is up to date (any upgrade's starter furniture included).
    const version = TOWN_LAYOUT_VERSION;
    if (
      !(await upsertTownLayout(this.sql, {
        did: owner,
        space,
        placements,
        style,
        version,
        cid,
        updatedAt,
      }))
    ) {
      return;
    }
    this.update(owner, space, { placements, style });
  }

  /**
   * Saves come in bursts: never more than one read of the owner's PDS at a
   * time per space, and one trailing read so the last save is always seen.
   */
  refresh(owner: string, space: TownSpace): Promise<void> {
    const k = cacheKey(owner, space);
    const running = this.refreshing.get(k);
    if (running) {
      running.again = true;
      return running.done;
    }
    const entry = { again: false, done: Promise.resolve() };
    // Set by other calls while a read is in flight (not visible to narrowing).
    const again = (): boolean => entry.again;
    entry.done = (async () => {
      try {
        do {
          entry.again = false;
          const fetched = await this.fetchRecord(owner, space);
          await this.apply(owner, space, fetched ? fetched.record : null, fetched?.cid ?? null);
        } while (again());
      } finally {
        this.refreshing.delete(k);
      }
    })();
    this.refreshing.set(k, entry);
    return entry.done;
  }

  refreshCollection(owner: string): Promise<void> {
    return this.collections.refresh(owner);
  }

  private update(owner: string, space: TownSpace, layout: CachedLayout | null): void {
    this.remember(cacheKey(owner, space), layout);
    this.onChange?.(owner, space);
  }

  private remember(k: string, layout: CachedLayout | null): void {
    this.cache.delete(k);
    this.cache.set(k, layout);
    if (this.cache.size > MAX_CACHED) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
  }
}

function cacheKey(owner: string, space: TownSpace): string {
  return `${owner}|${space}`;
}

/** Read a response body as JSON, refusing anything larger than `max` bytes. */
async function readJsonCapped(res: Response, max: number): Promise<unknown> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) throw new Error('Record too large');
  if (!res.body) return null;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new Error('Record too large');
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

/** Read `owner`'s layout record for a space straight from their PDS. */
function fetchLayoutRecord(
  owner: string,
  space: TownSpace,
): Promise<{ record: unknown; cid: string | null } | null> {
  return fetchRepoRecord(owner, TOWN_LAYOUT_COLLECTION, space);
}

/**
 * Read one of `owner`'s records straight from their PDS (public). `null` =
 * there is none; throws on anything else (the caller keeps what it has).
 * No redirects: the PDS host was checked, wherever it points next was not.
 */
export async function fetchRepoRecord(
  owner: string,
  collection: string,
  rkey: string,
  /** The most of the response to read (a hostile PDS could stream forever). */
  maxBytes = MAX_RECORD_BYTES,
): Promise<{ record: unknown; cid: string | null } | null> {
  const pds = await resolvePdsEndpoint(owner);
  if (!pds) throw new Error('No PDS for DID');
  const url = new URL('/xrpc/com.atproto.repo.getRecord', pds);
  url.searchParams.set('repo', owner);
  url.searchParams.set('collection', collection);
  url.searchParams.set('rkey', rkey);
  const res = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  const body = (await readJsonCapped(res, maxBytes)) as {
    value?: unknown;
    cid?: string;
    error?: string;
  } | null;
  // 400 also means a deactivated or taken-down repo: only a missing record
  // counts as "deleted".
  if (res.status === 400 && body?.error === 'RecordNotFound') return null;
  if (!res.ok) throw new Error(`getRecord ${String(res.status)}`);
  return { record: body?.value ?? null, cid: body?.cid ?? null };
}
