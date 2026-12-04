import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { WebSocket } from 'ws';
import { playBasketballShot, playSkeeRoll } from '@protoimsg/game-sim';
import {
  ARCADE_RACE_COUNTDOWN_MS,
  ARCADE_RACE_MAX_QUEUE,
  ARCADE_RACE_RECONNECT_MS,
  ARCADE_RACE_SETTLE_MS,
  BASKETBALL_HOT_MS,
  BASKETBALL_ROUND_MS,
  BASKETBALL_SHOT_GAP_MS,
  SKEE_BALL_BALLS,
  SKEE_BALL_ROLL_GAP_MS,
  SKEE_BALL_ROUND_MS,
  type ArcadeRaceView,
  type ServerMessage,
} from '@protoimsg/shared';
import {
  ArcadeRace,
  BASKETBALL_RULES,
  SKEE_BALL_RULES,
  type ArcadeRaceCommand,
  type ArcadeRaceHost,
  type ArcadeRaceRules,
} from './arcade-race.js';

const A = 'did:plc:a';
const B = 'did:plc:b';
const C = 'did:plc:c';
const D = 'did:plc:d';
const E = 'did:plc:e';

/** A fixed seed for every throw, so scores are known. */
const SEED = 1;
/** A roll that lands in the 50 with SEED (see skeeBall.test.ts), and one that never leaves the lane. */
const FIFTY = { aim: 0, power: 64 };
const DUD = { aim: 0, power: 10 };
/** A shot that swishes with any seed, and one that falls short. */
const SWISH = { angle: 55, power: 46 };
const BRICK = { angle: 45, power: 30 };

/** A pretend arcade with one race machine in it. */
function arcade<I>(rules: ArcadeRaceRules<I>) {
  const sockets = new Map<string, WebSocket>();
  const sent = new Map<WebSocket, ArcadeRaceView<I>[]>();
  const hidden = new Set<string>(); // "viewer|did" pairs the viewer can't see
  const blocks = new Set<string>(); // "a|b" sorted
  const enter = (did: string) => {
    const ws = { did } as unknown as WebSocket;
    sockets.set(did, ws);
    sent.set(ws, []);
    return ws;
  };
  const host: ArcadeRaceHost = {
    watchers: () => [...sockets.entries()].map(([did, ws]) => ({ ws, did })),
    canSee: (viewer, did) => {
      const v = (viewer as unknown as { did: string }).did;
      return !hidden.has(`${v}|${did}`);
    },
    blocked: (a, b) => blocks.has([a, b].sort().join('|')),
    send: (ws, msg: ServerMessage) => {
      if (msg.type === 'skee_ball_state' || msg.type === 'basketball_state') {
        sent.get(ws)?.push(msg.data as ArcadeRaceView<I>);
      }
    },
  };
  const race = new ArcadeRace(host, rules, () => SEED);
  const ws = (did: string) => {
    const s = sockets.get(did);
    if (!s) throw new Error(`${did} isn't in the arcade`);
    return s;
  };
  const cmd = (did: string, c: ArcadeRaceCommand<I>) => {
    race.command(ws(did), did, c);
  };
  return {
    race,
    enter,
    ws,
    sent: (did: string) => sent.get(ws(did)) ?? [],
    hide: (viewer: string, did: string) => hidden.add(`${viewer}|${did}`),
    block: (a: string, b: string) => blocks.add([a, b].sort().join('|')),
    /** The last view `did` was sent. */
    view: (did: string) => {
      const v = sent.get(ws(did))?.at(-1);
      if (!v) throw new Error(`${did} has no view`);
      return v;
    },
    join: (did: string) => {
      cmd(did, { action: 'join' });
    },
    leave: (did: string) => {
      cmd(did, { action: 'leave' });
    },
    start: (did: string) => {
      cmd(did, { action: 'start' });
    },
    play: (did: string, input: I, round = 1) => {
      cmd(did, { action: 'play', round, input });
    },
    /** Start a round with whoever's at a lane, and count down into it. */
    go: (did: string) => {
      cmd(did, { action: 'start' });
      vi.advanceTimersByTime(ARCADE_RACE_COUNTDOWN_MS);
    },
    dids: (did: string) => {
      const v = sent.get(ws(did))?.at(-1);
      return v?.lanes.map((l) => (l ? l.did : 'empty')) ?? [];
    },
  };
}

describe('ArcadeRace (skee-ball)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Roll all nine, waiting out the gap between rolls. */
  const rollAll = (t: ReturnType<typeof arcade<{ aim: number; power: number }>>, did: string) => {
    for (let i = 0; i < SKEE_BALL_BALLS; i++) {
      t.play(did, FIFTY);
      vi.advanceTimersByTime(SKEE_BALL_ROLL_GAP_MS);
    }
  };

  it('puts the first three at a lane each, then the rest on the waitlist', () => {
    const t = arcade(SKEE_BALL_RULES);
    for (const d of [A, B, C, D, E]) t.enter(d);
    for (const d of [A, B, C, D, E]) t.join(d);
    expect(t.dids(A)).toEqual([A, B, C]);
    expect(t.view(A).queue).toEqual([D, E]);
    expect(t.view(D).you).toEqual({ lane: null, queued: 0 });
    expect(t.view(B).you).toEqual({ lane: 1, queued: null });
  });

  it('caps the waitlist', () => {
    const t = arcade(SKEE_BALL_RULES);
    const dids = Array.from({ length: 3 + ARCADE_RACE_MAX_QUEUE + 5 }, (_, i) => `did:plc:${i}`);
    for (const d of dids) t.enter(d);
    for (const d of dids) t.join(d);
    expect(t.view(dids[0] ?? '').queue).toHaveLength(ARCADE_RACE_MAX_QUEUE);
  });

  it('counts down from Start, then starts a round for everyone at a lane', () => {
    const t = arcade(SKEE_BALL_RULES);
    for (const d of [A, B, C]) t.enter(d);
    t.join(A);
    t.start(C); // not at a lane: nothing
    expect(t.view(A).phase).toBe('idle');
    t.start(A);
    expect(t.view(A).phase).toBe('countdown');
    expect(t.view(A).msLeft).toBe(ARCADE_RACE_COUNTDOWN_MS);
    t.join(B); // steps up during the countdown: in
    vi.advanceTimersByTime(ARCADE_RACE_COUNTDOWN_MS);
    const v = t.view(A);
    expect(v.phase).toBe('playing');
    expect(v.round).toBe(1);
    expect(v.msLeft).toBe(SKEE_BALL_ROUND_MS);
    expect(v.lanes.map((l) => l?.inRound)).toEqual([true, true, undefined]);
    t.join(C); // too late: waits for the next round
    expect(t.view(A).lanes[2]?.inRound).toBe(false);
    t.play(C, FIFTY);
    expect(t.view(A).lanes[2]?.thrown).toBe(0);
  });

  it('scores each roll on the server, and tells everyone what was rolled', () => {
    const t = arcade(SKEE_BALL_RULES);
    for (const d of [A, B]) t.enter(d);
    t.join(A);
    t.go(A);
    t.play(A, FIFTY);
    const lane = t.view(B).lanes[0];
    expect(lane?.score).toBe(playSkeeRoll(FIFTY, SEED).points);
    expect(lane?.score).toBe(50);
    expect(lane?.thrown).toBe(1);
    expect(lane?.last).toEqual({ seq: 1, input: FIFTY, seed: SEED, points: 50 });
  });

  it('refuses rolls too soon after the last, for another round, or past nine', () => {
    const t = arcade(SKEE_BALL_RULES);
    t.enter(A);
    t.join(A);
    t.go(A);
    t.play(A, FIFTY);
    const before = t.sent(A).length;
    t.play(A, FIFTY); // too soon
    expect(t.view(A).lanes[0]?.thrown).toBe(1);
    expect(t.sent(A).length).toBe(before); // refused without a word
    vi.advanceTimersByTime(SKEE_BALL_ROLL_GAP_MS);
    t.play(A, FIFTY, 2); // the wrong round
    expect(t.view(A).lanes[0]?.thrown).toBe(1);
    for (let i = 1; i < SKEE_BALL_BALLS + 3; i++) {
      t.play(A, DUD);
      vi.advanceTimersByTime(SKEE_BALL_ROLL_GAP_MS);
    }
    expect(t.view(A).lanes[0]?.thrown).toBe(SKEE_BALL_BALLS);
    expect(t.view(A).lanes[0]?.score).toBe(50);
  });

  it('refuses out-of-range rolls', () => {
    const t = arcade(SKEE_BALL_RULES);
    t.enter(A);
    t.join(A);
    t.go(A);
    t.play(A, { aim: 999, power: 50 });
    t.play(A, { aim: 0, power: 0 });
    t.play(A, { aim: Number.NaN, power: 50 });
    expect(t.view(A).lanes[0]?.thrown).toBe(0);
  });

  it('ends the round once everyone has rolled nine (after the last lands): best score wins', () => {
    const t = arcade(SKEE_BALL_RULES);
    for (const d of [A, B]) t.enter(d);
    t.join(A);
    t.join(B);
    t.go(A);
    rollAll(t, A);
    expect(t.view(A).phase).toBe('playing'); // B hasn't rolled
    for (let i = 0; i < SKEE_BALL_BALLS; i++) {
      t.play(B, DUD);
      vi.advanceTimersByTime(SKEE_BALL_ROLL_GAP_MS);
    }
    expect(t.view(A).msLeft).toBeLessThanOrEqual(ARCADE_RACE_SETTLE_MS);
    vi.advanceTimersByTime(ARCADE_RACE_SETTLE_MS);
    const v = t.view(B);
    expect(v.phase).toBe('idle');
    expect(v.lastWinners).toEqual([A]);
    // Nobody waiting: everyone keeps their lane, scores up until the next round.
    expect(t.dids(A)).toEqual([A, B, 'empty']);
    expect(v.lanes[0]?.score).toBe(450);
  });

  it('ends the round at the buzzer: unrolled balls score nothing', () => {
    const t = arcade(SKEE_BALL_RULES);
    for (const d of [A, B]) t.enter(d);
    t.join(A);
    t.join(B);
    t.go(A);
    t.play(B, FIFTY);
    vi.advanceTimersByTime(SKEE_BALL_ROUND_MS);
    const v = t.view(A);
    expect(v.phase).toBe('idle');
    expect(v.lastWinners).toEqual([B]);
    expect(v.lanes[0]?.score).toBe(0);
  });

  it('crowns nobody when nobody scored, and shares a tie', () => {
    const t = arcade(SKEE_BALL_RULES);
    for (const d of [A, B]) t.enter(d);
    t.join(A);
    t.join(B);
    t.go(A);
    vi.advanceTimersByTime(SKEE_BALL_ROUND_MS);
    expect(t.view(A).lastWinners).toBeNull();
    t.go(B);
    t.play(A, FIFTY, 2);
    t.play(B, FIFTY, 2);
    vi.advanceTimersByTime(SKEE_BALL_ROUND_MS);
    expect(t.view(A).lastWinners).toEqual([A, B]);
  });

  it('winner stays on: with people waiting, the rest go to the back of the list', () => {
    const t = arcade(SKEE_BALL_RULES);
    for (const d of [A, B, C, D, E]) t.enter(d);
    for (const d of [A, B, C, D]) t.join(d);
    t.go(A);
    t.play(B, FIFTY);
    t.join(E);
    vi.advanceTimersByTime(SKEE_BALL_ROUND_MS);
    const v = t.view(A);
    expect(v.lastWinners).toEqual([B]);
    expect(t.dids(A)).toEqual([D, B, E]);
    expect(v.queue).toEqual([A, C]);
    // The newcomers wait for Start; the winner's score stays up till then.
    expect(v.lanes[0]?.inRound).toBe(false);
    expect(v.lanes[1]?.score).toBe(50);
  });

  it('only lets a round start between rounds, from someone at a lane', () => {
    const t = arcade(SKEE_BALL_RULES);
    for (const d of [A, B]) t.enter(d);
    t.join(A);
    t.go(A);
    t.start(A);
    expect(t.view(A).round).toBe(1);
    expect(t.view(A).phase).toBe('playing');
  });

  it('gives up a lane when someone leaves; with nobody left the round is off', () => {
    const t = arcade(SKEE_BALL_RULES);
    for (const d of [A, B, C]) t.enter(d);
    t.join(A);
    t.join(B);
    t.go(A);
    t.play(A, FIFTY);
    t.leave(A);
    expect(t.dids(B)).toEqual(['empty', B, 'empty']);
    expect(t.view(B).phase).toBe('playing');
    t.leave(B);
    expect(t.view(C).phase).toBe('idle');
    expect(t.view(C).lastWinners).toBeNull();
  });

  it('holds a lane a while when a player’s connection drops mid-round', () => {
    const t = arcade(SKEE_BALL_RULES);
    for (const d of [A, B, C]) t.enter(d);
    t.join(A);
    t.join(B);
    t.go(A);
    t.race.leaveArcade(B);
    expect(t.dids(A)).toEqual([A, B, 'empty']);
    vi.advanceTimersByTime(ARCADE_RACE_RECONNECT_MS / 2);
    t.race.greet(t.ws(B), B); // back in time
    vi.advanceTimersByTime(ARCADE_RACE_RECONNECT_MS);
    expect(t.dids(A)).toEqual([A, B, 'empty']);
    t.race.leaveArcade(B);
    vi.advanceTimersByTime(ARCADE_RACE_RECONNECT_MS + 10);
    expect(t.dids(A)).toEqual([A, 'empty', 'empty']);
  });

  it('takes someone straight off when they leave the arcade between rounds, or off the list', () => {
    const t = arcade(SKEE_BALL_RULES);
    for (const d of [A, B, C, D]) t.enter(d);
    for (const d of [A, B, C, D]) t.join(d);
    t.race.leaveArcade(D);
    expect(t.view(A).queue).toEqual([]);
    t.race.leaveArcade(A);
    expect(t.dids(B)).toEqual(['empty', B, C]);
  });

  it('never puts two people with a block between them at the machine together', () => {
    const t = arcade(SKEE_BALL_RULES);
    for (const d of [A, B, C]) t.enter(d);
    t.block(A, B);
    t.join(A);
    t.join(B); // waits instead
    t.join(C); // the list goes first, but B can't come up: C does
    expect(t.dids(A)).toEqual([A, C, 'empty']);
    expect(t.view(A).queue).toEqual([B]);
    t.leave(A);
    expect(t.dids(C)).toEqual([B, C, 'empty']);
  });

  it('calls a round off with no winner when a block appears between two players in it', () => {
    const t = arcade(SKEE_BALL_RULES);
    for (const d of [A, B]) t.enter(d);
    t.join(A);
    t.join(B);
    t.go(A);
    t.play(A, FIFTY);
    t.block(A, B); // B was losing: blocking A mustn't hand B the round
    t.race.recheck();
    const v = t.view(A);
    expect(v.phase).toBe('idle');
    expect(v.lastWinners).toBeNull();
    expect(t.dids(A)).toEqual([A, 'empty', 'empty']);
    expect(v.queue).toEqual([B]);
  });

  it('shows people a viewer can’t see in the arcade as "someone"', () => {
    const t = arcade(SKEE_BALL_RULES);
    for (const d of [A, B, C, D]) t.enter(d);
    t.hide(D, A);
    t.hide(B, D);
    t.join(A);
    t.join(B);
    t.go(A);
    t.play(A, FIFTY);
    vi.advanceTimersByTime(SKEE_BALL_ROUND_MS);
    t.join(C);
    t.join(D);
    expect(t.dids(D)).toEqual([null, B, C]);
    expect(t.view(D).lastWinners).toEqual([null]);
    expect(t.view(B).queue).toEqual([null]);
    expect(t.view(C).queue).toEqual([D]);
    // Everyone always sees themselves.
    t.hide(A, A);
    t.leave(A);
    t.join(A);
    expect(t.view(A).queue).toEqual([A]);
  });

  it('answers a look with the machine, to just that person', () => {
    const t = arcade(SKEE_BALL_RULES);
    for (const d of [A, B]) t.enter(d);
    t.race.command(t.ws(A), A, { action: 'look' });
    expect(t.sent(A)).toHaveLength(1);
    expect(t.sent(B)).toHaveLength(0);
  });
});

describe('ArcadeRace (basketball)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('plays a shootout to the buzzer: two a basket, three at the end', () => {
    const t = arcade(BASKETBALL_RULES);
    for (const d of [A, B]) t.enter(d);
    t.join(A);
    t.join(B);
    t.go(A);
    expect(playBasketballShot(SWISH, SEED).made).toBe(true);
    t.play(A, SWISH);
    vi.advanceTimersByTime(BASKETBALL_SHOT_GAP_MS);
    t.play(A, BRICK);
    t.play(B, SWISH);
    expect(t.view(A).lanes[0]?.score).toBe(2);
    expect(t.view(A).lanes[0]?.thrown).toBe(2);
    vi.advanceTimersByTime(BASKETBALL_ROUND_MS - BASKETBALL_HOT_MS);
    t.play(A, SWISH); // the last ten seconds
    expect(t.view(A).lanes[0]?.score).toBe(5);
    vi.advanceTimersByTime(BASKETBALL_HOT_MS);
    expect(t.view(A).phase).toBe('idle');
    expect(t.view(A).lastWinners).toEqual([A]);
  });

  it('has no ball limit, but holds each player to the gap between shots', () => {
    const t = arcade(BASKETBALL_RULES);
    t.enter(A);
    t.join(A);
    t.go(A);
    for (let i = 0; i < 30; i++) {
      t.play(A, SWISH);
      vi.advanceTimersByTime(BASKETBALL_SHOT_GAP_MS / 2);
    }
    expect(t.view(A).lanes[0]?.thrown).toBe(15);
    expect(t.view(A).phase).toBe('playing');
  });

  it('refuses out-of-range shots', () => {
    const t = arcade(BASKETBALL_RULES);
    t.enter(A);
    t.join(A);
    t.go(A);
    t.play(A, { angle: 5, power: 50 });
    t.play(A, { angle: 50, power: 101 });
    expect(t.view(A).lanes[0]?.thrown).toBe(0);
  });
});
