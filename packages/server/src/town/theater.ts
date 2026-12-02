import { resolvePdsEndpoint } from '../auth/verify.js';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  APP_LABELERS,
  TOWN_SCREEN_KINDS,
  USER_AGENT,
  type TownScreenKind,
  type TownTheaterPerson,
  type TownTheaterShow,
  type TownTheaterVideo,
} from '@protoimsg/shared';
import { createLogger } from '../logger.js';
import { nameAllowed } from '../moderation/names.js';
import type { GlobalBanService } from '../moderation/global-ban-service.js';

// What's on in the town square's theater, from stream.place. Live streams
// get the screening rooms (three off the lobby, six off its hallway), most
// watched first; a live stream keeps its room while it's live, and never
// takes a room someone's watching a past stream in. Rooms with nothing live
// are free screens: whoever has the room's remote picks a past stream from
// the catalog here (see ws/theater-screens.ts).
//
// The server picks, so everyone sees the same lineup, and everything passes
// our moderation first: no one we've banned, no account Bluesky or our
// labelers mark adult, graphic or hidden, no title that fails the slur
// screening. If the label check can't be made, nothing shows (fail closed).

const log = createLogger('theater');

const STREAMPLACE = 'https://stream.place/xrpc';
const PROFILES = 'https://public.api.bsky.app/xrpc/app.bsky.actor.getProfiles';
/** Bluesky's own moderation labeler, plus ours. */
const BSKY_MODERATION = 'did:plc:ar7c4by46qjdydhdevvrndac';
const LABELERS = [BSKY_MODERATION, ...APP_LABELERS.map((l) => l.did)];
const LABELER_HEADER = LABELERS.map((d) => `${d};redact`).join(', ');
/** Account labels that keep a streamer off the theater's screens. */
const BLOCKING_LABELS = new Set([
  '!hide',
  '!takedown',
  '!warn',
  '!no-unauthenticated',
  'porn',
  'sexual',
  'nudity',
  'graphic-media',
  'gore',
  'spam',
]);

/** How long proof that someone's chatting on a stream we show holds (and that they're not). */
const CHAT_PROOF_TTL_MS = 10 * 60_000;
const CHAT_NO_PROOF_TTL_MS = 60_000;
/** A chat message older than this isn't chatting now. */
const CHAT_RECENT_MS = 6 * 60 * 60_000;
/** New people checked for chatting here a call (each is a read of their repo), how many at once. */
const PROOFS_PER_CALL = 25;
const PROOF_CONCURRENCY = 6;

/** How long a lineup lasts before it's picked again. */
const LINEUP_TTL_MS = 60_000;
/** A live stream stops counting as live this long after stream.place last saw it. */
const LIVE_STALE_MS = 2 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;
/** How long the people list, and a person's past streams, are kept before looking again. */
const CATALOG_TTL_MS = 5 * 60 * 1000;
/** Pages of stream.place's list of past streams read for the people list (100 a page). */
const CATALOG_PAGES = 5;
/** A past stream shorter than this isn't offered (test recordings, false starts). */
const MIN_VIDEO_MS = 60_000;
const RESOLVE_HANDLE = 'https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle';
const TITLE_MAX = 140;

const DID_RE = /^did:(plc:[a-z2-7]{24}|web:[a-zA-Z0-9.-]{1,253})$/;
const HANDLE_RE = /^[a-zA-Z0-9.-]{1,253}$/;

type Fetch = typeof fetch;

interface Candidate {
  kind: 'live' | 'video';
  did: string;
  handle: string;
  title: string;
  uri?: string;
  thumb?: string;
  /** For ordering live streams: how many are watching. */
  viewers: number;
}

function obj(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/**
 * A live stream's latest still, from stream.place (open CORS, so the town can
 * draw it). Stamped with the minute it was picked, so a new lineup gets a new
 * still past the browser's cache.
 */
function liveThumb(did: string, now: number): string {
  return `https://stream.place/api/playback/${did}/stream.jpg?t=${String(Math.floor(now / 60_000))}`;
}

/** The title, tidied (control characters out, length capped). */
function cleanTitle(raw: unknown): string {
  return (
    str(raw)
      .replace(/\p{Cc}+/gu, ' ')
      // Characters that override text direction (they could make a title read as something else).
      .replace(/[\u202A-\u202E\u2066-\u2069]/g, '')
      .trim()
      .slice(0, TITLE_MAX)
  );
}

function author(v: Record<string, unknown>): { did: string; handle: string } | null {
  const a = obj(v.author);
  const did = str(a?.did);
  const handle = str(a?.handle);
  if (!DID_RE.test(did)) return null;
  return { did, handle: HANDLE_RE.test(handle) ? handle : did };
}

/** Who's live now, from stream.place. */
export function parseLive(data: unknown, now: number): Candidate[] {
  const out: Candidate[] = [];
  const streams = obj(data)?.streams;
  if (!Array.isArray(streams)) return out;
  for (const s of streams) {
    const v = obj(s);
    const who = v && author(v);
    const rec = obj(v?.record);
    if (!v || !who || !rec || rec.endedAt) continue;
    const seen = Date.parse(str(rec.lastSeenAt));
    if (!Number.isFinite(seen) || now - seen > LIVE_STALE_MS) continue;
    const count = obj(v.viewerCount)?.count;
    out.push({
      kind: 'live',
      ...who,
      title: cleanTitle(rec.title),
      thumb: liveThumb(who.did, now),
      viewers: typeof count === 'number' && Number.isFinite(count) ? count : 0,
    });
  }
  return out.sort((a, b) => b.viewers - a.viewers);
}

/** Past streams, from stream.place (newest first, as it lists them): whole recordings only. */
export function parseVideos(data: unknown): TownTheaterVideo[] {
  const out: TownTheaterVideo[] = [];
  const videos = obj(data)?.videos;
  if (!Array.isArray(videos)) return out;
  for (const x of videos) {
    const v = obj(x);
    const who = v && author(v);
    const rec = obj(v?.record);
    const uri = str(v?.uri);
    if (!v || !who || !rec) continue;
    if (!uri.startsWith(`at://${who.did}/place.stream.video/`) || uri.length > 300) continue;
    const ms = rec.durationMs;
    // Clips of other people's streams, and empty recordings, don't make the bill.
    if (rec.source !== undefined && obj(rec.source)?.uri) continue;
    if (typeof ms !== 'number' || ms < MIN_VIDEO_MS) continue;
    const createdAt = str(rec.createdAt);
    out.push({
      uri,
      did: who.did,
      handle: who.handle,
      title: cleanTitle(rec.title),
      durationMs: Number.isFinite(ms) ? ms : null,
      createdAt: Number.isFinite(Date.parse(createdAt)) ? createdAt : '',
    });
  }
  return out;
}

interface Profile {
  displayName: string;
  avatar?: string;
}

/**
 * Who may be shown, of `dids`: their profiles, for those whose labels don't
 * keep them off the screens (anyone we couldn't look up is left out).
 * Throws if the lookup fails: the caller then shows nothing.
 */
async function screened(dids: string[], fetchFn: Fetch): Promise<Map<string, Profile>> {
  const ok = new Map<string, Profile>();
  for (let i = 0; i < dids.length; i += 25) {
    const params = new URLSearchParams();
    for (const d of dids.slice(i, i + 25)) params.append('actors', d);
    const res = await fetchFn(`${PROFILES}?${params.toString()}`, {
      headers: { 'atproto-accept-labelers': LABELER_HEADER, 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`profiles ${String(res.status)}`);
    const data = (await res.json()) as { profiles?: unknown };
    for (const p of Array.isArray(data.profiles) ? data.profiles : []) {
      const prof = obj(p);
      const did = str(prof?.did);
      if (!dids.includes(did)) continue;
      const active = new Set<string>();
      for (const l of Array.isArray(prof?.labels) ? prof.labels : []) {
        const label = obj(l);
        const src = str(label?.src);
        // Our labelers' labels, and the account's own (self-labels).
        if (!label || (!LABELERS.includes(src) && src !== did)) continue;
        if (label.neg) active.delete(str(label.val));
        else active.add(str(label.val));
      }
      if ([...active].some((v) => BLOCKING_LABELS.has(v))) continue;
      const avatar = str(prof?.avatar);
      const name = cleanTitle(prof?.displayName).slice(0, 64);
      ok.set(did, {
        // Screened like titles; one that fails is just not shown (the handle is).
        displayName: name && nameAllowed(name) ? name : '',
        ...(avatar.startsWith('https://') && avatar.length < 600 ? { avatar } : {}),
      });
    }
  }
  return ok;
}

async function getJson(url: string, fetchFn: Fetch): Promise<unknown> {
  const res = await fetchFn(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${url.split('?')[0] ?? url} ${String(res.status)}`);
  return res.json();
}

/** Screens a free screen is busy with (someone's in it, or it's playing a pick), and what's on them. */
export interface FreeScreens {
  busy(screen: TownScreenKind): boolean;
  /** What the free screens in use are playing, for the lobby's doors. */
  showing(): TownTheaterShow[];
}

interface Cached<T> {
  value: T;
  at: number;
}

/**
 * The theater's lineup (live streams, each in its room) and the catalog of
 * past streams its free screens pick from.
 */
export class TheaterService {
  private lineup: TownTheaterShow[] = [];
  private pickedAt = 0;
  private picking: Promise<TownTheaterShow[]> | null = null;
  /** Each live streamer's room, kept while they stay live. */
  private rooms = new Map<string, TownScreenKind>();
  private freeScreens: FreeScreens | null = null;
  private people: Cached<TownTheaterPerson[]> | null = null;
  private peopleLoading: Promise<TownTheaterPerson[]> | null = null;
  /** Chat authors checked (true: may be shown), so each is looked up once in a while. */
  private chatters = new Map<string, Cached<boolean>>();
  /** Chatter checks under way, so the same DIDs aren't looked up twice at once. */
  private chatterLookups = new Map<string, Promise<void>>();
  /** Who's been seen chatting on a stream we're showing (from their own repo). */
  private chatProofs = new Map<string, Cached<boolean>>();
  /** Handles looked up (null: didn't resolve), so the same miss isn't asked again. */
  private handles = new Map<string, Cached<string | null>>();
  /** One lookup of a person's past streams at a time, however many ask. */
  private videosLoading = new Map<
    string,
    Promise<{ person: TownTheaterPerson; videos: TownTheaterVideo[] } | null>
  >();
  /** A person's past streams (null: not one we show). */
  private videos = new Map<
    string,
    Cached<{ person: TownTheaterPerson; videos: TownTheaterVideo[] } | null>
  >();

  constructor(
    private readonly bans: Pick<GlobalBanService, 'isBanned'>,
    private readonly fetchFn: Fetch = fetch,
    private readonly now: () => number = Date.now,
    private readonly resolvePds: (did: string) => Promise<string | null> = resolvePdsEndpoint,
  ) {}

  /** The free screens (the town's), so live streams leave busy ones alone. */
  setFreeScreens(free: FreeScreens): void {
    this.freeScreens = free;
  }

  /** What's on: the live streams, and what the free screens in use are playing. */
  async shows(): Promise<TownTheaterShow[]> {
    const live = await this.live();
    const taken = new Set(live.map((s) => s.screen));
    const showing = (this.freeScreens?.showing() ?? []).filter(
      // A streamer banned since their stream was picked comes off the doors.
      (s) => !taken.has(s.screen) && !this.bans.isBanned(s.did),
    );
    return [...live, ...showing];
  }

  /** The live streams and their rooms (picked again each minute). */
  async live(): Promise<TownTheaterShow[]> {
    if (this.now() - this.pickedAt < LINEUP_TTL_MS) return this.lineup;
    this.picking ??= this.pick().finally(() => {
      this.picking = null;
    });
    return this.picking;
  }

  /** Whether a screening room has a live stream in it (no remote there). */
  isLive(screen: TownScreenKind): boolean {
    return this.lineup.some((s) => s.screen === screen);
  }

  private async pick(): Promise<TownTheaterShow[]> {
    let lineup: TownTheaterShow[] = [];
    try {
      const live = await getJson(
        `${STREAMPLACE}/place.stream.live.getLiveUsers?limit=50`,
        this.fetchFn,
      ).then((d) => parseLive(d, this.now()));
      // One room per streamer; screened before anything shows.
      const seen = new Set<string>();
      const candidates = live
        .filter((c) => {
          if (seen.has(c.did) || this.bans.isBanned(c.did)) return false;
          if (c.title && !nameAllowed(c.title)) return false;
          seen.add(c.did);
          return true;
        })
        .slice(0, 20);
      const ok = candidates.length
        ? await screened(
            candidates.map((c) => c.did),
            this.fetchFn,
          )
        : new Map<string, Profile>();
      const shown = candidates.filter((c) => ok.has(c.did));
      // Rooms: a stream still live keeps its room; new ones take the first
      // room that's neither taken nor busy with a past stream.
      const rooms = new Map<string, TownScreenKind>();
      const taken = new Set<TownScreenKind>();
      for (const c of shown) {
        const room = this.rooms.get(c.did);
        if (room && !taken.has(room)) {
          rooms.set(c.did, room);
          taken.add(room);
        }
      }
      for (const c of shown) {
        if (rooms.has(c.did)) continue;
        const room = TOWN_SCREEN_KINDS.find(
          (k) => !taken.has(k) && !(this.freeScreens?.busy(k) ?? false),
        );
        if (!room) continue;
        rooms.set(c.did, room);
        taken.add(room);
      }
      this.rooms = rooms;
      lineup = shown
        .flatMap((c) => {
          const screen = rooms.get(c.did);
          return screen
            ? [
                {
                  screen,
                  kind: 'live' as const,
                  did: c.did,
                  handle: c.handle,
                  title: c.title,
                  ...(c.thumb ? { thumb: c.thumb } : {}),
                },
              ]
            : [];
        })
        // In room order.
        .sort((a, b) => TOWN_SCREEN_KINDS.indexOf(a.screen) - TOWN_SCREEN_KINDS.indexOf(b.screen));
    } catch (err) {
      log.warn({ err: String(err) }, 'Theater lineup failed; showing nothing live');
      lineup = [];
      this.rooms.clear();
    }
    this.lineup = lineup;
    this.pickedAt = this.now();
    return lineup;
  }

  /**
   * People with past streams, most recently streamed first: from the latest
   * pages of stream.place's list, grouped by person, and screened.
   */
  async catalog(): Promise<TownTheaterPerson[]> {
    if (this.people && this.now() - this.people.at < CATALOG_TTL_MS) return this.people.value;
    this.peopleLoading ??= this.loadPeople().finally(() => {
      this.peopleLoading = null;
    });
    return this.peopleLoading;
  }

  private async loadPeople(): Promise<TownTheaterPerson[]> {
    const byDid = new Map<string, TownTheaterPerson>();
    try {
      let cursor = '';
      for (let page = 0; page < CATALOG_PAGES; page++) {
        const params = new URLSearchParams({ limit: '100' });
        if (cursor) params.set('cursor', cursor);
        const data = await getJson(
          `${STREAMPLACE}/place.stream.media.getVideoList?${params.toString()}`,
          this.fetchFn,
        );
        for (const v of parseVideos(data)) {
          if (this.bans.isBanned(v.did) || (v.title && !nameAllowed(v.title))) continue;
          const p = byDid.get(v.did);
          if (p) {
            p.count++;
            if (v.createdAt > p.latestAt) p.latestAt = v.createdAt;
          } else {
            byDid.set(v.did, {
              did: v.did,
              handle: v.handle,
              displayName: '',
              count: 1,
              latestAt: v.createdAt,
            });
          }
        }
        cursor = str(obj(data)?.cursor).slice(0, 500);
        if (!cursor) break;
      }
      const ok = await screened([...byDid.keys()].slice(0, 200), this.fetchFn);
      const people = [...byDid.values()]
        .filter((p) => ok.has(p.did))
        .map((p) => ({ ...p, ...ok.get(p.did) }))
        .sort((a, b) => b.latestAt.localeCompare(a.latestAt));
      this.people = { value: people, at: this.now() };
      return people;
    } catch (err) {
      log.warn({ err: String(err) }, 'Theater catalog failed');
      // Keep what we had; if nothing, nothing (fail closed).
      return this.people?.value ?? [];
    }
  }

  /**
   * One person's past streams, newest first (a handle or a DID), or null if
   * they're not someone we show — banned, labelled, or not found.
   */
  async videosOf(
    actor: string,
  ): Promise<{ person: TownTheaterPerson; videos: TownTheaterVideo[] } | null> {
    const did = DID_RE.test(actor) ? actor : await this.resolveHandle(actor);
    if (!did) return null;
    const cached = this.videos.get(did);
    if (cached && this.now() - cached.at < CATALOG_TTL_MS) return cached.value;
    let loading = this.videosLoading.get(did);
    if (!loading) {
      loading = this.loadVideos(did, actor).finally(() => {
        this.videosLoading.delete(did);
      });
      this.videosLoading.set(did, loading);
    }
    return loading;
  }

  private async loadVideos(
    did: string,
    actor: string,
  ): Promise<{ person: TownTheaterPerson; videos: TownTheaterVideo[] } | null> {
    let value: { person: TownTheaterPerson; videos: TownTheaterVideo[] } | null = null;
    try {
      if (!this.bans.isBanned(did)) {
        const ok = await screened([did], this.fetchFn);
        const profile = ok.get(did);
        if (profile) {
          const params = new URLSearchParams({ repo: did, limit: '100' });
          const data = await getJson(
            `${STREAMPLACE}/place.stream.media.getVideoList?${params.toString()}`,
            this.fetchFn,
          );
          // Only theirs (the list is everyone's if the server ever ignores `repo`).
          const videos = parseVideos(data).filter(
            (v) => v.did === did && (!v.title || nameAllowed(v.title)),
          );
          const first = videos[0];
          value = {
            person: {
              did,
              handle: first?.handle ?? (HANDLE_RE.test(actor) ? actor : did),
              ...profile,
              count: videos.length,
              latestAt: first?.createdAt ?? '',
            },
            videos,
          };
        }
      }
    } catch (err) {
      log.warn({ err: String(err), did }, 'Past streams lookup failed');
      return null; // not cached: try again next time
    }
    this.videos.set(did, { value, at: this.now() });
    if (this.videos.size > 500) {
      const oldest = this.videos.keys().next().value;
      if (oldest) this.videos.delete(oldest);
    }
    return value;
  }

  /**
   * Of these people, which are chatting on a stream we're showing live: a
   * recent stream.place chat message to one of its streamers, in their own
   * repo. Only they are screened (so the endpoint can't be used to ask about
   * just anyone: whether they're banned here, say). At most
   * PROOFS_PER_CALL new people are checked a call; `later` are the rest.
   */
  private async chattingHere(
    dids: readonly string[],
  ): Promise<{ here: string[]; later: string[] }> {
    const live = new Set((await this.shows()).filter((s) => s.kind === 'live').map((s) => s.did));
    if (live.size === 0) return { here: [], later: [] };
    const now = this.now();
    const fresh = (d: string) => {
      const c = this.chatProofs.get(d);
      return c && now - c.at < (c.value ? CHAT_PROOF_TTL_MS : CHAT_NO_PROOF_TTL_MS);
    };
    const unknown = dids.filter((d) => !fresh(d));
    const check = unknown.slice(0, PROOFS_PER_CALL);
    const later = unknown.slice(PROOFS_PER_CALL);
    for (let i = 0; i < check.length; i += PROOF_CONCURRENCY) {
      await Promise.all(
        check.slice(i, i + PROOF_CONCURRENCY).map(async (did) => {
          const ok = await this.chatsTo(did, live).catch(() => false);
          this.chatProofs.delete(did);
          this.chatProofs.set(did, { value: ok, at: this.now() });
        }),
      );
    }
    while (this.chatProofs.size > 5000) {
      const oldest = this.chatProofs.keys().next().value;
      if (!oldest) break;
      this.chatProofs.delete(oldest);
    }
    const here = dids.filter((d) => this.chatProofs.get(d)?.value === true);
    return { here, later };
  }

  /** Whether someone's repo has a recent chat message to one of `streamers`. */
  private async chatsTo(did: string, streamers: ReadonlySet<string>): Promise<boolean> {
    const pds = await this.resolvePds(did);
    if (!pds) return false;
    const params = new URLSearchParams({
      repo: did,
      collection: 'place.stream.chat.message',
      limit: '25',
    });
    const data = (await getJson(
      `${pds}/xrpc/com.atproto.repo.listRecords?${params.toString()}`,
      this.fetchFn,
    )) as { records?: { value?: { streamer?: unknown; createdAt?: unknown } }[] };
    const now = this.now();
    return (data.records ?? []).some((r) => {
      const streamer = r.value?.streamer;
      const at = Date.parse(typeof r.value?.createdAt === 'string' ? r.value.createdAt : '');
      return (
        typeof streamer === 'string' &&
        streamers.has(streamer) &&
        Number.isFinite(at) &&
        now - at < CHAT_RECENT_MS
      );
    });
  }

  /**
   * Of the people chatting on a stream, which may be shown: not banned here,
   * and no label that keeps them off our screens. Throws if the label check
   * can't be made, so the caller can hold their messages back rather than guess.
   */
  async screenChatters(asked: readonly string[]): Promise<{ ok: string[]; later: string[] }> {
    const { here: dids, later } = await this.chattingHere(asked);
    const now = this.now();
    const unknown = dids.filter((d) => {
      const c = this.chatters.get(d);
      return !c || now - c.at >= CATALOG_TTL_MS;
    });
    if (unknown.length) {
      // Look each one up once, however many ask at the same time.
      const fresh = unknown.filter((d) => !this.chatterLookups.has(d));
      if (fresh.length) {
        const lookup = screened(fresh, this.fetchFn)
          .then((ok) => {
            for (const d of fresh) {
              // Least recently checked goes first: re-insert to move it to the end.
              this.chatters.delete(d);
              this.chatters.set(d, { value: ok.has(d), at: this.now() });
            }
            while (this.chatters.size > 5000) {
              const oldest = this.chatters.keys().next().value;
              if (!oldest) break;
              this.chatters.delete(oldest);
            }
          })
          .finally(() => {
            for (const d of fresh) this.chatterLookups.delete(d);
          });
        for (const d of fresh) this.chatterLookups.set(d, lookup);
      }
      const waits = new Set(unknown.map((d) => this.chatterLookups.get(d)));
      await Promise.all([...waits]);
    }
    return {
      ok: dids.filter((d) => !this.bans.isBanned(d) && this.chatters.get(d)?.value === true),
      later,
    };
  }

  /** A past stream a free screen may play (one the catalog offers), or null. */
  async video(uri: string): Promise<TownTheaterVideo | null> {
    const m = /^at:\/\/(did:[^/]+)\/place\.stream\.video\/[A-Za-z0-9._~:-]{1,100}$/.exec(uri);
    const did = m?.[1];
    if (!did || !DID_RE.test(did)) return null;
    const of = await this.videosOf(did);
    return of?.videos.find((v) => v.uri === uri) ?? null;
  }

  private async resolveHandle(handle: string): Promise<string | null> {
    const h = handle.replace(/^@/, '').toLowerCase();
    if (!HANDLE_RE.test(h) || !h.includes('.')) return null;
    const cached = this.handles.get(h);
    if (cached && this.now() - cached.at < CATALOG_TTL_MS) return cached.value;
    let did: string | null = null;
    try {
      const data = await getJson(
        `${RESOLVE_HANDLE}?${new URLSearchParams({ handle: h }).toString()}`,
        this.fetchFn,
      );
      const found = str(obj(data)?.did);
      did = DID_RE.test(found) ? found : null;
    } catch {
      did = null;
    }
    // Remembered either way (a miss too), and the list kept small.
    this.handles.set(h, { value: did, at: this.now() });
    if (this.handles.size > 1000) {
      const oldest = this.handles.keys().next().value;
      if (oldest) this.handles.delete(oldest);
    }
    return did;
  }
}

const actorQuery = z.object({ actor: z.string().trim().min(3).max(253) });
const chattersBody = z.object({
  // Any strings (one odd DID mustn't sink the whole batch); invalid ones are never shown.
  dids: z.array(z.string().max(2048)).min(1).max(100),
});

/**
 * GET / — what's on in the theater; GET /people — who has past streams to
 * pick from; GET /videos?actor= — one person's; POST /chatters — which of a
 * stream's chatters may be shown (signed-in town visitors).
 */
export function theaterRouter(theater: TheaterService, rateLimit: RequestHandler): Router {
  const router = Router();
  router.get('/', rateLimit, async (_req, res, next) => {
    try {
      res.set('Cache-Control', 'private, max-age=15');
      res.json({ shows: await theater.shows() });
    } catch (err) {
      next(err);
    }
  });
  router.get('/people', rateLimit, async (_req, res, next) => {
    try {
      res.set('Cache-Control', 'private, max-age=60');
      res.json({ people: await theater.catalog() });
    } catch (err) {
      next(err);
    }
  });
  router.get('/videos', rateLimit, async (req, res, next) => {
    try {
      const q = actorQuery.safeParse(req.query);
      if (!q.success) {
        res.status(400).json({ error: 'Invalid actor' });
        return;
      }
      const found = await theater.videosOf(q.data.actor);
      if (!found) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      res.set('Cache-Control', 'private, max-age=60');
      res.json(found);
    } catch (err) {
      next(err);
    }
  });
  // POST /chatters — which of a stream's chatters may be shown (bans, labels).
  router.post('/chatters', rateLimit, async (req, res) => {
    try {
      const body = chattersBody.safeParse(req.body);
      if (!body.success) {
        res.status(400).json({ error: 'Invalid dids' });
        return;
      }
      const dids = [...new Set(body.data.dids)].filter((d) => DID_RE.test(d));
      res.json(dids.length ? await theater.screenChatters(dids) : { ok: [], later: [] });
    } catch (err) {
      // Couldn't check: say so, and the client holds their messages back.
      log.warn({ err: String(err) }, 'Chatter check failed');
      res.status(503).json({ error: 'Unavailable' });
    }
  });
  return router;
}
