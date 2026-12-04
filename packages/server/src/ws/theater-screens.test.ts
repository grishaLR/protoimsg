import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import type {
  ServerMessage,
  TownScreenKind,
  TownTheaterScreenView,
  TownTheaterVideo,
} from '@protoimsg/shared';
import { TheaterScreens } from './theater-screens.js';

// The free screens' remote: one holder at a time, decided by the server;
// only past streams the catalog offers; the remote never crosses a block;
// everyone in the room is at the same place in what's playing.

const VIDEO: TownTheaterVideo = {
  uri: 'at://did:plc:streamer/place.stream.video/abc',
  did: 'did:plc:streamer',
  handle: 'streamer.test',
  title: 'A stream',
  durationMs: 600_000,
  createdAt: '2026-12-01T00:00:00Z',
};

interface Person {
  ws: WebSocket;
  did: string;
  seen: TownTheaterScreenView[];
}

describe('TheaterScreens', () => {
  let now = 1_000_000;
  let room: Person[] = [];
  let live = false;
  let blocked: [string, string] | null = null;
  let screens: TheaterScreens;
  const S: TownScreenKind = 'screen4';

  beforeEach(() => {
    now = 1_000_000;
    room = [];
    live = false;
    blocked = null;
    screens = new TheaterScreens({
      watchers: (k) => (k === S ? room : []),
      isLive: () => live,
      video: (uri) => Promise.resolve(uri === VIDEO.uri ? VIDEO : null),
      blocked: (a, b) =>
        !!blocked &&
        ((blocked[0] === a && blocked[1] === b) || (blocked[0] === b && blocked[1] === a)),
      canSee: () => true,
      seeEachOther: () => true,
      send: (ws, msg: ServerMessage) => {
        const p = room.find((r) => r.ws === ws);
        if (p && msg.type === 'theater_screen') p.seen.push(msg.data);
      },
      now: () => now,
    });
  });
  afterEach(() => {
    screens.dispose();
  });

  const enter = (did: string): Person => {
    const p = { ws: {} as WebSocket, did, seen: [] };
    room.push(p);
    screens.greet(p.ws, did, S);
    return p;
  };
  const leave = (p: Person) => {
    room = room.filter((r) => r !== p);
    screens.left(p.did, S);
  };
  const last = (p: Person) => p.seen[p.seen.length - 1];
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('gives the remote to the first one in, and lets only them pick', async () => {
    const a = enter('did:plc:a');
    const b = enter('did:plc:b');
    expect(last(b)?.holder).toBe('did:plc:a');
    screens.command(b.did, S, { type: 'theater', action: 'pick', uri: VIDEO.uri });
    await flush();
    expect(last(b)?.video).toBeNull();
    screens.command(a.did, S, { type: 'theater', action: 'pick', uri: VIDEO.uri });
    await flush();
    expect(last(b)?.video?.uri).toBe(VIDEO.uri);
    expect(last(b)?.playing).toBe(true);
  });

  it('only plays what the catalog offers', async () => {
    const a = enter('did:plc:a');
    screens.command(a.did, S, {
      type: 'theater',
      action: 'pick',
      uri: 'at://did:plc:x/place.stream.video/nope',
    });
    await flush();
    expect(last(a)?.video).toBeNull();
  });

  it('keeps everyone at the same place: play, pause and seek', async () => {
    const a = enter('did:plc:a');
    screens.command(a.did, S, { type: 'theater', action: 'pick', uri: VIDEO.uri });
    await flush();
    now += 10_000;
    const b = enter('did:plc:b');
    expect(last(b)?.position).toBeCloseTo(10);
    screens.command(a.did, S, { type: 'theater', action: 'pause' });
    now += 5000;
    screens.command(a.did, S, { type: 'theater', action: 'seek', position: 120 });
    expect(last(b)).toMatchObject({ playing: false, position: 120 });
    screens.command(a.did, S, { type: 'theater', action: 'seek', position: 99_999 });
    expect(last(b)?.position).toBe(600);
  });

  it('hands the remote over, or puts it up for grabs', () => {
    const a = enter('did:plc:a');
    const b = enter('did:plc:b');
    const c = enter('did:plc:c');
    screens.command(a.did, S, { type: 'theater', action: 'offer', to: b.did });
    expect(last(b)?.offer).toEqual({ from: a.did, to: b.did });
    // Turned down while the holder's still here: it stays with them.
    screens.command(b.did, S, { type: 'theater', action: 'answer', accept: false });
    expect(last(b)).toMatchObject({ holder: a.did, offer: null });
    screens.command(a.did, S, { type: 'theater', action: 'offer', to: b.did });
    screens.command(b.did, S, { type: 'theater', action: 'answer', accept: true });
    expect(last(c)?.holder).toBe(b.did);
    // The holder leaves: up for grabs; the first to take it has it.
    leave(b);
    expect(last(c)?.holder).toBeNull();
    screens.command(c.did, S, { type: 'theater', action: 'take' });
    screens.command(a.did, S, { type: 'theater', action: 'take' });
    expect(last(a)?.holder).toBe(c.did);
  });

  it('never offers the remote across a block, and lets offers run out', () => {
    const a = enter('did:plc:a');
    const b = enter('did:plc:b');
    blocked = [a.did, b.did];
    screens.command(a.did, S, { type: 'theater', action: 'offer', to: b.did });
    expect(last(b)?.offer ?? null).toBeNull();
    blocked = null;
    screens.command(a.did, S, { type: 'theater', action: 'offer', to: b.did });
    expect(last(b)?.offer).not.toBeNull();
    now += 31_000;
    (screens as unknown as { tick(): void }).tick();
    expect(last(b)?.offer).toBeNull();
  });

  it('resets when the room empties, and has no remote while a live stream has the room', async () => {
    const a = enter('did:plc:a');
    screens.command(a.did, S, { type: 'theater', action: 'pick', uri: VIDEO.uri });
    await flush();
    expect(screens.showing()).toHaveLength(1);
    leave(a);
    expect(screens.busy(S)).toBe(false);
    expect(screens.showing()).toHaveLength(0);
    live = true;
    const b = enter('did:plc:b');
    expect(b.seen).toEqual([]);
  });
});
