import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dartsAfterThrow, newDartsGame, throwDart, type DartThrow } from '@protoimsg/game-sim';
import { DARTS_FLIGHT_MS, type DartsBoardView, type DartsGameWire } from '@protoimsg/shared';
import {
  DARTS_CANVAS_H,
  DARTS_CANVAS_W,
  DARTS_PULL_MS,
  DartsEngine,
  type DartsView,
} from './DartsEngine';

// The engine with nothing drawn and time in our hands: what it sends, and
// when it lets you throw again.

/** What the engine listens for on its canvas, to point with. */
const pointer = new Map<string, (e: unknown) => void>();

function fakeCanvas(): HTMLCanvasElement {
  const noop = () => {};
  const ctx: Record<string | symbol, unknown> = new Proxy(
    {},
    {
      get: (_t, k) => {
        if (k === 'createImageData') {
          return (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) });
        }
        return noop;
      },
      set: () => true,
    },
  );
  return {
    width: 0,
    height: 0,
    getContext: () => ctx,
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: DARTS_CANVAS_W,
      height: DARTS_CANVAS_H,
    }),
    addEventListener: (type: string, fn: (e: unknown) => void) => pointer.set(type, fn),
    removeEventListener: noop,
  } as unknown as HTMLCanvasElement;
}

let engine: DartsEngine | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal('document', { createElement: fakeCanvas });
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => setTimeout(fn, 16));
  vi.stubGlobal('cancelAnimationFrame', (id: ReturnType<typeof setTimeout>) => {
    clearTimeout(id);
  });
});

afterEach(() => {
  engine?.destroy();
  engine = null;
  // Nothing left running once it's gone.
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function view(
  game: DartsGameWire | null,
  seq: number,
  lastThrow: DartsBoardView['lastThrow'] = null,
  lastWinner: DartsBoardView['lastWinner'] = null,
): DartsBoardView {
  return {
    startScore: 501,
    seats: ['did:plc:a', 'did:plc:b'],
    queue: [],
    you: { seat: 0, queued: null },
    game,
    seq,
    lastThrow,
    turnMsLeft: null,
    lastWinner,
    openStart: false,
  };
}

/** A live board, and a server that takes the last dart sent. */
function setup() {
  const sent: { dart: DartThrow; seq: number }[] = [];
  const views: DartsView[] = [];
  const e = new DartsEngine(fakeCanvas(), (v) => views.push(v), 501, {
    onThrow: (dart, seq) => sent.push({ dart, seq }),
  });
  engine = e;
  let game: DartsGameWire = newDartsGame(2, 501);
  let seq = 7;
  e.applyLive(view(game, seq), true);
  return {
    e,
    sent,
    last: () => views.at(-1),
    /** Start the gauge, and throw 300 ms later. */
    throwOne: () => {
      e.charge();
      vi.advanceTimersByTime(300);
      e.charge();
    },
    accept: () => {
      const dart = sent.at(-1)?.dart;
      if (!dart) throw new Error('nothing sent');
      const hit = throwDart(dart);
      const seat = game.turn;
      game = dartsAfterThrow(game, hit);
      seq++;
      e.applyLive(view(game, seq, { seq, seat, throw: dart, hit }), game.turn === 0);
    },
  };
}

describe('the live dartboard', () => {
  it('throws three in a row, each once the last is confirmed', () => {
    const s = setup();
    for (let i = 0; i < 3; i++) {
      s.throwOne();
      expect(s.sent).toHaveLength(i + 1);
      expect(s.sent[i]?.seq).toBe(7 + i);
      vi.advanceTimersByTime(DARTS_FLIGHT_MS + 50);
      // Landed, but not confirmed: no second dart on the same number.
      s.throwOne();
      expect(s.sent).toHaveLength(i + 1);
      expect(s.last()?.flying).toBe(true);
      s.accept();
      expect(s.last()?.flying).toBe(false);
    }
    // The visit's over: it's the other player's turn.
    s.throwOne();
    expect(s.sent).toHaveLength(3);
  });

  it('waits for a dart confirmed in mid-air to land', () => {
    const s = setup();
    s.throwOne();
    s.accept();
    s.throwOne();
    expect(s.sent).toHaveLength(1);
    vi.advanceTimersByTime(DARTS_FLIGHT_MS);
    s.throwOne();
    expect(s.sent).toHaveLength(2);
  });

  it('holds the aim where a mouse clicks, and follows it again after another click', () => {
    const s = setup();
    const at = (type: string, x: number, pointerType = 'mouse') =>
      pointer.get(type)?.({ clientX: x, clientY: 190, pointerType });
    /** Throw, and say how far across it was aimed (the sway is never more than 130). */
    const aimedAt = () => {
      s.throwOne();
      const x = s.sent.at(-1)?.dart.aimX ?? NaN;
      s.accept();
      vi.advanceTimersByTime(DARTS_FLIGHT_MS + 50);
      return x;
    };
    at('pointerdown', 100);
    at('pointermove', 350); // on the way to the Throw button
    expect(aimedAt()).toBeLessThan(-800);
    at('pointerdown', 100);
    at('pointermove', 350);
    expect(aimedAt()).toBeGreaterThan(400);
    // A finger always points.
    at('pointerdown', 350, 'touch');
    at('pointermove', 100, 'touch');
    expect(aimedAt()).toBeLessThan(-800);
  });

  it("goes back to the server's board when a throw is never confirmed", () => {
    const s = setup();
    s.throwOne();
    vi.advanceTimersByTime(1900);
    expect(s.last()?.flying).toBe(true);
    vi.advanceTimersByTime(200);
    expect(s.last()?.flying).toBe(false);
    s.throwOne();
    expect(s.sent.map((x) => x.seq)).toEqual([7, 7]);
  });

  it('drops the charge when the turn is lost', () => {
    const s = setup();
    s.e.charge();
    expect(s.last()?.charging).toBe(true);
    s.e.applyLive(view({ ...newDartsGame(2, 501), turn: 1, timedOut: true }, 7), false);
    expect(s.last()?.charging).toBe(false);
    s.e.charge();
    s.e.charge();
    expect(s.sent).toHaveLength(0);
  });

  it('pulls a finished visit out by itself, whoever threw it, and not before', () => {
    const s = setup();
    for (let i = 0; i < 3; i++) {
      s.throwOne();
      s.accept();
      vi.advanceTimersByTime(DARTS_FLIGHT_MS + 50);
      expect(s.last()?.pulled).toBe(false);
      // Mid-visit they stay up, however long you take.
      if (i < 2) vi.advanceTimersByTime(DARTS_PULL_MS * 2);
      expect(s.last()?.pulled).toBe(false);
    }
    vi.advanceTimersByTime(DARTS_PULL_MS);
    expect(s.last()?.pulled).toBe(true);
  });

  it('flies the winning dart, though the game has gone', () => {
    const s = setup();
    const dart = { aimX: 0, aimY: 0, power: 70 };
    const won = view(
      null,
      8,
      { seq: 8, seat: 1, throw: dart, hit: throwDart(dart) },
      { did: 'did:plc:b' },
    );
    s.e.applyLive(won, false);
    expect(s.last()?.flying).toBe(true);
    vi.advanceTimersByTime(DARTS_FLIGHT_MS + 50);
    expect(s.last()?.flying).toBe(false);
    // The winning dart isn't pulled out.
    vi.advanceTimersByTime(DARTS_PULL_MS * 2);
    expect(s.last()?.pulled).toBe(false);
    // The same board again: nothing new to fly.
    s.e.applyLive(won, false);
    expect(s.last()?.flying).toBe(false);
  });
});

describe('practice', () => {
  function practise(practice: 301 | 'free') {
    const views: DartsView[] = [];
    const e = new DartsEngine(fakeCanvas(), (v) => views.push(v), practice);
    engine = e;
    return {
      e,
      last: () => views.at(-1),
      throwOne: () => {
        e.charge();
        vi.advanceTimersByTime(630);
        e.charge();
        vi.advanceTimersByTime(DARTS_FLIGHT_MS + 50);
      },
    };
  }

  it('counts a leg down, and starts again', () => {
    const p = practise(301);
    p.throwOne();
    const hit = p.last()?.standing[0];
    expect(p.last()?.game?.scores[0]).toBe(301 - (hit?.points ?? 0));
    expect(p.last()?.thrown).toBe(1);
    p.e.restart();
    expect(p.last()?.game?.scores[0]).toBe(301);
    expect(p.last()?.thrown).toBe(0);
    expect(p.last()?.standing).toEqual([]);
  });

  it.each([301, 'free'] as const)('pulls the darts out before the next visit (%s)', (what) => {
    const p = practise(what);
    for (let i = 0; i < 3; i++) p.throwOne();
    expect(p.last()?.standing).toHaveLength(3);
    expect(p.last()?.pulled).toBe(false);
    // Straight back to the line: they come out as the gauge starts.
    p.e.charge();
    expect(p.last()?.pulled).toBe(true);
    vi.advanceTimersByTime(630);
    p.e.charge();
    vi.advanceTimersByTime(DARTS_FLIGHT_MS + 50);
    expect(p.last()?.standing).toHaveLength(1);
    expect(p.last()?.pulled).toBe(false);
  });

  it('clears the board every three free throws', () => {
    const p = practise('free');
    for (const n of [1, 2, 3, 1]) {
      p.throwOne();
      expect(p.last()?.standing).toHaveLength(n);
    }
    expect(p.last()?.game).toBeNull();
    expect(p.last()?.thrown).toBe(4);
  });
});
