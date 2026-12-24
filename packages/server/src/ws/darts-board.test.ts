import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { WebSocket } from 'ws';
import { DARTS_AIM_MAX, DARTS_MAX_POWER, DARTS_NUMBERS } from '@protoimsg/game-sim';
import {
  DARTS_FLIGHT_MS,
  DARTS_MAX_QUEUE,
  DARTS_OPEN_START_MS,
  DARTS_RECONNECT_MS,
  DARTS_TURN_MS,
  type DartsBoardView,
  type DartsStartScore,
  type DartThrowWire,
  type ServerMessage,
} from '@protoimsg/shared';
import { DartsBoard } from './darts-board.js';
import type { PoolHost } from './pool-table.js';

const A = 'did:plc:a';
const B = 'did:plc:b';
const C = 'did:plc:c';
const D = 'did:plc:d';
const E = 'did:plc:e';

/** A true throw at a number's bed, at that radius from the bull. */
function at(number: number, radius: number): DartThrowWire {
  const angle = (DARTS_NUMBERS.indexOf(number) * Math.PI) / 10;
  return {
    aimX: Math.round(radius * Math.sin(angle)),
    aimY: Math.round(-radius * Math.cos(angle)),
    power: 70,
  };
}
const single = (n: number) => at(n, 1300);
const treble = (n: number) => at(n, 1030);
const double = (n: number) => at(n, 1660);
const MISS: DartThrowWire = { aimX: DARTS_AIM_MAX, aimY: DARTS_AIM_MAX, power: 70 };

/** A pretend arcade: who's in it, who's hidden from whom, who's blocked. */
function arcade(...dids: string[]) {
  const sockets = new Map<string, WebSocket>();
  const sent = new Map<WebSocket, DartsBoardView[]>();
  const hidden = new Set<string>(); // "viewer|did" pairs the viewer can't see
  const blocks = new Set<string>(); // "a|b" sorted
  for (const did of dids) {
    const ws = { did } as unknown as WebSocket;
    sockets.set(did, ws);
    sent.set(ws, []);
  }
  const host: PoolHost = {
    watchers: () => [...sockets.entries()].map(([did, ws]) => ({ ws, did })),
    canSee: (viewer, did) => {
      const v = (viewer as unknown as { did: string }).did;
      return !hidden.has(`${v}|${did}`);
    },
    blocked: (a, b) => blocks.has([a, b].sort().join('|')),
    send: (ws, msg: ServerMessage) => {
      if (msg.type === 'darts_state') sent.get(ws)?.push(msg.data);
    },
  };
  const board = new DartsBoard(host);
  const ws = (did: string) => {
    const s = sockets.get(did);
    if (!s) throw new Error(`${did} isn't in the arcade`);
    return s;
  };
  const view = (did: string) => {
    const v = sent.get(ws(did))?.at(-1);
    if (!v) throw new Error(`${did} has no view`);
    return v;
  };
  const throwAs = (did: string, seq: number, dart: DartThrowWire) => {
    board.command(ws(did), did, { type: 'darts', action: 'throw', seq, throw: dart });
  };
  return {
    board,
    ws,
    view,
    hide: (viewer: string, did: string) => hidden.add(`${viewer}|${did}`),
    block: (a: string, b: string) => blocks.add([a, b].sort().join('|')),
    /** How many views `did` has been sent. */
    count: (did: string) => sent.get(ws(did))?.length ?? 0,
    join: (...who: string[]) => {
      for (const did of who) board.command(ws(did), did, { type: 'darts', action: 'join' });
    },
    leave: (did: string) => {
      board.command(ws(did), did, { type: 'darts', action: 'leave' });
    },
    start: (did: string) => {
      board.command(ws(did), did, { type: 'darts', action: 'start' });
    },
    startScore: (did: string, startScore: DartsStartScore) => {
      board.command(ws(did), did, { type: 'darts', action: 'startScore', startScore });
    },
    throwAs,
    /** Throw darts in step, one after another. */
    play: (did: string, ...darts: DartThrowWire[]) => {
      for (const dart of darts) throwAs(did, view(did).seq, dart);
    },
  };
}

/** `players` seated (in order) and playing, with `waiting` on the list. */
function playing(players: string[], waiting: string[] = [], start: DartsStartScore = 301) {
  const t = arcade(...players, ...waiting);
  t.join(...players);
  const first = players[0] ?? '';
  t.startScore(first, start);
  t.start(first);
  t.join(...waiting);
  return t;
}

describe('DartsBoard', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('seats and the list', () => {
    it('seats the first four, then puts the rest on the waitlist', () => {
      const t = arcade(A, B, C, D, E);
      t.join(A, B, C, D, E, E);
      expect(t.view(A).seats).toEqual([A, B, C, D]);
      expect(t.view(A).queue).toEqual([E]);
      expect(t.view(E).you).toEqual({ seat: null, queued: 0 });
      expect(t.view(B).you).toEqual({ seat: 1, queued: null });
    });

    it('caps the waitlist', () => {
      const crowd = Array.from({ length: DARTS_MAX_QUEUE + 5 }, (_, i) => `did:plc:x${i}`);
      const t = arcade(...crowd);
      t.join(...crowd);
      expect(t.view(crowd[0] ?? '').queue).toHaveLength(DARTS_MAX_QUEUE);
    });

    it('moves the list up when a seat comes free between games', () => {
      const t = arcade(A, B, C, D, E);
      t.join(A, B, C, D, E);
      t.leave(B);
      expect(t.view(E).seats).toEqual([A, C, D, E]);
      expect(t.view(E).queue).toEqual([]);
    });

    it('moves people up the list when someone in front leaves it', () => {
      const t = playing([A, B], [C, D]);
      expect(t.view(D).you.queued).toBe(1);
      t.board.leaveArcade(C);
      expect(t.view(D).you.queued).toBe(0);
      expect(t.view(D).game).not.toBeNull();
    });

    it('keeps games the size of the last one, until the board empties', () => {
      const t = playing([A, B], [C]);
      t.leave(B);
      expect(t.view(A).seats).toEqual([A, C]);
      t.join(B); // a two-player board now: B waits
      expect(t.view(A).queue).toEqual([B]);
      for (const d of [B, C, A]) t.leave(d);
      t.join(A, B, C);
      expect(t.view(A).seats).toEqual([A, B, C]);
    });
  });

  describe('starting', () => {
    it('only lets seat 0 start, and only with two or more', () => {
      const t = arcade(A, B);
      t.join(A);
      t.start(A);
      expect(t.view(A).game).toBeNull(); // alone
      t.join(B);
      t.start(B);
      expect(t.view(A).game).toBeNull(); // not seat 0
      t.start(A);
      expect(t.view(A).game).toMatchObject({ start: 501, scores: [501, 501], turn: 0 });
      expect(t.view(A).turnMsLeft).toBe(DARTS_TURN_MS);
    });

    it.each([2, 3, 4])('plays with %i, each for themselves', (n) => {
      const who = [A, B, C, D].slice(0, n);
      const t = playing(who);
      for (const d of who) t.play(d, single(20), MISS, MISS);
      expect(t.view(A).game).toMatchObject({
        players: n,
        turn: 0,
        scores: who.map(() => 281),
        darts: who.map(() => 3),
      });
    });

    it('lets only seat 0 pick 301 or 501, between games', () => {
      const t = arcade(A, B);
      t.join(A, B);
      expect(t.view(A).startScore).toBe(501);
      t.startScore(B, 301);
      expect(t.view(A).startScore).toBe(501);
      t.startScore(A, 7 as DartsStartScore);
      expect(t.view(A).startScore).toBe(501);
      t.startScore(A, 301);
      expect(t.view(B).startScore).toBe(301);
      t.start(A);
      expect(t.view(A).game?.scores).toEqual([301, 301]);
      t.startScore(A, 501);
      expect(t.view(A).startScore).toBe(301);
    });

    it('lets anyone seated start once seat 0 has left a ready board waiting', () => {
      const t = arcade(A, B, C);
      t.join(A, B);
      vi.advanceTimersByTime(DARTS_OPEN_START_MS - 10);
      t.join(C); // a new line-up: the clock starts again
      vi.advanceTimersByTime(20);
      expect(t.view(B).openStart).toBe(false);
      t.start(B);
      expect(t.view(B).game).toBeNull();
      vi.advanceTimersByTime(DARTS_OPEN_START_MS);
      expect(t.view(B).openStart).toBe(true);
      t.start(B);
      expect(t.view(B).game).not.toBeNull();
      expect(t.view(B).openStart).toBe(false);
    });
  });

  describe('throwing', () => {
    it('plays a whole 301 leg to a double-out: the winner stays on and the next player comes up', () => {
      const t = playing([A, B], [C]);
      t.play(A, treble(20), treble(20), treble(20));
      expect(t.view(C).game).toMatchObject({ scores: [121, 301], turn: 1, visit: [] });
      expect(t.view(C).game?.lastVisit).toMatchObject({ seat: 0, scored: 180, bust: false });
      t.play(B, single(20), single(1), MISS);
      expect(t.view(C).game?.scores).toEqual([121, 280]);
      t.play(A, treble(20), treble(15));
      expect(t.view(C).game).toMatchObject({ scores: [16, 280], turn: 0 });
      t.play(A, double(8));
      const v = t.view(C);
      expect(v.game).toBeNull();
      expect(v.turnMsLeft).toBeNull();
      expect(v.lastWinner).toEqual({ did: A });
      expect(v.seats).toEqual([A, C]);
      expect(v.queue).toEqual([B]);
      // The winning dart outlives the game, until the next one starts.
      expect(v.seq).toBe(9);
      expect(v.lastThrow).toMatchObject({ seq: 9, seat: 0, hit: { bed: 'double', number: 8 } });
      t.start(A);
      expect(t.view(C).lastThrow).toBeNull();
      expect(t.view(C).lastWinner).toBeNull();
      expect(t.view(C).seq).toBe(9);
    });

    it('sends the losers to the back of the list in seat order, behind who was waiting', () => {
      const t = playing([A, B, C, D], [E]);
      for (const d of [A, B, C]) t.play(d, treble(20), treble(20), treble(20));
      t.play(D, MISS, MISS, MISS);
      t.play(A, MISS, MISS, MISS);
      t.play(B, treble(20), treble(15), double(8)); // seat 1 wins, and moves to seat 0
      expect(t.view(A).lastWinner).toEqual({ did: B });
      expect(t.view(A).seats).toEqual([B, E, A, C]);
      expect(t.view(A).queue).toEqual([D]);
    });

    it('busts back to where the visit began, and passes the turn', () => {
      const t = playing([A, B]);
      t.play(A, treble(20), treble(20), treble(20));
      t.play(B, MISS, MISS, MISS);
      t.play(A, treble(20), treble(20)); // 121 → 61 → 1: bust with a dart in hand
      const g = t.view(B).game;
      expect(g?.scores).toEqual([121, 301]);
      expect(g?.turn).toBe(1);
      expect(g?.lastVisit).toMatchObject({ seat: 0, bust: true, scored: 0 });
    });

    it('refuses a dart out of turn or out of step, and resyncs just that player', () => {
      const t = playing([A, B], [C]);
      const seen = [t.count(A), t.count(B), t.count(C)];
      t.throwAs(B, 0, MISS); // not B's turn
      t.throwAs(C, 0, MISS); // not even playing
      t.throwAs(A, 7, MISS); // wrong dart number
      expect([t.count(A), t.count(B), t.count(C)]).toEqual(seen.map((n) => n + 1));
      t.throwAs(A, 0, MISS);
      t.throwAs(A, 0, MISS); // the same dart sent twice
      expect(t.view(A).seq).toBe(1);
      expect(t.view(A).game?.darts).toEqual([1, 0]);
    });

    it('refuses a dart between games', () => {
      const t = arcade(A, B);
      t.join(A, B);
      t.throwAs(A, 0, MISS);
      expect(t.view(A).seq).toBe(0);
    });

    it.each([
      ['NaN', { ...MISS, aimX: NaN }],
      ['infinite', { ...MISS, aimY: -Infinity }],
      ['text', { ...MISS, power: '70' as unknown as number }],
      ['nothing', {} as DartThrowWire],
      ['too far across', { ...MISS, aimX: DARTS_AIM_MAX + 1 }],
      ['too far up', { ...MISS, aimY: -DARTS_AIM_MAX - 1 }],
      ['no power', { ...MISS, power: 0 }],
      ['too much power', { ...MISS, power: DARTS_MAX_POWER + 1 }],
    ])('refuses a nonsense dart (%s)', (_, dart) => {
      const t = playing([A, B]);
      t.throwAs(A, 0, dart);
      expect(t.view(A).seq).toBe(0);
      expect(t.view(A).game?.darts).toEqual([0, 0]);
    });

    it('makes a throw whole numbers, and keeps only its own fields', () => {
      const t = playing([A, B]);
      const dart = { aimX: 0.4, aimY: -1030.2, power: 70.3, points: 9999 };
      t.throwAs(A, 0, dart);
      expect(t.view(B).lastThrow?.throw).toEqual({ aimX: 0, aimY: -1030, power: 70 });
      expect(t.view(B).lastThrow?.hit).toMatchObject({ bed: 'treble', number: 20, points: 60 });
    });
  });

  describe('the clock', () => {
    it('is per dart, and starts once the last one has landed', () => {
      const t = playing([A, B]);
      vi.advanceTimersByTime(DARTS_TURN_MS - 10);
      t.play(A, single(20));
      expect(t.view(A).turnMsLeft).toBe(DARTS_TURN_MS + DARTS_FLIGHT_MS);
      vi.advanceTimersByTime(DARTS_TURN_MS + DARTS_FLIGHT_MS - 10);
      expect(t.view(A).game?.turn).toBe(0);
      vi.advanceTimersByTime(20);
      // Out of time: the dart already thrown counts, and B has a clock of their own.
      expect(t.view(A).game).toMatchObject({ turn: 1, scores: [281, 301], timedOut: true });
      expect(t.view(A).turnMsLeft).toBe(DARTS_TURN_MS);
      vi.advanceTimersByTime(DARTS_TURN_MS + 10);
      expect(t.view(A).game?.turn).toBe(0);
    });
  });

  describe('leaving mid-game', () => {
    it('with two playing, the one left wins and stays on', () => {
      const t = playing([A, B], [C]);
      t.leave(A);
      const v = t.view(B);
      expect(v.game).toBeNull();
      expect(v.lastWinner).toEqual({ did: B });
      expect(v.seats).toEqual([B, C]);
      expect(v.queue).toEqual([]); // walking away doesn't put you on the list
    });

    it('on their turn: the others play on, and the next thrower gets a fresh clock', () => {
      const t = playing([A, B, C], [D]);
      t.play(A, single(20));
      vi.advanceTimersByTime(5000);
      t.leave(A);
      const v = t.view(B);
      expect(v.game).toMatchObject({ turn: 1, out: [true, false, false], winner: null });
      expect(v.seats).toEqual([null, B, C]);
      expect(v.queue).toEqual([D]); // nobody comes up mid-game
      expect(v.turnMsLeft).toBe(DARTS_TURN_MS);
      // The turn skips the empty seat from here on.
      t.play(B, MISS, MISS, MISS);
      t.play(C, MISS, MISS, MISS);
      expect(t.view(B).game?.turn).toBe(1);
    });

    it('off their turn: the thrower’s clock and visit carry on', () => {
      const t = playing([A, B, C]);
      t.play(A, single(20));
      vi.advanceTimersByTime(5000);
      t.leave(B);
      const v = t.view(A);
      expect(v.game?.turn).toBe(0);
      expect(v.game?.visit).toHaveLength(1);
      expect(v.turnMsLeft).toBe(DARTS_TURN_MS + DARTS_FLIGHT_MS - 5000);
      vi.advanceTimersByTime(DARTS_TURN_MS + DARTS_FLIGHT_MS - 5000);
      expect(t.view(A).game?.turn).toBe(2); // the clock really did keep running
    });

    it('one after another, the last one standing wins', () => {
      const t = playing([A, B, C]);
      t.leave(C);
      t.leave(A);
      expect(t.view(B).lastWinner).toEqual({ did: B });
      expect(t.view(B).seats).toEqual([B]);
    });

    it('lets them back on the waitlist straight away', () => {
      const t = playing([A, B, C]);
      t.leave(A);
      t.join(A);
      expect(t.view(A).you).toEqual({ seat: null, queued: 0 });
      t.throwAs(A, 0, MISS); // but not back into the game
      expect(t.view(A).seq).toBe(0);
      t.leave(B);
      expect(t.view(C).seats).toEqual([C, A]);
    });
  });

  describe('a dropped connection', () => {
    it('gives the seat back if they return in time', () => {
      const t = playing([A, B]);
      t.board.leaveArcade(B);
      vi.advanceTimersByTime(DARTS_RECONNECT_MS / 2);
      t.board.greet(t.ws(B), B); // back in the arcade
      vi.advanceTimersByTime(DARTS_RECONNECT_MS);
      expect(t.view(A).game).not.toBeNull();
      expect(t.view(A).seats).toEqual([A, B]);
    });

    it('drops them out when the grace runs out, while the others keep throwing', () => {
      const t = playing([A, B, C]);
      t.board.leaveArcade(B);
      vi.advanceTimersByTime(DARTS_RECONNECT_MS / 2);
      t.play(A, single(20));
      expect(t.view(A).seats).toEqual([A, B, C]);
      vi.advanceTimersByTime(DARTS_RECONNECT_MS / 2);
      const v = t.view(A);
      expect(v.seats).toEqual([A, null, C]);
      expect(v.queue).toEqual([]);
      expect(v.game?.out).toEqual([false, true, false]);
      expect(v.turnMsLeft).toBe(DARTS_TURN_MS + DARTS_FLIGHT_MS - DARTS_RECONNECT_MS / 2);
      t.play(A, MISS, MISS);
      expect(t.view(A).game?.turn).toBe(2);
    });

    it('takes them off the list too, if the game ended while they were gone', () => {
      const t = playing([A, B, C], [D, E]);
      t.board.leaveArcade(B);
      t.leave(A);
      expect(t.view(C).game).not.toBeNull();
      t.leave(C); // B, though away, is the last one standing
      expect(t.view(C).seats).toEqual([B, D, E]);
      vi.advanceTimersByTime(DARTS_RECONNECT_MS);
      expect(t.view(C).seats).toEqual([D, E]);
      expect(t.view(C).queue).toEqual([]);
    });
  });

  describe('blocks', () => {
    it('never seats two people with a block between them in the same game', () => {
      const t = arcade(A, B, C);
      t.block(A, B);
      t.join(A, B, C); // B waits instead of sitting with A
      expect(t.view(A).seats).toEqual([A, C]);
      expect(t.view(A).queue).toEqual([B]);
      t.leave(A);
      expect(t.view(B).seats).toEqual([C, B]);
    });

    it('ends a game with no winner when a block appears between two players in it', () => {
      const t = playing([A, B], [C]);
      t.block(A, B);
      t.board.recheck();
      const v = t.view(A);
      expect(v.game).toBeNull();
      expect(v.turnMsLeft).toBeNull();
      expect(v.lastWinner).toBeNull();
      expect(v.seats).toEqual([A, C]);
      expect(v.queue).toEqual([B]);
    });

    it('plays on when the block is with someone who has already dropped out', () => {
      const t = playing([A, B, C]);
      t.leave(A);
      t.join(A);
      t.block(A, B);
      t.board.recheck();
      expect(t.view(B).game).not.toBeNull();
      t.leave(C); // B wins; A can't come up next to them
      expect(t.view(B).seats).toEqual([B]);
      expect(t.view(B).queue).toEqual([A]);
    });

    it('moves the later one back to the list, once, between games', () => {
      const t = arcade(A, B, C);
      t.join(A, B, C);
      t.block(A, C);
      t.block(B, C);
      t.board.recheck();
      expect(t.view(A).seats).toEqual([A, B]);
      expect(t.view(A).queue).toEqual([C]);
    });
  });

  describe('views', () => {
    it('shows people a viewer can’t see in the arcade as "someone"', () => {
      const t = arcade(A, B, C);
      t.hide(C, A);
      t.hide(B, C);
      t.hide(A, A);
      t.join(A, B);
      t.start(A);
      t.join(C);
      expect(t.view(C).seats).toEqual([null, B]);
      expect(t.view(B).seats).toEqual([A, B]);
      expect(t.view(B).queue).toEqual([null]);
      expect(t.view(A).seats[0]).toBe(A); // everyone always sees themselves
      t.leave(B);
      expect(t.view(C).lastWinner).toEqual({ did: null });
      expect(t.view(B).lastWinner).toEqual({ did: A });
    });

    it('shares nothing of the board’s own', () => {
      const t = playing([A, B]);
      t.play(A, single(20), single(20), single(20));
      t.play(B, single(20));
      const v = t.view(A);
      const before = structuredClone(v);
      v.seats.length = 0;
      v.game?.scores.fill(2);
      v.game?.out.fill(true);
      v.game?.darts.fill(99);
      for (const h of [...(v.game?.visit ?? []), ...(v.game?.lastVisit?.hits ?? [])]) h.points = 1;
      v.game?.visit.pop();
      v.game?.lastVisit?.hits.pop();
      if (v.lastThrow) {
        v.lastThrow.hit.points = 1;
        v.lastThrow.throw.power = 1;
      }
      t.board.broadcast();
      expect(t.view(A)).toEqual(before);
    });
  });

  it('stops every clock when disposed', () => {
    const t = playing([A, B, C]);
    t.board.leaveArcade(B);
    t.board.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
