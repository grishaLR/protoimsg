import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { WebSocket } from 'ws';
import { simulate, simulateHurdles } from '@protoimsg/game-sim';
import {
  ARCADE_CABINET_BROADCAST_MS,
  ARCADE_CABINET_FINISH_MS,
  ARCADE_CABINET_IDLE_MS,
  type ArcadeCabinetId,
  type ArcadeCabinetInputs,
  type ArcadeCabinetView,
  type ServerMessage,
  mergeCabinetView,
} from '@protoimsg/shared';
import {
  ArcadeCabinet,
  CABINET_MAX_INPUTS,
  CABINET_RECONNECT_MS,
  type ArcadeCabinetHost,
  type CabinetRuns,
} from './arcade-cabinet.js';

const A = 'did:plc:a';
const B = 'did:plc:b';
const C = 'did:plc:c';
const SEED = 7;
const TICK_MS = 1000 / 60;

/** A pretend arcade with one cabinet in it, and a pretend run store. */
function arcade(station: ArcadeCabinetId) {
  const sockets = new Map<string, WebSocket>();
  const sent = new Map<WebSocket, ArcadeCabinetView[]>();
  const hidden = new Set<string>(); // "viewer|did" pairs the viewer can't see
  const tickets = new Map<string, { seed: number; did: string; system: string }>();
  const enter = (did: string) => {
    const ws = { did } as unknown as WebSocket;
    sockets.set(did, ws);
    sent.set(ws, []);
    return ws;
  };
  const host: ArcadeCabinetHost = {
    watchers: () => [...sockets.entries()].map(([did, ws]) => ({ ws, did })),
    canSee: (viewer, did) => !hidden.has(`${(viewer as unknown as { did: string }).did}|${did}`),
    blocked: () => false,
    send: (ws, msg: ServerMessage) => {
      if (msg.type === 'arcade_cabinet_state') sent.get(ws)?.push(msg.data);
    },
  };
  const runs: CabinetRuns = { peek: (id) => Promise.resolve(tickets.get(id) ?? null) };
  const cabinet = new ArcadeCabinet(host, station);
  const ws = (did: string) => {
    const s = sockets.get(did);
    if (!s) throw new Error(`${did} isn't in the arcade`);
    return s;
  };
  return {
    cabinet,
    enter,
    hidden,
    tickets,
    leave: (did: string) => {
      sockets.delete(did);
      cabinet.leaveArcade(did);
    },
    start: (did: string, runId: string) =>
      cabinet.start(ws(did), did, runId, runs, () => sockets.has(did)),
    /** A batch from `did`'s socket, following on from the log so far (as their client sends it). */
    input: (did: string, ticks: number, batch: ArcadeCabinetInputs, from?: number) =>
      cabinet.input(ws(did), did, ticks, from ?? logLength(cabinet), batch),
    end: (did: string, score: number) => cabinet.end(ws(did), did, score),
    /** What `did` was last told (after any throttled broadcast has gone out). */
    seen: (did: string) => {
      vi.advanceTimersByTime(ARCADE_CABINET_BROADCAST_MS);
      return sent.get(ws(did))?.at(-1);
    },
    sentCount: (did: string) => sent.get(ws(did))?.length ?? 0,
    /** Everything `did` was told, folded together as their screen does (updates carry only what's new). */
    merged: (did: string) => {
      vi.advanceTimersByTime(ARCADE_CABINET_BROADCAST_MS);
      let had: ArcadeCabinetView | undefined;
      for (const v of sent.get(ws(did)) ?? []) {
        const next = mergeCabinetView(had, v);
        if (!next) throw new Error('an update that does not follow on');
        had = next;
      }
      return had;
    },
  };
}

/** How many inputs the cabinet's run has (what its player's client counts as sent). */
function logLength(cabinet: ArcadeCabinet): number {
  return (
    (cabinet as unknown as { run: { inputs: { inputs: unknown[] } } | null }).run?.inputs.inputs
      .length ?? 0
  );
}

describe('ArcadeCabinet', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('start', () => {
    it("puts a run up on the player's own ticket for this game, with the ticket's seed and speed", async () => {
      const a = arcade('hurdles');
      a.enter(A);
      a.enter(B);
      a.tickets.set('run-a', { seed: SEED, did: A, system: 'hurdles_faster' });
      expect(await a.start(A, 'run-a')).toBe(true);
      const view = a.seen(B);
      expect(view).toMatchObject({
        station: 'hurdles',
        player: A,
        playing: true,
        difficulty: 'faster',
        seed: SEED,
        ticks: 0,
        inputs: [],
      });
      expect(view?.startedAt).toBe(view?.serverNow);
    });

    it("refuses someone else's ticket, another game's, and a spent one", async () => {
      const a = arcade('hopper');
      a.enter(A);
      a.tickets.set('run-b', { seed: SEED, did: B, system: 'hopper_fast' });
      a.tickets.set('run-hurdles', { seed: SEED, did: A, system: 'hurdles_fast' });
      expect(await a.start(A, 'run-b')).toBe(false);
      expect(await a.start(A, 'run-hurdles')).toBe(false);
      expect(await a.start(A, 'gone')).toBe(false);
      expect(a.seen(A)).toBeUndefined();
    });

    it('lets one player at a time: a second start is refused until the run ends', async () => {
      const a = arcade('hurdles');
      a.enter(A);
      a.enter(B);
      a.tickets.set('run-a', { seed: SEED, did: A, system: 'hurdles_fast' });
      a.tickets.set('run-b', { seed: SEED, did: B, system: 'hurdles_fast' });
      expect(await a.start(A, 'run-a')).toBe(true);
      expect(await a.start(B, 'run-b')).toBe(false);
      expect(a.seen(B)?.player).toBe(A);
      // The player starting again (a new run of theirs) is fine.
      expect(await a.start(A, 'run-a')).toBe(true);
      const dies = simulateHurdles(SEED, 'fast', []);
      vi.advanceTimersByTime(dies.ticks * TICK_MS);
      a.input(A, dies.ticks, { station: 'hurdles', inputs: [] });
      a.end(A, dies.score);
      expect(await a.start(B, 'run-b')).toBe(true);
    });

    it('is refused if the player left while their ticket was being read', async () => {
      const a = arcade('hurdles');
      a.enter(A);
      a.tickets.set('run-a', { seed: SEED, did: A, system: 'hurdles_fast' });
      const pending = a.start(A, 'run-a');
      a.leave(A);
      expect(await pending).toBe(false);
    });
  });

  describe('input', () => {
    async function playing(station: ArcadeCabinetId) {
      const a = arcade(station);
      a.enter(A);
      a.enter(B);
      a.tickets.set('run', { seed: SEED, did: A, system: `${station}_fast` });
      await a.start(A, 'run');
      return a;
    }

    it('appends batches in order and carries the whole log so far', async () => {
      const a = await playing('hopper');
      vi.advanceTimersByTime(1000);
      a.input(A, 30, { station: 'hopper', inputs: [{ t: 3, l: true, r: false }] });
      a.input(A, 50, {
        station: 'hopper',
        inputs: [
          { t: 30, l: false, r: false },
          { t: 40, l: false, r: true },
        ],
      });
      // Each update carries only what's new: together, the whole log.
      expect(a.seen(B)?.from).toBeGreaterThan(0);
      const view = a.merged(B);
      expect(view?.ticks).toBe(50);
      expect(view?.inputs).toEqual([
        { t: 3, l: true, r: false },
        { t: 30, l: false, r: false },
        { t: 40, l: false, r: true },
      ]);
    });

    it("ignores batches from anyone who isn't the player", async () => {
      const a = await playing('hurdles');
      vi.advanceTimersByTime(1000);
      expect(a.input(B, 10, { station: 'hurdles', inputs: [5] })).toBe(false);
      expect(a.seen(B)).toMatchObject({ playing: true, inputs: [], ticks: 0 });
    });

    it.each([
      ['a jump before the last one', [20, 30], [25]],
      ['the same jump twice', [20, 30], [30]],
      ['a jump past how far they say they got', [20], [70]],
    ])('takes the run off the screen for %s', async (_why, first, second) => {
      const a = await playing('hurdles');
      vi.advanceTimersByTime(1000);
      a.input(A, 40, { station: 'hurdles', inputs: first });
      a.input(A, 60, { station: 'hurdles', inputs: second });
      expect(a.seen(B)).toMatchObject({ playing: false, player: null, seed: null, inputs: [] });
    });

    it('takes the run off for going backwards, or further than the clock allows', async () => {
      const a = await playing('hurdles');
      vi.advanceTimersByTime(1000);
      a.input(A, 40, { station: 'hurdles', inputs: [] });
      a.input(A, 30, { station: 'hurdles', inputs: [] });
      expect(a.seen(B)?.playing).toBe(false);

      const b = await playing('hurdles');
      vi.advanceTimersByTime(1000);
      // A second (plus the start's slack) is nowhere near 10 000 ticks.
      b.input(A, 10_000, { station: 'hurdles', inputs: [] });
      expect(b.seen(B)?.playing).toBe(false);
    });

    it('takes the run off past the most inputs a run can have', async () => {
      const a = await playing('hopper');
      // Long enough on the clock for the ticks below, kept alive the while.
      for (let s = 0; s < 300; s += 5) {
        vi.advanceTimersByTime(5000);
        a.input(A, 0, { station: 'hopper', inputs: [] });
      }
      const batch = (from: number) =>
        Array.from({ length: 2000 }, (_, i) => ({ t: from + i, l: i % 2 === 0, r: false }));
      for (let n = 0; n * 2000 < CABINET_MAX_INPUTS; n++) {
        a.input(A, (n + 1) * 2000, { station: 'hopper', inputs: batch(n * 2000) });
      }
      expect(a.merged(B)?.inputs).toHaveLength(CABINET_MAX_INPUTS);
      a.input(A, CABINET_MAX_INPUTS + 10, {
        station: 'hopper',
        inputs: [{ t: CABINET_MAX_INPUTS + 1, l: false, r: false }],
      });
      expect(a.seen(B)?.playing).toBe(false);
    });

    it('takes the run off when batches flood in', async () => {
      const a = await playing('hurdles');
      vi.advanceTimersByTime(1000);
      for (let i = 0; i < 25; i++) a.input(A, i, { station: 'hurdles', inputs: [] });
      expect(a.seen(B)?.playing).toBe(false);
    });

    it('tells the arcade about four times a second, however often batches come', async () => {
      const a = await playing('hurdles');
      a.seen(B);
      const before = a.sentCount(B);
      for (let i = 1; i <= 8; i++) {
        vi.advanceTimersByTime(TICK_MS * 8);
        a.input(A, i * 8, { station: 'hurdles', inputs: [] });
      }
      vi.advanceTimersByTime(ARCADE_CABINET_BROADCAST_MS);
      // ~1.07 s of batches every ~133 ms: at most one message per 250 ms (plus the trailing one).
      expect(a.sentCount(B) - before).toBeLessThanOrEqual(6);
      expect(a.seen(B)?.ticks).toBe(64);
    });
  });

  describe('end', () => {
    it('drops a run whose claimed score differs from the replay (the log is not the run played)', async () => {
      const a = arcade('hurdles');
      a.enter(A);
      a.enter(B);
      a.tickets.set('run', { seed: SEED, did: A, system: 'hurdles_fast' });
      await a.start(A, 'run');
      const real = simulateHurdles(SEED, 'fast', []);
      vi.advanceTimersByTime(real.ticks * TICK_MS);
      a.input(A, real.ticks, { station: 'hurdles', inputs: [] });
      a.end(A, real.score + 1);
      expect(a.seen(B)).toMatchObject({ playing: false, player: null, last: null });
    });

    it('drops a run when a batch went missing on the way', async () => {
      const a = arcade('hurdles');
      a.enter(A);
      a.enter(B);
      a.tickets.set('run', { seed: SEED, did: A, system: 'hurdles_fast' });
      await a.start(A, 'run');
      vi.advanceTimersByTime(1000);
      a.input(A, 20, { station: 'hurdles', inputs: [5] });
      // The next batch says one input came before it was lost: two did.
      a.input(A, 40, { station: 'hurdles', inputs: [30] }, 2);
      expect(a.seen(B)?.playing).toBe(false);
    });

    it('caps a batch at what the ticks it covers could hold', async () => {
      const a = arcade('hopper');
      a.enter(A);
      a.enter(B);
      a.tickets.set('run', { seed: SEED, did: A, system: 'hopper_fast' });
      await a.start(A, 'run');
      vi.advanceTimersByTime(1000);
      const flood = Array.from({ length: 40 }, () => ({ t: 1, l: true, r: false }));
      a.input(A, 2, { station: 'hopper', inputs: flood });
      expect(a.seen(B)?.playing).toBe(false);
    });

    it('takes input only from the tab that started the run', async () => {
      const a = arcade('hurdles');
      a.enter(A);
      a.enter(B);
      a.tickets.set('run', { seed: SEED, did: A, system: 'hurdles_fast' });
      await a.start(A, 'run');
      vi.advanceTimersByTime(1000);
      const otherTab = { did: A } as unknown as WebSocket;
      expect(a.cabinet.input(otherTab, A, 30, 0, { station: 'hurdles', inputs: [] })).toBe(false);
      expect(a.seen(B)?.playing).toBe(true);
    });

    it("shows the server's replay of the inputs as the last result", async () => {
      const a = arcade('hurdles');
      a.enter(A);
      a.enter(B);
      a.tickets.set('run', { seed: SEED, did: A, system: 'hurdles_fast' });
      await a.start(A, 'run');
      const jumps = [60, 120];
      const real = simulateHurdles(SEED, 'fast', jumps);
      expect(real.died).toBe(true);
      vi.advanceTimersByTime(real.ticks * TICK_MS);
      a.input(A, real.ticks, { station: 'hurdles', inputs: jumps });
      a.end(A, real.score);
      // Stays up (through to the tick it ended) so screens can play it out...
      expect(a.merged(B)).toMatchObject({
        playing: false,
        player: A,
        ticks: real.ticks,
        inputs: jumps,
        last: { player: A, score: real.score },
      });
      // ...then the attract screen, with the result.
      vi.advanceTimersByTime(ARCADE_CABINET_FINISH_MS);
      expect(a.seen(B)).toMatchObject({
        playing: false,
        player: null,
        seed: null,
        inputs: [],
        last: { player: A, score: real.score },
      });
    });

    it("records no result for inputs that don't end the run within the time played", async () => {
      const a = arcade('hopper');
      a.enter(A);
      a.tickets.set('run', { seed: SEED, did: A, system: 'hopper_fast' });
      await a.start(A, 'run');
      // Nothing pressed: on this seed the hopper bounces in place and never falls.
      expect(simulate(SEED, 'fast', [], 20_000).died).toBe(false);
      vi.advanceTimersByTime(5000);
      a.input(A, 300, { station: 'hopper', inputs: [] });
      a.end(A, 1234);
      expect(a.seen(A)).toMatchObject({ playing: false, player: null, last: null });
    });

    it('replays Hopper too', async () => {
      const a = arcade('hopper');
      a.enter(A);
      a.tickets.set('run', { seed: SEED, did: A, system: 'hopper_fast' });
      await a.start(A, 'run');
      const log = [{ t: 0, l: true, r: false }];
      const real = simulate(SEED, 'fast', log);
      expect(real.died).toBe(true);
      vi.advanceTimersByTime(real.ticks * TICK_MS);
      a.input(A, real.ticks, { station: 'hopper', inputs: log });
      a.end(A, real.score);
      expect(a.seen(A)?.last).toEqual({ player: A, score: real.score });
    });
  });

  describe('masking', () => {
    it("shows a player the viewer can't see as someone, and you always see yourself", async () => {
      const a = arcade('hurdles');
      a.enter(A);
      a.enter(B);
      a.enter(C);
      a.hidden.add(`${B}|${A}`);
      a.hidden.add(`${A}|${A}`); // canSee may say no about yourself; you're still you
      a.tickets.set('run', { seed: SEED, did: A, system: 'hurdles_fast' });
      await a.start(A, 'run');
      expect(a.seen(B)?.player).toBeNull();
      expect(a.seen(C)?.player).toBe(A);
      expect(a.seen(A)?.player).toBe(A);
      const real = simulateHurdles(SEED, 'fast', []);
      vi.advanceTimersByTime(real.ticks * TICK_MS);
      a.input(A, real.ticks, { station: 'hurdles', inputs: [] });
      a.end(A, real.score);
      expect(a.seen(B)?.last).toEqual({ player: null, score: real.score });
      expect(a.seen(C)?.last).toEqual({ player: A, score: real.score });
    });
  });

  describe('leaving and going quiet', () => {
    async function playing() {
      const a = arcade('hurdles');
      a.enter(A);
      a.enter(B);
      a.tickets.set('run', { seed: SEED, did: A, system: 'hurdles_fast' });
      await a.start(A, 'run');
      return a;
    }

    it("takes a player's run off after the grace when they leave the arcade", async () => {
      const a = await playing();
      a.leave(A);
      expect(a.seen(B)?.playing).toBe(true);
      vi.advanceTimersByTime(CABINET_RECONNECT_MS);
      expect(a.seen(B)).toMatchObject({ playing: false, player: null });
    });

    it('keeps the run for a player back within the grace', async () => {
      const a = await playing();
      a.leave(A);
      vi.advanceTimersByTime(1000);
      const ws = a.enter(A);
      a.cabinet.greet(ws, A);
      // Playing on, past when the grace would have run out.
      for (let i = 1; i <= 6; i++) {
        vi.advanceTimersByTime(CABINET_RECONNECT_MS / 4);
        a.input(A, i * 10, { station: 'hurdles', inputs: [] });
      }
      expect(a.seen(B)).toMatchObject({ playing: true, player: A, ticks: 60 });
    });

    it('keeps the grace whole: quiet because they are gone is not idle', async () => {
      const a = await playing();
      a.leave(A);
      // Longer than the idle limit, inside the grace.
      vi.advanceTimersByTime(15_000);
      expect(ARCADE_CABINET_IDLE_MS).toBeLessThan(15_000);
      const ws = a.enter(A);
      a.cabinet.greet(ws, A);
      a.input(A, 30, { station: 'hurdles', inputs: [] });
      expect(a.seen(B)).toMatchObject({ playing: true, player: A, ticks: 30 });
    });

    it('takes the run off when the player goes quiet', async () => {
      const a = await playing();
      vi.advanceTimersByTime(ARCADE_CABINET_IDLE_MS - 1000);
      a.input(A, 30, { station: 'hurdles', inputs: [] });
      vi.advanceTimersByTime(ARCADE_CABINET_IDLE_MS - 1000);
      expect(a.seen(B)?.playing).toBe(true);
      vi.advanceTimersByTime(1000);
      expect(a.seen(B)).toMatchObject({ playing: false, player: null, last: null });
    });
  });
});
