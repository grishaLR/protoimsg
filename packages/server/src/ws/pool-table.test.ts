import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { WebSocket } from 'ws';
import {
  POOL_OPEN_START_MS,
  POOL_RECONNECT_MS,
  POOL_TURN_MS,
  type PoolTableView,
  type ServerMessage,
} from '@protoimsg/shared';
import { PoolTable, type PoolHost } from './pool-table.js';

const A = 'did:plc:a';
const B = 'did:plc:b';
const C = 'did:plc:c';
const D = 'did:plc:d';
const E = 'did:plc:e';

/** A pretend arcade: who's in it, who's hidden from whom, who's blocked. */
function arcade() {
  const sockets = new Map<string, WebSocket>();
  const sent = new Map<WebSocket, PoolTableView[]>();
  const hidden = new Set<string>(); // "viewer|did" pairs the viewer can't see
  const blocks = new Set<string>(); // "a|b" sorted
  const enter = (did: string) => {
    const ws = { did } as unknown as WebSocket;
    sockets.set(did, ws);
    sent.set(ws, []);
    return ws;
  };
  const host: PoolHost = {
    watchers: () => [...sockets.entries()].map(([did, ws]) => ({ ws, did })),
    canSee: (viewer, did) => {
      const v = (viewer as unknown as { did: string }).did;
      return !hidden.has(`${v}|${did}`);
    },
    blocked: (a, b) => blocks.has([a, b].sort().join('|')),
    send: (ws, msg: ServerMessage) => {
      if (msg.type === 'pool_state') sent.get(ws)?.push(msg.data);
    },
  };
  const table = new PoolTable(host);
  const ws = (did: string) => {
    const s = sockets.get(did);
    if (!s) throw new Error(`${did} isn't in the arcade`);
    return s;
  };
  return {
    table,
    enter,
    ws,
    hide: (viewer: string, did: string) => hidden.add(`${viewer}|${did}`),
    block: (a: string, b: string) => blocks.add([a, b].sort().join('|')),
    /** The last view `did` was sent. */
    view: (did: string) => {
      const v = sent.get(ws(did))?.at(-1);
      if (!v) throw new Error(`${did} has no view`);
      return v;
    },
    join: (did: string) => {
      table.command(ws(did), did, { type: 'pool', action: 'join' });
    },
    leave: (did: string) => {
      table.command(ws(did), did, { type: 'pool', action: 'leave' });
    },
    start: (did: string) => {
      table.command(ws(did), did, { type: 'pool', action: 'start' });
    },
    /** A soft shot straight down the table (it won't sink anything from the break spot). */
    shoot: (did: string, seq: number, power = 5) => {
      table.command(ws(did), did, {
        type: 'pool',
        action: 'shot',
        seq,
        shot: { aimX: 0, aimY: 252, power, tipX: 0, tipY: 0 },
      });
    },
  };
}

describe('PoolTable', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('seats the first four, then puts the rest on the waitlist', () => {
    const t = arcade();
    for (const d of [A, B, C, D, E]) t.enter(d);
    for (const d of [A, B, C, D, E]) t.join(d);
    expect(t.view(A).seats).toEqual([A, B, C, D]);
    expect(t.view(A).queue).toEqual([E]);
    expect(t.view(E).you).toEqual({ seat: null, queued: 0 });
    expect(t.view(B).you).toEqual({ seat: 1, queued: null });
  });

  it('only lets seat 0 rack, and only with two or more', () => {
    const t = arcade();
    t.enter(A);
    t.enter(B);
    t.join(A);
    t.start(A);
    expect(t.view(A).game).toBeNull(); // alone
    t.join(B);
    t.start(B);
    expect(t.view(A).game).toBeNull(); // not seat 0
    t.start(A);
    expect(t.view(A).game?.mode).toBe('eightBall');
    expect(t.view(A).game?.turn).toBe(0);
    expect(t.view(A).turnMsLeft).toBe(POOL_TURN_MS);
  });

  it('plays the shot on the server and passes the turn on a miss', () => {
    const t = arcade();
    t.enter(A);
    t.enter(B);
    t.join(A);
    t.join(B);
    t.start(A);
    t.shoot(A, 0);
    const v = t.view(B);
    expect(v.seq).toBe(1);
    expect(v.lastShot?.seat).toBe(0);
    expect(v.lastShot?.from).toHaveLength(16);
    expect(v.game?.turn).toBe(1); // a soft break that sank nothing
  });

  it('refuses a shot out of turn or out of step, and resyncs just that player', () => {
    const t = arcade();
    t.enter(A);
    t.enter(B);
    t.join(A);
    t.join(B);
    t.start(A);
    t.shoot(B, 0); // not B's turn
    expect(t.view(A).seq).toBe(0);
    t.shoot(A, 7); // wrong shot number
    expect(t.view(A).seq).toBe(0);
  });

  it('forfeits a game when a player gets up; the winner stays and the loser goes to the back of the list', () => {
    const t = arcade();
    for (const d of [A, B, C]) t.enter(d);
    t.join(A);
    t.join(B);
    t.start(A); // a two-player game
    t.join(C); // waits: a game's on
    expect(t.view(C).you.queued).toBe(0);
    t.leave(A); // A walks away mid-game: B wins
    const v = t.view(B);
    expect(v.game).toBeNull();
    expect(v.lastWinners).toEqual([B]);
    // B stays on and racks next; C comes up off the list.
    expect(v.seats).toEqual([B, C]);
  });

  it('sends a game’s losers to the back of the list when it ends', () => {
    const t = arcade();
    for (const d of [A, B, C]) t.enter(d);
    t.join(A);
    t.join(B);
    t.start(A);
    t.join(C);
    // A runs out of time twice... simplest end: B leaves, A wins.
    t.leave(B);
    expect(t.view(A).seats).toEqual([A, C]);
    expect(t.view(A).queue).toEqual([]);
  });

  it('takes someone off the table and the list when they leave the arcade', () => {
    const t = arcade();
    for (const d of [A, B, C]) t.enter(d);
    t.join(A);
    t.join(B);
    t.start(A);
    t.join(C);
    t.table.leaveArcade(C);
    expect(t.view(A).queue).toEqual([]);
    // Mid-game, a seat is held a while in case it was the connection…
    t.table.leaveArcade(B);
    expect(t.view(A).game).not.toBeNull();
    vi.advanceTimersByTime(POOL_RECONNECT_MS + 10);
    // …then it's a forfeit.
    expect(t.view(A).lastWinners).toEqual([A]);
  });

  it('keeps a winning team together on one side for the next game', () => {
    const t = arcade();
    for (const d of [A, B, C, D, E]) t.enter(d);
    for (const d of [A, B, C, D]) t.join(d);
    t.start(A); // A & C (seats 0, 2) against B & D (seats 1, 3)
    t.join(E);
    t.leave(B); // B & D forfeit: A & C win
    const v = t.view(A);
    expect(v.lastWinners).toEqual([A, C]);
    // A & C stay on seats 0 and 2 — the same side — and E & D take the other.
    expect(v.seats).toEqual([A, E, C, D]);
  });

  it('gives a dropped player their seat back if they return in time', () => {
    const t = arcade();
    for (const d of [A, B]) t.enter(d);
    t.join(A);
    t.join(B);
    t.start(A);
    t.table.leaveArcade(B);
    vi.advanceTimersByTime(POOL_RECONNECT_MS / 2);
    t.table.greet(t.ws(B), B); // back in the arcade
    vi.advanceTimersByTime(POOL_RECONNECT_MS);
    expect(t.view(A).game).not.toBeNull();
    expect(t.view(A).seats).toEqual([A, B]);
  });

  it('ends a game with no winner when a block appears between two players in it', () => {
    const t = arcade();
    for (const d of [A, B, C]) t.enter(d);
    t.join(A);
    t.join(B);
    t.start(A);
    t.join(C);
    t.block(A, B); // A was losing; blocking B mustn't hand A the game
    t.table.recheck();
    const v = t.view(A);
    expect(v.game).toBeNull();
    expect(v.lastWinners).toBeNull();
    expect(v.seats).toEqual([A, C]);
    expect(v.queue).toEqual([B]);
  });

  it('puts someone blocked by two players on the list once, and seats them once', () => {
    const t = arcade();
    for (const d of [A, B, C]) t.enter(d);
    t.join(A);
    t.join(C);
    t.join(B);
    t.block(A, B);
    t.block(C, B);
    t.table.recheck();
    expect(t.view(A).seats).toEqual([A, C]);
    expect(t.view(A).queue).toEqual([B]);
    t.leave(A);
    t.leave(C);
    expect(t.view(B).seats).toEqual([B]);
    expect(t.view(B).queue).toEqual([]);
  });

  it('lets anyone seated rack once seat 0 has left a ready table waiting', () => {
    const t = arcade();
    for (const d of [A, B]) t.enter(d);
    t.join(A);
    t.join(B);
    t.start(B); // not B's to rack yet
    expect(t.view(B).game).toBeNull();
    expect(t.view(B).openStart).toBe(false);
    vi.advanceTimersByTime(POOL_OPEN_START_MS + 10);
    expect(t.view(B).openStart).toBe(true);
    t.start(B);
    expect(t.view(B).game).not.toBeNull();
  });

  it('starts the next shooter’s clock after the shot has rolled', () => {
    const t = arcade();
    for (const d of [A, B]) t.enter(d);
    t.join(A);
    t.join(B);
    t.start(A);
    t.shoot(A, 0, 40);
    expect(t.view(A).game?.turn).toBe(1);
    expect(t.view(A).turnMsLeft).toBeGreaterThan(POOL_TURN_MS);
  });

  it('never seats two people with a block between them in the same game', () => {
    const t = arcade();
    for (const d of [A, B, C]) t.enter(d);
    t.block(A, B);
    t.join(A);
    t.join(B); // waits instead of sitting with A
    t.join(C);
    expect(t.view(A).seats).toEqual([A, C]);
    expect(t.view(A).queue).toEqual([B]);
  });

  it('moves the later one back to the list when a block appears between two seated players', () => {
    const t = arcade();
    for (const d of [A, B, C]) t.enter(d);
    t.join(A);
    t.join(B);
    t.join(C);
    t.block(A, C);
    t.table.recheck();
    expect(t.view(A).seats).toEqual([A, B]);
    expect(t.view(A).queue).toEqual([C]);
  });

  it('shows people a viewer can’t see in the arcade as "someone"', () => {
    const t = arcade();
    for (const d of [A, B, C]) t.enter(d);
    t.hide(C, A);
    t.join(A);
    t.join(B);
    expect(t.view(C).seats).toEqual([null, B]);
    expect(t.view(B).seats).toEqual([A, B]);
    // Everyone always sees themselves.
    t.hide(A, A);
    t.join(C);
    expect(t.view(A).seats[0]).toBe(A);
  });

  it('passes the turn when the shot clock runs out', () => {
    const t = arcade();
    t.enter(A);
    t.enter(B);
    t.join(A);
    t.join(B);
    t.start(A);
    vi.advanceTimersByTime(POOL_TURN_MS + 10);
    expect(t.view(A).game?.turn).toBe(1);
    expect(t.view(A).game?.foul).toBe('time');
  });

  it('lets only seat 0 change the cloth, between games', () => {
    const t = arcade();
    t.enter(A);
    t.enter(B);
    t.join(A);
    t.join(B);
    t.table.command(t.ws(B), B, { type: 'pool', action: 'cloth', cloth: 'red' });
    expect(t.view(A).cloth).toBe('green');
    t.table.command(t.ws(A), A, { type: 'pool', action: 'cloth', cloth: 'blue' });
    expect(t.view(A).cloth).toBe('blue');
    t.start(A);
    t.table.command(t.ws(A), A, { type: 'pool', action: 'cloth', cloth: 'red' });
    expect(t.view(A).cloth).toBe('blue');
  });

  it('plays teams with three (two against one) or four (two against two)', () => {
    const t = arcade();
    for (const d of [A, B, C, D]) t.enter(d);
    for (const d of [A, B, C]) t.join(d);
    t.start(A);
    expect(t.view(A).game?.mode).toBe('teams');
    t.table.dispose();
    const u = arcade();
    for (const d of [A, B, C, D]) u.enter(d);
    for (const d of [A, B, C, D]) u.join(d);
    u.start(A);
    expect(u.view(A).game?.mode).toBe('teams');
  });

  describe('team names', () => {
    const name = (t: ReturnType<typeof arcade>, did: string, n: string) => {
      t.table.command(t.ws(did), did, { type: 'pool', action: 'team', name: n });
    };

    it('lets a player name their own side once there are teams, capped to fit', () => {
      const t = arcade();
      for (const d of [A, B, C]) t.enter(d);
      t.join(A);
      t.join(B);
      name(t, A, 'Too Early'); // one against one: no teams
      expect(t.view(A).teamNames).toEqual([null, null]);
      t.join(C);
      name(t, C, '  Corner   Pocket Crew '); // seat 2 plays with seat 0
      name(t, B, 'Solo');
      expect(t.view(A).teamNames).toEqual(['Corner Poc', 'Solo']);
    });

    it('turns away abuse, telling only the person who tried it', () => {
      const t = arcade();
      for (const d of [A, B, C]) t.enter(d);
      for (const d of [A, B, C]) t.join(d);
      name(t, A, 'Cue Crew');
      name(t, A, 'f u c k');
      expect(t.view(A).teamNames).toEqual(['Cue Crew', null]);
      expect(t.view(A).you.nameRejected).toBe(true);
      expect(t.view(B).you.nameRejected).toBeUndefined();
    });

    it('starts fresh when the line-up changes', () => {
      const t = arcade();
      for (const d of [A, B, C, D]) t.enter(d);
      for (const d of [A, B, C]) t.join(d);
      name(t, A, 'Cue Crew');
      t.join(D);
      expect(t.view(A).teamNames).toEqual([null, null]);
    });

    it('only takes names from people at the table', () => {
      const t = arcade();
      for (const d of [A, B, C, E]) t.enter(d);
      for (const d of [A, B, C]) t.join(d);
      name(t, E, 'Hijack');
      expect(t.view(A).teamNames).toEqual([null, null]);
    });
  });
});
