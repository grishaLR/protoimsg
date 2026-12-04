import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Agent } from '@atproto/api';
import {
  TOWN_COLLECTION_COLLECTION,
  TOWN_COLLECTION_MAX,
  TOWN_COLLECTION_RKEY,
  townCollection,
} from '@protoimsg/shared';
import type { ClientMessage } from '@protoimsg/shared';

/** proto town's permission set (app.protoimsg.town.authFull), as a scope. */
const TOWN_PERMISSION_SET = 'include:app.protoimsg.town.authFull';

/**
 * One collected item as the record keeps it: its fields as read (anything
 * we don't know, from a newer version or another app, is written back).
 */
type Entry = Record<string, unknown> & { id: string };

/** Quiet time after the last change before it's written to your repo. */
const SAVE_DELAY_MS = 800;
/** After a failed save, try again on its own. */
const RETRY_MS = [5000, 15_000, 45_000, 120_000];

/**
 * `unreadable`: your record couldn't be read, so nothing can change (a
 * write would replace what's there). `error`: a save failed (it retries).
 */
export type CollectionStatus = 'loading' | 'ready' | 'saving' | 'error' | 'unreadable';

interface Deferred {
  promise: Promise<string[] | null>;
  resolve: (ids: string[] | null) => void;
}

function deferred(): Deferred {
  let resolve: (ids: string[] | null) => void = () => {};
  const promise = new Promise<string[] | null>((r) => (resolve = r));
  return { promise, resolve };
}

/** Your collection can be written with this session's permissions. */
export function canSaveCollection(grantedScopes: readonly string[]): boolean {
  const scope = `repo:${TOWN_COLLECTION_COLLECTION}`;
  // Granted on its own, or as part of proto town's permission set.
  return grantedScopes.some(
    (s) => s === scope || s.startsWith(`${scope}?`) || s === TOWN_PERMISSION_SET,
  );
}

/**
 * Your collection: the items you've collected in the districts' shops,
 * kept as an `app.protoimsg.town.collection` record in your own repo (item
 * ids only). Read once when you arrive; adding or removing changes it at
 * once here and writes it a moment later (one write at a time, retried on
 * its own), then tells the server to re-read it so your home and yard show
 * what you have.
 */
export function useTownCollection(
  agent: Agent | null,
  did: string | null,
  send: (msg: ClientMessage) => void,
) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [status, setStatus] = useState<CollectionStatus>('loading');
  const entriesRef = useRef<Entry[]>([]);
  // The record's other fields, as read: written back as they were.
  const restRef = useRef<Record<string, unknown>>({});
  // Changes wait for your record: until it's read, a write would replace it.
  const readable = useRef(false);
  // Bumped when the account changes: a write for the last one never retries into this one.
  const generation = useRef(0);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(false);
  const failures = useRef(0);
  const live = useRef({ agent, did, send });
  live.current = { agent, did, send };
  // Resolves once the record has been read or found missing (its ids), or
  // couldn't be read (null).
  const loaded = useRef<Deferred | null>(null);
  if (!loaded.current) loaded.current = deferred();

  const set = useCallback((next: Entry[]) => {
    entriesRef.current = next;
    setEntries(next);
  }, []);

  // Read your record when you arrive (or switch accounts).
  useEffect(() => {
    if (!agent || !did) return;
    const run = { cancelled: false };
    readable.current = false;
    setStatus('loading');
    void (async () => {
      let next: Entry[] = [];
      let rest: Record<string, unknown> = {};
      try {
        const res = await agent.com.atproto.repo.getRecord({
          repo: did,
          collection: TOWN_COLLECTION_COLLECTION,
          rkey: TOWN_COLLECTION_RKEY,
        });
        const value = res.data.value as Record<string, unknown> & { items?: unknown };
        const { items: _items, updatedAt: _at, $type: _type, ...others } = value;
        rest = others;
        // Ids of packs not loaded yet are kept: they're checked when drawn.
        const ids = townCollection(value, false);
        const raw = Array.isArray(value.items) ? (value.items as unknown[]) : [];
        next = ids.map((id) => {
          const e = raw.find(
            (r) => !!r && typeof r === 'object' && (r as { id?: unknown }).id === id,
          ) as Record<string, unknown> | undefined;
          return { ...(e ?? {}), id };
        });
      } catch (err: unknown) {
        // Never collected anything: an empty collection. Anything else: say so.
        if ((err as { error?: unknown }).error !== 'RecordNotFound') {
          if (run.cancelled) return;
          setStatus('unreadable');
          loaded.current?.resolve(null);
          return;
        }
      }
      if (run.cancelled) return;
      restRef.current = rest;
      set(next);
      readable.current = true;
      setStatus('ready');
      loaded.current?.resolve(next.map((e) => e.id));
    })();
    return () => {
      run.cancelled = true;
    };
  }, [agent, did, set]);

  const drain = useCallback(async (): Promise<void> => {
    if (inFlight.current || !dirty.current || !readable.current) return;
    const { agent: a, did: repo } = live.current;
    if (!a || !repo) return;
    const gen = generation.current;
    inFlight.current = true;
    setStatus('saving');
    dirty.current = false;
    let failed = false;
    try {
      await a.com.atproto.repo.putRecord({
        repo,
        collection: TOWN_COLLECTION_COLLECTION,
        rkey: TOWN_COLLECTION_RKEY,
        record: {
          ...restRef.current,
          $type: TOWN_COLLECTION_COLLECTION,
          items: entriesRef.current,
          updatedAt: new Date().toISOString(),
        },
      });
      live.current.send({ type: 'town_collection_saved' });
    } catch {
      failed = true;
    }
    inFlight.current = false;
    // Another account since: what was being written was the last one's.
    if (gen !== generation.current) return;
    if (failed) dirty.current = true;
    if (!failed) {
      failures.current = 0;
      setStatus('ready');
      // Changed again while that was in flight: write that too.
      if (dirty.current) void drain();
      return;
    }
    setStatus('error');
    const wait = RETRY_MS[Math.min(failures.current, RETRY_MS.length - 1)] ?? SAVE_DELAY_MS;
    failures.current++;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void drain();
    }, wait);
  }, []);

  const schedule = useCallback(() => {
    dirty.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void drain();
    }, SAVE_DELAY_MS);
  }, [drain]);

  /** Collect an item (false: already have it, or the collection is full). */
  const add = useCallback(
    (id: string, from?: string): boolean => {
      const now = entriesRef.current;
      if (!readable.current) return false;
      if (now.some((e) => e.id === id) || now.length >= TOWN_COLLECTION_MAX) return false;
      set([...now, { id, ...(from ? { from } : {}), addedAt: new Date().toISOString() }]);
      schedule();
      return true;
    },
    [set, schedule],
  );

  /** Take an item out of your collection. */
  const remove = useCallback(
    (id: string) => {
      const now = entriesRef.current;
      if (!readable.current || !now.some((e) => e.id === id)) return;
      set(now.filter((e) => e.id !== id));
      schedule();
    },
    [set, schedule],
  );

  /** Save now whatever is waiting. */
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    void drain();
  }, [drain]);

  /** Resolves once your record has been read: your item ids, or null if it couldn't be. */
  const whenLoaded = useCallback(
    (): Promise<string[] | null> => loaded.current?.promise ?? Promise.resolve(null),
    [],
  );

  // Another account: what was here belonged to the last one.
  useEffect(() => {
    generation.current++;
    dirty.current = false;
    readable.current = false;
    restRef.current = {};
    failures.current = 0;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    set([]);
    loaded.current = deferred();
  }, [did, set]);

  // Leaving the page: write now rather than lose a change.
  useEffect(() => {
    const onHide = (): void => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
    };
  }, [flush]);

  // Unmounting with a change waiting: write it.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      void drain();
    },
    [drain],
  );

  const ids = useMemo(() => entries.map((e) => e.id), [entries]);

  return {
    ids,
    count: entries.length,
    status,
    add,
    remove,
    flush,
    whenLoaded,
  };
}
