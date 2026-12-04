import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import i18n from 'i18next';
import {
  HopperSim,
  HurdlesSim,
  HURDLES_PLAYER_X,
  simulate,
  simulateHurdles,
  type HopperInputLog,
  type HurdlesInputLog,
} from '@protoimsg/game-sim';
import type { ArcadeCabinetView } from '@protoimsg/shared';
import { CabinetWatch } from './CabinetWatch';
import en from '../../locales/en/common.json';

vi.mock('../../lib/config', () => ({ API_URL: '' }));
// The watched player's own sprite: none here (the game's runner is drawn).
vi.mock('../../lib/actor-sprite', () => ({
  NORMALIZED_SPRITE: {},
  currentSpriteUrl: () => Promise.reject(new Error('no sprite in tests')),
}));

// A canvas whose 2D context draws nothing (the replay is what's under test).
function fakeCanvas(): HTMLCanvasElement {
  const noop = () => {};
  const ctx: Record<string | symbol, unknown> = new Proxy(
    {},
    {
      get: (_t, k) => {
        if (k === 'measureText') return () => ({ width: 10 });
        if (k === 'createRadialGradient') return () => ({ addColorStop: noop });
        return noop;
      },
      set: () => true,
    },
  );
  return { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
}

beforeAll(async () => {
  await i18n.init({ lng: 'en', defaultNS: 'common', resources: { en: { common: en } } });
  vi.stubGlobal(
    'Image',
    class {
      src = '';
      onload: (() => void) | null = null;
    },
  );
  vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const SEED = 12345;

/** A Hurdles run played live by a simple bot: jump when a flower is close. */
function playHurdles(): { log: HurdlesInputLog; sim: HurdlesSim } {
  const sim = new HurdlesSim(SEED, 'fast');
  const log: HurdlesInputLog = [];
  while (!sim.state.dead && sim.state.tick < 20_000) {
    const near = sim.state.obs.some(
      (o) => o.kind === 'flower' && o.x > HURDLES_PLAYER_X + 30 && o.x < HURDLES_PLAYER_X + 60,
    );
    const jump = near && sim.state.grounded;
    if (jump) log.push(sim.state.tick);
    sim.step(jump);
  }
  return { log, sim };
}

/** A Hopper run played live: drifting one way, then the other. */
function playHopper(): { log: HopperInputLog; sim: HopperSim } {
  const sim = new HopperSim(SEED, 'faster');
  const log: HopperInputLog = [];
  const held = { left: false, right: false };
  while (!sim.state.dead && sim.state.tick < 20_000) {
    const phase = Math.floor(sim.state.tick / 45) % 3;
    const want = { left: phase === 0, right: phase === 2 };
    if (want.left !== held.left || want.right !== held.right) {
      log.push({ t: sim.state.tick, l: want.left, r: want.right });
      held.left = want.left;
      held.right = want.right;
    }
    sim.step(held);
  }
  return { log, sim };
}

function view(
  station: 'hopper' | 'hurdles',
  inputs: HopperInputLog | HurdlesInputLog,
  over: Partial<ArcadeCabinetView>,
): ArcadeCabinetView {
  const base = {
    from: 0,
    player: 'did:plc:a',
    playing: true,
    difficulty: station === 'hopper' ? ('faster' as const) : ('fast' as const),
    seed: SEED,
    ticks: 0,
    startedAt: 1_000,
    serverNow: 1_000,
    last: null,
    ...over,
  };
  return station === 'hopper'
    ? { ...base, station, inputs: inputs as HopperInputLog }
    : { ...base, station, inputs: inputs as HurdlesInputLog };
}

const nameOf = (did: string | null) => did ?? 'someone';

/** Run the screen's frames for a while (a frame every 16 ms from `from`). */
function frames(watch: CabinetWatch, from: number, n: number): number {
  let now = from;
  for (let i = 0; i < n; i++) {
    now += 16;
    watch.tick(now);
  }
  return now;
}

describe('CabinetWatch', () => {
  it("replays a recorded Hurdles run to the same end as the live sim, and the server's replay", () => {
    const live = playHurdles();
    expect(live.sim.state.dead).toBe(true);
    const server = simulateHurdles(SEED, 'fast', live.log);
    const watch = new CabinetWatch(fakeCanvas(), 'hurdles');
    // Arriving late: the run's been going long enough for all of it.
    const elapsed = (live.sim.state.tick + 600) * (1000 / 60);
    watch.show(
      view('hurdles', live.log, { ticks: live.sim.state.tick, serverNow: 1_000 + elapsed }),
      nameOf,
    );
    frames(watch, performance.now(), 60);
    expect(watch.replay).toEqual(live.sim.state);
    expect(watch.replay?.score).toBe(server.score);
    watch.destroy();
  });

  it('replays a recorded Hopper run to the same end as the live sim', () => {
    const live = playHopper();
    const server = simulate(SEED, 'faster', live.log, live.sim.state.tick);
    const watch = new CabinetWatch(fakeCanvas(), 'hopper');
    const elapsed = (live.sim.state.tick + 600) * (1000 / 60);
    watch.show(
      view('hopper', live.log, { ticks: live.sim.state.tick, serverNow: 1_000 + elapsed }),
      nameOf,
    );
    frames(watch, performance.now(), 60);
    expect(watch.replay).toEqual(live.sim.state);
    expect(watch.replay?.score).toBe(server.score);
    watch.destroy();
  });

  it('never runs ahead of the inputs that have arrived, and catches up when more come', () => {
    const live = playHurdles();
    const watch = new CabinetWatch(fakeCanvas(), 'hurdles');
    const total = live.sim.state.tick;
    const early = live.log.filter((t) => t < 100);
    const elapsed = (total + 600) * (1000 / 60);
    watch.show(view('hurdles', early, { ticks: 100, serverNow: 1_000 + elapsed }), nameOf);
    let now = frames(watch, performance.now(), 60);
    expect(watch.replay?.tick).toBe(100);
    // The stream lags: the screen holds.
    expect(watch.tick(now + 16)).toBe(false);
    now += 16;
    // The rest arrives (the run's over): played out to its end.
    watch.show(
      view('hurdles', live.log, { ticks: total, playing: false, serverNow: 1_000 + elapsed }),
      nameOf,
    );
    frames(watch, now, 2 * total);
    expect(watch.replay).toEqual(live.sim.state);
    watch.destroy();
  });

  it("keeps pace with the player's reports (a little behind), at the clock's speed", () => {
    const live = playHurdles();
    const watch = new CabinetWatch(fakeCanvas(), 'hurdles');
    const upTo = (ticks: number) =>
      view(
        'hurdles',
        live.log.filter((t) => t < ticks),
        { ticks, serverNow: 1_000 + ticks * (1000 / 60) },
      );
    // Two seconds in.
    watch.show(upTo(120), nameOf);
    const t0 = performance.now();
    watch.tick(t0);
    const at = watch.replay?.tick ?? 0;
    expect(at).toBeGreaterThan(60);
    expect(at).toBeLessThan(120);
    // Reports every half second; a second later, about 60 ticks on.
    let now = frames(watch, t0, 31);
    watch.show(upTo(150), nameOf);
    now = frames(watch, now, 31);
    watch.show(upTo(180), nameOf);
    watch.tick(now + 1);
    const later = watch.replay?.tick ?? 0;
    expect(later - at).toBeGreaterThanOrEqual(55);
    expect(later - at).toBeLessThanOrEqual(66);
    watch.destroy();
  });

  it("shows the attract screen between runs, and doesn't watch a run that's already over", () => {
    const live = playHurdles();
    const watch = new CabinetWatch(fakeCanvas(), 'hurdles');
    watch.show(null, nameOf);
    expect(watch.replay).toBeNull();
    expect(watch.tick(performance.now())).toBe(true);
    watch.show(view('hurdles', live.log, { ticks: live.sim.state.tick, playing: false }), nameOf);
    expect(watch.replay).toBeNull();
    watch.destroy();
  });
});
