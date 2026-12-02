import { describe, it, expect, vi } from 'vitest';
import { TheaterService, parseLive, parseVideos } from './theater.js';

// The theater only ever shows streams that passed our moderation: banned
// accounts, adult or hidden labels and slurs in titles are kept off, and if
// labels can't be checked nothing shows at all.

const NOW = Date.parse('2026-12-02T16:30:00Z');
const did = (n: number) => `did:plc:${'abcdefghijklmnopqrstuvwxyz'.charAt(n).repeat(24)}`;

function live(n: number, viewers: number, extra: Record<string, unknown> = {}) {
  return {
    author: { did: did(n), handle: `s${String(n)}.example` },
    record: {
      title: `Stream ${String(n)}`,
      lastSeenAt: '2026-12-02T16:29:30Z',
      ...extra,
    },
    viewerCount: { count: viewers },
  };
}

function video(n: number, extra: Record<string, unknown> = {}) {
  return {
    uri: `at://${did(n)}/place.stream.video/3n3o6s3gycxi2`,
    author: { did: did(n), handle: `v${String(n)}.example` },
    record: { title: `Video ${String(n)}`, durationMs: 600_000, ...extra },
  };
}

function fakeFetch(opts: {
  live?: unknown[] | (() => unknown[]);
  videos?: unknown[];
  labels?: Record<string, { val: string; src: string; neg?: boolean }[]>;
  profilesFail?: boolean;
  /** Chat messages in each person's repo: the streamers they chatted to. */
  chats?: Record<string, string[]>;
}) {
  return vi.fn((url: string) => {
    const json = (body: unknown, status = 200) =>
      Promise.resolve(new Response(JSON.stringify(body), { status }));
    if (url.includes('getLiveUsers')) {
      return json({ streams: typeof opts.live === 'function' ? opts.live() : (opts.live ?? []) });
    }
    if (url.includes('getVideoList')) {
      const repo = new URL(url).searchParams.get('repo');
      const all = (opts.videos ?? []) as { author: { did: string } }[];
      return json({ videos: repo ? all.filter((v) => v.author.did === repo) : all });
    }
    if (url.includes('com.atproto.repo.listRecords')) {
      const repo = new URL(url).searchParams.get('repo') ?? '';
      return json({
        records: (opts.chats?.[repo] ?? []).map((streamer) => ({
          value: { streamer, createdAt: new Date(NOW - 60_000).toISOString() },
        })),
      });
    }
    if (url.includes('getProfiles')) {
      if (opts.profilesFail) return json({}, 500);
      const actors = new URL(url).searchParams.getAll('actors');
      return json({
        profiles: actors.map((a) => ({ did: a, labels: opts.labels?.[a] ?? [] })),
      });
    }
    return json({}, 404);
  }) as unknown as typeof fetch;
}

const noBans = { isBanned: () => false };

describe('parseLive', () => {
  it('keeps only streams seen lately and not ended, most watched first', () => {
    const out = parseLive(
      {
        streams: [
          live(2, 1),
          live(3, 9),
          live(4, 50, { endedAt: '2026-12-02T16:00:00Z' }),
          live(5, 50, { lastSeenAt: '2026-12-02T16:00:00Z' }),
        ],
      },
      NOW,
    );
    expect(out.map((c) => c.did)).toEqual([did(3), did(2)]);
    expect(out[0]?.thumb).toBe(
      `https://stream.place/api/playback/${did(3)}/stream.jpg?t=${String(Math.floor(NOW / 60_000))}`,
    );
  });

  it('ignores malformed entries', () => {
    expect(parseLive({ streams: [{ author: { did: 'nope' } }, null, 3] }, NOW)).toEqual([]);
    expect(parseLive(null, NOW)).toEqual([]);
  });
});

describe('parseVideos', () => {
  it('skips clips, short recordings and uris that are not the author’s', () => {
    const out = parseVideos({
      videos: [
        video(2),
        video(3, { source: { uri: 'at://x/y/z' } }),
        video(4, { durationMs: 5000 }),
        { ...video(5), uri: `at://${did(6)}/place.stream.video/abc` },
      ],
    });
    expect(out.map((c) => c.did)).toEqual([did(2)]);
  });
});

describe('TheaterService', () => {
  it('gives each live stream a room, most watched first', async () => {
    const t = new TheaterService(noBans, fakeFetch({ live: [live(2, 3), live(3, 9)] }), () => NOW);
    const shows = await t.shows();
    expect(shows.map((s) => [s.screen, s.kind, s.did])).toEqual([
      ['screen1', 'live', did(3)],
      ['screen2', 'live', did(2)],
    ]);
    expect(t.isLive('screen1')).toBe(true);
    expect(t.isLive('screen3')).toBe(false);
  });

  it('keeps a live stream in its room, and never takes a busy free screen', async () => {
    let now = NOW;
    let streams = [live(2, 1)];
    const t = new TheaterService(noBans, fakeFetch({ live: () => streams }), () => now);
    expect((await t.live()).map((s) => [s.screen, s.did])).toEqual([['screen1', did(2)]]);
    t.setFreeScreens({ busy: (k) => k === 'screen2', showing: () => [] });
    // More watched now, but it stays put; the newcomer skips the busy room.
    streams = [live(3, 50), live(2, 1)];
    now += 61_000;
    expect((await t.live()).map((s) => [s.screen, s.did])).toEqual([
      ['screen1', did(2)],
      ['screen3', did(3)],
    ]);
  });

  it('lists people with past streams, grouped, screened and newest first', async () => {
    const t = new TheaterService(
      { isBanned: (d) => d === did(4) },
      fakeFetch({
        videos: [
          video(2, { createdAt: '2026-12-01T00:00:00Z' }),
          video(3, { createdAt: '2026-12-02T00:00:00Z' }),
          video(2, { createdAt: '2026-11-30T00:00:00Z' }),
          video(4),
          video(5),
        ],
        labels: { [did(5)]: [{ val: 'porn', src: did(5) }] },
      }),
      () => NOW,
    );
    const people = await t.catalog();
    expect(people.map((p) => [p.did, p.count])).toEqual([
      [did(3), 1],
      [did(2), 2],
    ]);
  });

  it('offers only past streams from people it shows', async () => {
    const t = new TheaterService(
      noBans,
      fakeFetch({
        videos: [video(2), video(3)],
        labels: { [did(3)]: [{ val: 'nudity', src: 'did:plc:ar7c4by46qjdydhdevvrndac' }] },
      }),
      () => NOW,
    );
    expect((await t.video(video(2).uri))?.did).toBe(did(2));
    expect(await t.video(video(3).uri)).toBeNull();
    expect(await t.video('at://not-a-did/place.stream.video/x')).toBeNull();
    expect(await t.videosOf(did(3))).toBeNull();
  });

  it('keeps banned, labelled and slur-titled streams off the screens', async () => {
    const t = new TheaterService(
      { isBanned: (d) => d === did(2) },
      fakeFetch({
        live: [live(2, 9), live(3, 8), live(4, 7, { title: 'faggot hour' }), live(5, 6)],
        labels: {
          [did(3)]: [{ val: 'porn', src: 'did:plc:ar7c4by46qjdydhdevvrndac' }],
          [did(5)]: [
            { val: 'nudity', src: did(5) },
            // A label from a labeler we don't follow doesn't count, either way.
            { val: 'nudity', src: 'did:plc:someoneelse', neg: true },
          ],
        },
      }),
      () => NOW,
    );
    expect(await t.shows()).toEqual([]);
  });

  it('shows nothing when labels cannot be checked', async () => {
    const t = new TheaterService(
      noBans,
      fakeFetch({ live: [live(2, 1)], profilesFail: true }),
      () => NOW,
    );
    expect(await t.shows()).toEqual([]);
  });

  it('fills at most nine rooms', async () => {
    const many = Array.from({ length: 12 }, (_, i) => live(i + 2, 20 - i));
    const t = new TheaterService(noBans, fakeFetch({ live: many }), () => NOW);
    const shows = await t.shows();
    expect(shows.map((s) => s.screen)).toEqual([
      'screen1',
      'screen2',
      'screen3',
      'screen4',
      'screen5',
      'screen6',
      'screen7',
      'screen8',
      'screen9',
    ]);
  });

  const pds = () => Promise.resolve('https://pds.test');

  it('shows only chatters who pass: chatting on a stream we show, not banned, not labelled', async () => {
    const f = fakeFetch({
      live: [live(9, 5)],
      labels: { [did(3)]: [{ val: 'porn', src: 'did:plc:ar7c4by46qjdydhdevvrndac' }] },
      // did(5) chats elsewhere, did(6) never: not anyone's to ask about.
      chats: { [did(2)]: [did(9)], [did(3)]: [did(9)], [did(4)]: [did(9)], [did(5)]: [did(8)] },
    });
    const t = new TheaterService({ isBanned: (d) => d === did(4) }, f, () => NOW, pds);
    const all = [did(2), did(3), did(4), did(5), did(6)];
    expect(await t.screenChatters(all)).toEqual({ ok: [did(2)], later: [] });
    // Known now: asked again, nothing's looked up.
    const calls = (f as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    await t.screenChatters([did(2), did(3)]);
    expect((f as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(calls);
  });

  it('checks a few new chatters a call, and says which to ask about later', async () => {
    const many = Array.from(
      { length: 30 },
      (_, i) => `did:plc:${String.fromCharCode(97 + (i % 26)).repeat(23)}${String(i % 10)}`,
    ).map((d) => d.slice(0, 32));
    const f = fakeFetch({
      live: [live(9, 5)],
      chats: Object.fromEntries(many.map((d) => [d, [did(9)]])),
    });
    const t = new TheaterService(noBans, f, () => NOW, pds);
    const first = await t.screenChatters(many);
    expect(first.ok).toHaveLength(25);
    expect(first.later).toEqual(many.slice(25));
  });

  it('holds chatters back when labels cannot be checked', async () => {
    const f = fakeFetch({ live: [live(9, 5)], chats: { [did(2)]: [did(9)] }, profilesFail: true });
    const t = new TheaterService(noBans, f, () => NOW, pds);
    // Nothing's shown live without the label check, so nobody's chatting on it either.
    expect((await t.screenChatters([did(2)])).ok).toEqual([]);
  });

  it('picks again only once a minute', async () => {
    let now = NOW;
    const f = fakeFetch({ live: [live(2, 1)] });
    const t = new TheaterService(noBans, f, () => now);
    await Promise.all([t.shows(), t.shows()]);
    await t.shows();
    const calls = () => (f as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    expect(calls()).toBe(2); // live streams, then their labels
    now += 61_000;
    await t.shows();
    expect(calls()).toBe(4);
  });
});
