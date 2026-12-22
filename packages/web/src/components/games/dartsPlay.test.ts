import { describe, expect, it } from 'vitest';
import {
  dartsScoreAt,
  throwDart,
  DARTS_AIM_MAX,
  DARTS_SWEET_POWER,
  type DartHit,
  type DartThrow,
} from '@protoimsg/game-sim';
import {
  dartboardPaint,
  dartsCrosshair,
  dartsGaugePower,
  dartsOutcome,
  dartsStanding,
  dartsStep,
  dartsTotal,
  DARTS_GAUGE_PERIOD_MS,
} from './dartsPlay';

const thrown = (aimX: number, aimY: number): DartThrow => ({
  aimX,
  aimY,
  power: DARTS_SWEET_POWER,
});
const T20 = thrown(0, -1030);
const BULL = thrown(0, 0);
const last = (seq: number, t: DartThrow) => ({ seq, seat: 0, throw: t, hit: throwDart(t) });

describe('the gauge', () => {
  it('sweeps empty, full, empty, and round again', () => {
    expect(dartsGaugePower(0)).toBe(1);
    expect(dartsGaugePower(DARTS_GAUGE_PERIOD_MS / 4)).toBe(50);
    expect(dartsGaugePower(DARTS_GAUGE_PERIOD_MS / 2)).toBe(100);
    expect(dartsGaugePower((DARTS_GAUGE_PERIOD_MS * 3) / 4)).toBe(50);
    expect(dartsGaugePower(DARTS_GAUGE_PERIOD_MS * 2.5)).toBe(100);
  });
});

describe('the crosshair', () => {
  it('is the target plus the sway, in whole units', () => {
    expect(dartsCrosshair({ x: 100, y: -200 }, { x: 30.4, y: -7 })).toEqual({ x: 130, y: -207 });
  });

  it('never goes past the limit the server allows', () => {
    const at = dartsCrosshair({ x: DARTS_AIM_MAX, y: -DARTS_AIM_MAX }, { x: 130, y: -130 });
    expect(at).toEqual({ x: DARTS_AIM_MAX, y: -DARTS_AIM_MAX });
  });
});

describe("the board's colours", () => {
  it('match what each spot scores', () => {
    expect(dartboardPaint(0, 0, 10)).toBe('red');
    expect(dartboardPaint(-60, -100, 10)).toBe('green');
    expect(dartboardPaint(0, -500, 10)).toBe('black');
    expect(dartboardPaint(0, -1030, 10)).toBe('red');
    expect(dartboardPaint(0, -1660, 10)).toBe('red');
    // The 1, next door: cream, with green rings.
    expect(dartsScoreAt(300, -950).number).toBe(1);
    expect(dartboardPaint(300, -900, 10)).toBe('cream');
    expect(dartboardPaint(318, -980, 10)).toBe('green');
    expect(dartboardPaint(0, -1800, 10)).toBe('surround');
    expect(dartboardPaint(0, -1950, 10)).toBeNull();
  });

  it('has wire where the next pixel is another bed', () => {
    expect(dartboardPaint(0, 1065, 10)).toBe('wire');
  });
});

describe('a board from the server', () => {
  it('snaps to the first one, even with a dart just thrown', () => {
    expect(dartsStep({ seq: null, pending: null }, { seq: 1, lastThrow: last(1, T20) }, true)).toBe(
      'snap',
    );
  });

  it("plays out someone else's dart", () => {
    expect(dartsStep({ seq: 4, pending: null }, { seq: 5, lastThrow: last(5, T20) }, false)).toBe(
      'play',
    );
  });

  it('confirms ours without playing it twice', () => {
    expect(dartsStep({ seq: 4, pending: T20 }, { seq: 5, lastThrow: last(5, T20) }, true)).toBe(
      'confirm',
    );
  });

  it("plays the server's dart when it isn't the one we threw", () => {
    expect(dartsStep({ seq: 4, pending: BULL }, { seq: 5, lastThrow: last(5, T20) }, true)).toBe(
      'play',
    );
  });

  it('ignores repeats, and waits while ours is on its way', () => {
    const same = { seq: 5, lastThrow: last(5, T20) };
    expect(dartsStep({ seq: 5, pending: null }, same, true)).toBe('match');
    expect(dartsStep({ seq: 5, pending: BULL }, same, true)).toBe('wait');
  });

  it('takes ours back once the turn has gone', () => {
    const same = { seq: 5, lastThrow: last(5, T20) };
    expect(dartsStep({ seq: 5, pending: BULL }, same, false)).toBe('refused');
  });

  it('snaps when more than one behind, or when the count went back', () => {
    expect(dartsStep({ seq: 5, pending: null }, { seq: 7, lastThrow: last(7, T20) }, true)).toBe(
      'snap',
    );
    expect(dartsStep({ seq: 5, pending: null }, { seq: 0, lastThrow: null }, true)).toBe('snap');
    // One ahead, but a new game has started since: there's no dart to play.
    expect(dartsStep({ seq: 5, pending: null }, { seq: 6, lastThrow: null }, true)).toBe('snap');
  });
});

describe('the darts in the board', () => {
  const a: DartHit = throwDart(T20);
  const b: DartHit = throwDart(BULL);

  it("are this visit's, else the last visit's, else none", () => {
    expect(dartsStanding({ visit: [a], lastVisit: { hits: [b] } }, [])).toEqual([a]);
    expect(dartsStanding({ visit: [], lastVisit: { hits: [b] } }, [])).toEqual([b]);
    expect(dartsStanding({ visit: [], lastVisit: null }, [a])).toEqual([]);
  });

  it('add up', () => {
    expect(dartsTotal([])).toBe(0);
    expect(dartsTotal([throwDart(T20), throwDart(BULL)])).toBe(110);
  });

  it('stay up when the game is over', () => {
    expect(dartsStanding(null, [a, b])).toEqual([a, b]);
  });

  it('say whether the leg was just won', () => {
    expect(dartsOutcome({ game: null, lastWinner: { did: null } })).toBe('win');
    expect(dartsOutcome({ game: null, lastWinner: null })).toBeNull();
  });
});
