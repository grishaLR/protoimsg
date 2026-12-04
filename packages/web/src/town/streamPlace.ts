// A streamer's streams on stream.place, for the screen in their yard: are
// they live now, and what have they streamed before. Everything here is
// public — stream.place serves live and past streams as HLS with open CORS
// and no sign-in (see https://stream.place/docs/developers/). We only ever
// ask about the yard's owner, and only once a screen is in their yard.

import { resolvePdsForDid } from '../lib/resolve-pds';

const STREAMPLACE = 'https://stream.place';
/** A live stream stops counting as live this long after stream.place last saw it. */
const LIVE_STALE_MS = 2 * 60 * 1000;
/** How far (s) a past stream may drift from the room's place before it's put back. */
const SYNC_SLACK_S = 2;
/** Most past streams the screen offers. */
const MAX_VIDEOS = 20;

/** The collections a stream.place streamer's repo holds. */
export const STREAMPLACE_COLLECTIONS = ['place.stream.livestream', 'place.stream.video'] as const;

/** Whether a repo's collections show its owner streams on stream.place. */
export function isStreamer(collections: readonly string[] | undefined): boolean {
  return !!collections?.some((c) => (STREAMPLACE_COLLECTIONS as readonly string[]).includes(c));
}

export interface StreamVideo {
  uri: string;
  title: string;
  durationMs: number | null;
}

export interface StreamerMedia {
  /** Live right now: its title. */
  live: { title: string } | null;
  videos: StreamVideo[];
}

function asString(v: unknown, max: number): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

/** Their latest livestream record: live if it hasn't ended and was seen lately. */
async function liveNow(did: string, signal: AbortSignal): Promise<{ title: string } | null> {
  const pds = await resolvePdsForDid(did);
  if (!pds) return null;
  const params = new URLSearchParams({
    repo: did,
    collection: 'place.stream.livestream',
    limit: '1',
  });
  const res = await fetch(`${pds}/xrpc/com.atproto.repo.listRecords?${params}`, { signal });
  if (!res.ok) return null;
  const data = (await res.json()) as { records?: { value?: Record<string, unknown> }[] };
  const rec = data.records?.[0]?.value;
  if (!rec || rec.endedAt) return null;
  const seen = Date.parse(asString(rec.lastSeenAt, 40));
  if (!Number.isFinite(seen) || Date.now() - seen > LIVE_STALE_MS) return null;
  return { title: asString(rec.title, 140) };
}

/** Their past streams, newest first. */
async function pastStreams(did: string, signal: AbortSignal): Promise<StreamVideo[]> {
  const params = new URLSearchParams({ repo: did, limit: String(MAX_VIDEOS) });
  const res = await fetch(`${STREAMPLACE}/xrpc/place.stream.media.getVideoList?${params}`, {
    signal,
  });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    videos?: { uri?: unknown; author?: { did?: unknown }; record?: Record<string, unknown> }[];
  };
  const out: StreamVideo[] = [];
  for (const v of data.videos ?? []) {
    // Only theirs (the list is everyone's if the server ever ignores `repo`).
    if (typeof v.uri !== 'string' || v.author?.did !== did) continue;
    if (!v.uri.startsWith(`at://${did}/place.stream.video/`)) continue;
    const ms = v.record?.durationMs;
    out.push({
      uri: v.uri,
      title: asString(v.record?.title, 140),
      durationMs: typeof ms === 'number' && Number.isFinite(ms) ? ms : null,
    });
  }
  return out;
}

/** Whether a streamer is live, and their past streams. */
export async function streamerMedia(did: string, signal: AbortSignal): Promise<StreamerMedia> {
  const [live, videos] = await Promise.all([
    liveNow(did, signal).catch(() => null),
    pastStreams(did, signal).catch(() => []),
  ]);
  return { live, videos };
}

/** What a screen plays: someone's live stream, or one past stream. */
export type ScreenSource = { kind: 'live'; did: string } | { kind: 'video'; uri: string };

export function playlistUrl(src: ScreenSource): string {
  return src.kind === 'live'
    ? `${STREAMPLACE}/xrpc/place.stream.playback.getLivePlaylist?streamer=${encodeURIComponent(src.did)}`
    : `${STREAMPLACE}/xrpc/place.stream.playback.getVideoPlaylist?uri=${encodeURIComponent(src.uri)}`;
}

/** How a screen's stream is doing. */
export type PlayerState = 'idle' | 'loading' | 'playing' | 'retrying' | 'failed';

/** Waits before each retry after an error (then it gives up: `failed`). */
const RETRY_MS = [2000, 5000, 10_000];
/** Playing but not moving this long: treated as an error (a stalled stream). */
const STALL_MS = 20_000;

/**
 * Plays one source in a video element (muted until asked otherwise). A
 * yard's screen is small, so it plays the lowest quality; the theater's big
 * screens let hls.js pick by bandwidth. Browsers that play HLS themselves
 * (Safari, newer Chrome) choose their own quality; elsewhere hls.js plays it,
 * loaded only when needed.
 *
 * When a stream fails (a network or media error, or it stalls) it's tried
 * again a few times, waiting longer each time; then it's `failed` until
 * `retry()`. `onState` hears how it's going.
 */
export class ScreenPlayer {
  readonly video: HTMLVideoElement;
  /** How the stream is doing (set it to hear). */
  onState: (state: PlayerState) => void = () => undefined;
  private hls: { destroy(): void } | null = null;
  private gen = 0;
  private src: ScreenSource | null = null;
  private state: PlayerState = 'idle';
  private tries = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdog: ReturnType<typeof setInterval>;
  private lastTime = 0;
  private lastProgressAt = 0;
  /** A sync waiting for the video's metadata (only the latest counts). */
  private pendingSync: { position: number; playing: boolean } | null = null;
  private readonly onError = (): void => {
    this.fail();
  };
  private readonly onPlaying = (): void => {
    this.tries = 0;
    this.lastProgressAt = Date.now();
    this.setState('playing');
  };
  private readonly onMetadata = (): void => {
    const p = this.pendingSync;
    this.pendingSync = null;
    if (p) this.sync(p.position, p.playing);
  };

  /** `low`: the lowest quality (a yard's small screen); `auto`: by bandwidth (the theater). */
  constructor(private readonly quality: 'low' | 'auto' = 'low') {
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.crossOrigin = 'anonymous';
    this.video.loop = false;
    this.video.addEventListener('error', this.onError);
    this.video.addEventListener('playing', this.onPlaying);
    this.video.addEventListener('loadedmetadata', this.onMetadata);
    // A stream that's meant to be playing but hasn't moved in a while has stalled.
    this.watchdog = setInterval(() => {
      const v = this.video;
      if (v.currentTime !== this.lastTime) {
        this.lastTime = v.currentTime;
        this.lastProgressAt = Date.now();
        return;
      }
      if (
        this.state === 'playing' &&
        !v.paused &&
        !v.ended &&
        Date.now() - this.lastProgressAt > STALL_MS
      ) {
        this.fail();
      }
    }, 5000);
  }

  private setState(state: PlayerState): void {
    if (state === this.state) return;
    this.state = state;
    this.onState(state);
  }

  /** Play a source (from the start of trying: errors so far are forgotten). */
  async play(src: ScreenSource): Promise<void> {
    this.src = src;
    this.tries = 0;
    this.clearRetry();
    this.setState('loading');
    await this.load(src);
  }

  /** Try a `failed` stream again. */
  retry(): void {
    if (this.src) void this.play(this.src);
  }

  private async load(src: ScreenSource): Promise<void> {
    const gen = ++this.gen;
    this.stopHls();
    this.lastProgressAt = Date.now();
    const url = playlistUrl(src);
    if (this.video.canPlayType('application/vnd.apple.mpegurl')) {
      this.video.src = url;
    } else {
      const { default: Hls } = await import('hls.js');
      if (gen !== this.gen || !Hls.isSupported()) return;
      // No worker: it would need a blob: worker the site's CSP doesn't allow.
      const low = this.quality === 'low';
      const hls = new Hls({ enableWorker: false, startLevel: low ? 0 : -1 });
      if (low) {
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          hls.currentLevel = 0;
        });
      }
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (data.fatal && gen === this.gen) this.fail();
      });
      hls.loadSource(url);
      hls.attachMedia(this.video);
      this.hls = hls;
    }
    await this.video.play().catch(() => undefined);
  }

  /** Something went wrong: try again after a while, or give up. */
  private fail(): void {
    const src = this.src;
    if (!src || this.retryTimer) return;
    this.stopHls();
    const wait = RETRY_MS[this.tries];
    if (wait === undefined) {
      this.setState('failed');
      return;
    }
    this.tries++;
    this.setState('retrying');
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.src === src) void this.load(src);
    }, wait);
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  /**
   * Keep to the room's place in a past stream: jump there if more than a
   * couple of seconds off, and play or pause with it.
   */
  sync(position: number, playing: boolean): void {
    const v = this.video;
    if (v.readyState < 1) {
      this.pendingSync = { position, playing }; // applied once it knows its length
      return;
    }
    if (Math.abs(v.currentTime - position) > SYNC_SLACK_S) v.currentTime = position;
    if (playing && v.paused) void v.play().catch(() => undefined);
    if (!playing && !v.paused) v.pause();
  }

  setMuted(muted: boolean): void {
    this.video.muted = muted;
    if (!muted) void this.video.play().catch(() => undefined);
  }

  private stopHls(): void {
    this.hls?.destroy();
    this.hls = null;
  }

  /** Stop playing whatever's on (and stop fetching it): the screen has nothing to show. */
  stop(): void {
    this.gen++;
    this.src = null;
    this.pendingSync = null;
    this.clearRetry();
    this.stopHls();
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    this.setState('idle');
  }

  destroy(): void {
    this.stop();
    clearInterval(this.watchdog);
    this.video.removeEventListener('error', this.onError);
    this.video.removeEventListener('playing', this.onPlaying);
    this.video.removeEventListener('loadedmetadata', this.onMetadata);
  }
}
