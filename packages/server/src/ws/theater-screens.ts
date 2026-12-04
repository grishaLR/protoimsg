import type { WebSocket } from 'ws';
import {
  TOWN_SCREEN_KINDS,
  type ServerMessage,
  type TheaterMessage,
  type TownScreenKind,
  type TownTheaterScreenView,
  type TownTheaterShow,
  type TownTheaterVideo,
} from '@protoimsg/shared';

/**
 * What the free screens need from the town: who's in each screening room,
 * the theater (is a room live, is a pick in its catalog), blocks, and a
 * way to tell people things.
 */
export interface TheaterScreensHost {
  /** Everyone in a screening room, one entry per socket. */
  watchers(screen: TownScreenKind): Iterable<{ ws: WebSocket; did: string }>;
  /** A live stream has this room (no remote there). */
  isLive(screen: TownScreenKind): boolean;
  /** A past stream a free screen may play, or null (not in the catalog). */
  video(uri: string): Promise<TownTheaterVideo | null>;
  /** Is there a block, either way, between two people? */
  blocked(a: string, b: string): boolean;
  /** May the person on `viewer` see `did` here (friends-of-friends, blocks)? */
  canSee(viewer: WebSocket, did: string): boolean;
  /** Can two people in a screening room see each other there (both ways)? */
  seeEachOther(kind: TownScreenKind, a: string, b: string): boolean;
  send(ws: WebSocket, msg: ServerMessage): void;
  now?(): number;
}

/** How long an offered remote waits for an answer before it's withdrawn. */
const OFFER_MS = 30_000;
/** At most one pick this often, per room (no flicking through streams). */
const PICK_GAP_MS = 3000;
/** Longest a past stream is taken to run when it doesn't say (seeks are clamped to it). */
const UNKNOWN_LENGTH_S = 24 * 60 * 60;

interface Screen {
  video: TownTheaterVideo | null;
  holder: string | null;
  offer: { from: string; to: string; until: number } | null;
  playing: boolean;
  /** Playback position (s) as of `at` (ms). */
  position: number;
  at: number;
  lastPick: number;
  /** A pick being checked against the catalog. */
  checking: boolean;
}

function blank(): Screen {
  return {
    video: null,
    holder: null,
    offer: null,
    playing: false,
    position: 0,
    at: 0,
    lastPick: 0,
    checking: false,
  };
}

/**
 * The theater's free screens: screening rooms with nothing live in them,
 * where whoever has the room's remote picks a past stream and everyone in
 * the room watches it together, in step.
 *
 * The remote: the first person into an empty free screen has it. They can
 * hand it to someone else in the room (who can take it or turn it down);
 * turned down, or when its holder leaves, it's up for grabs — the first to
 * take it has it. When the room empties it resets. Only the holder picks,
 * plays, pauses and seeks; the server keeps time, so everyone (and anyone
 * walking in partway) is at the same place.
 *
 * Safety: picks are only past streams the theater's catalog offers (it has
 * screened them), checked here, never trusted from the client; the remote is
 * never offered across a block.
 */
export class TheaterScreens {
  private screens = new Map<TownScreenKind, Screen>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly host: TheaterScreensHost) {
    // Offers run out; a pick that played to its end stops there.
    this.timer = setInterval(() => {
      this.tick();
    }, 1000);
    this.timer.unref();
  }

  private now(): number {
    return this.host.now?.() ?? Date.now();
  }

  private screen(kind: TownScreenKind): Screen {
    let s = this.screens.get(kind);
    if (!s) {
      s = blank();
      this.screens.set(kind, s);
    }
    return s;
  }

  private dids(kind: TownScreenKind): Set<string> {
    return new Set([...this.host.watchers(kind)].map((w) => w.did));
  }

  /** Where playback is now (s), stopped at the end. */
  private positionOf(s: Screen): number {
    const length = s.video?.durationMs ? s.video.durationMs / 1000 : UNKNOWN_LENGTH_S;
    const p = s.playing ? s.position + (this.now() - s.at) / 1000 : s.position;
    return Math.min(Math.max(0, p), length);
  }

  /** The room as `viewer` sees it: anyone they can't see here is "someone" (''). */
  private view(
    kind: TownScreenKind,
    s: Screen,
    viewer: WebSocket,
    did: string,
  ): TownTheaterScreenView {
    const who = (d: string): string => (d === did || this.host.canSee(viewer, d) ? d : '');
    return {
      screen: kind,
      video: s.video,
      holder: s.holder === null ? null : who(s.holder),
      offer: s.offer ? { from: who(s.offer.from), to: who(s.offer.to) } : null,
      playing: s.playing,
      position: Math.round(this.positionOf(s) * 100) / 100,
    };
  }

  private broadcast(kind: TownScreenKind): void {
    const s = this.screens.get(kind) ?? blank();
    for (const w of this.host.watchers(kind)) {
      this.host.send(w.ws, { type: 'theater_screen', data: this.view(kind, s, w.ws, w.did) });
    }
  }

  /** Someone walked into a screening room: tell them its state; first in an empty one gets the remote. */
  greet(ws: WebSocket, did: string, kind: TownScreenKind): void {
    if (this.host.isLive(kind)) return;
    const s = this.screen(kind);
    if (!s.holder && !s.video && this.dids(kind).size <= 1) s.holder = did;
    if (s.holder === did) {
      this.broadcast(kind);
      return;
    }
    this.host.send(ws, { type: 'theater_screen', data: this.view(kind, s, ws, did) });
  }

  /** Someone's last socket left a screening room. */
  left(did: string, kind: TownScreenKind): void {
    const s = this.screens.get(kind);
    if (!s) return;
    if (this.dids(kind).size === 0) {
      // Nobody left watching: the room resets.
      this.screens.delete(kind);
      return;
    }
    let changed = false;
    if (s.holder === did) {
      s.holder = null;
      changed = true;
    }
    if (s.offer && (s.offer.to === did || s.offer.from === did)) {
      s.offer = null;
      changed = true;
    }
    if (changed) this.broadcast(kind);
  }

  /** Something asked of a free screen's remote, by someone in that room. */
  command(did: string, kind: TownScreenKind, msg: TheaterMessage): void {
    if (this.host.isLive(kind) || !this.dids(kind).has(did)) return;
    const s = this.screen(kind);
    switch (msg.action) {
      case 'take':
        if (s.holder) return;
        s.holder = did;
        s.offer = null;
        break;
      case 'answer':
        if (s.offer?.to !== did) return;
        if (msg.accept) s.holder = did;
        // Turned down: back to whoever offered it, if they're still here; else up for grabs.
        else if (!this.dids(kind).has(s.offer.from)) s.holder = null;
        s.offer = null;
        break;
      case 'offer': {
        if (s.holder !== did || msg.to === did) return;
        // Only to someone you can both see here: an offer must never tell you
        // that someone hidden from you (friends-of-friends, a block) is in the room.
        if (!this.dids(kind).has(msg.to) || this.host.blocked(did, msg.to)) return;
        if (!this.host.seeEachOther(kind, did, msg.to)) return;
        s.offer = { from: did, to: msg.to, until: this.now() + OFFER_MS };
        break;
      }
      case 'pick':
        if (s.holder !== did) return;
        void this.pick(did, kind, msg.uri);
        return;
      case 'play':
        if (s.holder !== did || !s.video || s.playing) return;
        s.position = this.positionOf(s);
        s.at = this.now();
        s.playing = true;
        break;
      case 'pause':
        if (s.holder !== did || !s.video || !s.playing) return;
        s.position = this.positionOf(s);
        s.at = this.now();
        s.playing = false;
        break;
      case 'seek': {
        if (s.holder !== did || !s.video) return;
        const length = s.video.durationMs ? s.video.durationMs / 1000 : UNKNOWN_LENGTH_S;
        s.position = Math.min(Math.max(0, msg.position), length);
        s.at = this.now();
        break;
      }
    }
    this.broadcast(kind);
  }

  private async pick(did: string, kind: TownScreenKind, uri: string): Promise<void> {
    const s = this.screen(kind);
    const now = this.now();
    if (s.checking || now - s.lastPick < PICK_GAP_MS) return;
    s.checking = true;
    s.lastPick = now;
    let video: TownTheaterVideo | null = null;
    try {
      video = await this.host.video(uri);
    } catch {
      video = null; // couldn't check it: it doesn't play
    } finally {
      s.checking = false;
    }
    // Still theirs to pick, still a free screen, and still a room with them in it?
    const cur = this.screens.get(kind);
    if (!video || cur !== s || s.holder !== did || this.host.isLive(kind)) return;
    s.video = video;
    s.position = 0;
    s.at = this.now();
    s.playing = true;
    this.broadcast(kind);
  }

  private tick(): void {
    const now = this.now();
    for (const [kind, s] of this.screens) {
      let changed = false;
      if (s.offer && s.offer.until <= now) {
        s.offer = null;
        changed = true;
      }
      const length = s.video?.durationMs ? s.video.durationMs / 1000 : null;
      if (s.playing && length !== null && this.positionOf(s) >= length) {
        s.position = length;
        s.at = now;
        s.playing = false;
        changed = true;
      }
      if (changed) this.broadcast(kind);
    }
  }

  /** A room someone's in, or with a pick in it: a live stream shouldn't take it. */
  busy(kind: TownScreenKind): boolean {
    const s = this.screens.get(kind);
    return !!s && (s.video !== null || this.dids(kind).size > 0);
  }

  /** What the free screens in use are playing (for the lobby's doors). */
  showing(): TownTheaterShow[] {
    const out: TownTheaterShow[] = [];
    for (const kind of TOWN_SCREEN_KINDS) {
      const v = this.screens.get(kind)?.video;
      if (!v || this.host.isLive(kind)) continue;
      out.push({
        screen: kind,
        kind: 'video',
        did: v.did,
        handle: v.handle,
        title: v.title,
        uri: v.uri,
      });
    }
    return out;
  }

  /** Blocks changed: an offer across a new block is withdrawn. */
  recheck(): void {
    for (const [kind, s] of this.screens) {
      if (s.offer && this.host.blocked(s.offer.from, s.offer.to)) {
        s.offer = null;
        this.broadcast(kind);
      }
    }
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.screens.clear();
  }
}
