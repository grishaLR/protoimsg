import { describe, it, expect } from 'vitest';
import {
  dartsScoreAt,
  dartsSway,
  throwDart,
  DARTS_AIM_MAX,
  DARTS_MAX_POWER,
  DARTS_NUMBERS,
  type DartScore,
} from './darts.js';

// The board as the design lays it out, written down again here so the tests
// don't lean on the numbers they're checking. Tenths of a millimetre, y down.
const CLOCKWISE = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
const BULL = 64;
const OUTER_BULL = 159;
const TREBLE_IN = 990;
const TREBLE_OUT = 1070;
const DOUBLE_IN = 1620;
const DOUBLE_OUT = 1700;

/** The nearest whole point `deg` clockwise of straight up, `r` from the bull. */
function polar(deg: number, r: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  return [Math.round(r * Math.sin(a)), Math.round(-r * Math.cos(a))];
}

/** What a point should score, worked out with angles. */
function expected(x: number, y: number): DartScore {
  const r = Math.hypot(x, y);
  if (r <= BULL) return { bed: 'bull', number: 25, points: 50 };
  if (r <= OUTER_BULL) return { bed: 'outerBull', number: 25, points: 25 };
  if (r > DOUBLE_OUT) return { bed: 'miss', number: 0, points: 0 };
  const deg = (Math.atan2(x, -y) * 180) / Math.PI;
  const number = CLOCKWISE[Math.floor((deg + 369) / 18) % 20] ?? 0;
  if (r > DOUBLE_IN) return { bed: 'double', number, points: number * 2 };
  if (r > TREBLE_IN && r <= TREBLE_OUT) return { bed: 'treble', number, points: number * 3 };
  return { bed: 'single', number, points: number };
}

describe('dartboard', () => {
  it('has the standard numbers, clockwise from the top', () => {
    expect(DARTS_NUMBERS).toEqual(CLOCKWISE);
  });

  it.each(CLOCKWISE.map((n, i) => [n, i * 18] as const))('scores every bed of the %i', (n, deg) => {
    const single = { bed: 'single', number: n, points: n };
    expect(dartsScoreAt(...polar(deg, 500))).toEqual(single);
    expect(dartsScoreAt(...polar(deg, 1030))).toEqual({
      bed: 'treble',
      number: n,
      points: 3 * n,
    });
    expect(dartsScoreAt(...polar(deg, 1350))).toEqual(single);
    expect(dartsScoreAt(...polar(deg, 1660))).toEqual({
      bed: 'double',
      number: n,
      points: 2 * n,
    });
    expect(dartsScoreAt(...polar(deg, 1710)).bed).toBe('miss');
  });

  it('scores the bull and the outer bull all the way round', () => {
    expect(dartsScoreAt(0, 0)).toEqual({ bed: 'bull', number: 25, points: 50 });
    for (let deg = 0; deg < 360; deg += 9) {
      expect(dartsScoreAt(...polar(deg, 40))).toEqual({ bed: 'bull', number: 25, points: 50 });
      expect(dartsScoreAt(...polar(deg, 110))).toEqual({
        bed: 'outerBull',
        number: 25,
        points: 25,
      });
    }
  });

  it('gives a dart on a ring wire to the bed inside it', () => {
    const rings = [
      [BULL, 'bull', 'outerBull'],
      [OUTER_BULL, 'outerBull', 'single'],
      [TREBLE_IN, 'single', 'treble'],
      [TREBLE_OUT, 'treble', 'single'],
      [DOUBLE_IN, 'single', 'double'],
      [DOUBLE_OUT, 'double', 'miss'],
    ] as const;
    // Straight up, right, down and left, where the distance is exact.
    for (const [dx, dy] of [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ] as const) {
      for (const [r, inside, outside] of rings) {
        expect(dartsScoreAt(dx * r, dy * r).bed).toBe(inside);
        expect(dartsScoreAt(dx * (r + 1), dy * (r + 1)).bed).toBe(outside);
      }
    }
    // And off the axes: 3-4-5 triangles land exactly on the wire too.
    expect(dartsScoreAt(1020, 1360).bed).toBe('double');
    expect(dartsScoreAt(1021, 1360).bed).toBe('miss');
    expect(dartsScoreAt(-594, 792).bed).toBe('single');
    expect(dartsScoreAt(-595, 792).bed).toBe('treble');
  });

  it('changes number at the line between each pair of wedges', () => {
    CLOCKWISE.forEach((n, i) => {
      const next = CLOCKWISE[(i + 1) % 20];
      const line = i * 18 + 9;
      expect(dartsScoreAt(...polar(line - 0.1, 1660)).number).toBe(n);
      expect(dartsScoreAt(...polar(line + 0.1, 1660)).number).toBe(next);
      expect(dartsScoreAt(...polar(line - 1, 300)).number).toBe(n);
      expect(dartsScoreAt(...polar(line + 1, 300)).number).toBe(next);
    });
  });

  it('gives a dart exactly on a line to one of the two numbers beside it', () => {
    // The only lines a whole point can sit on are the diagonals.
    expect([18, 4]).toContain(dartsScoreAt(500, -500).number);
    expect([15, 2]).toContain(dartsScoreAt(500, 500).number);
    expect([7, 16]).toContain(dartsScoreAt(-500, 500).number);
    expect([9, 12]).toContain(dartsScoreAt(-500, -500).number);
  });

  it('agrees with the angles everywhere on the board', () => {
    const wrong: string[] = [];
    for (let x = -1801; x <= 1801; x += 7) {
      for (let y = -1801; y <= 1801; y += 7) {
        if (Math.abs(x) === Math.abs(y)) continue; // on a line: either side will do
        const got = dartsScoreAt(x, y);
        const want = expected(x, y);
        if (got.bed !== want.bed || got.number !== want.number || got.points !== want.points) {
          wrong.push(`${x},${y}: ${got.bed} ${got.number}, not ${want.bed} ${want.number}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('scores nothing off the board', () => {
    const miss = { bed: 'miss', number: 0, points: 0 };
    expect(dartsScoreAt(0, -1701)).toEqual(miss);
    expect(dartsScoreAt(1250, 1250)).toEqual(miss);
    expect(dartsScoreAt(-DARTS_AIM_MAX, DARTS_AIM_MAX)).toEqual(miss);
  });
});

describe('a throw', () => {
  it('flies true anywhere in the sweet spot', () => {
    for (const power of [67, 68, 69, 70, 71, 72, 73]) {
      expect(throwDart({ aimX: 0, aimY: -1030, power })).toEqual({
        x: 0,
        y: -1030,
        bed: 'treble',
        number: 20,
        points: 60,
      });
    }
  });

  it('lands lower the softer it is, and higher the harder', () => {
    const at = (power: number) => throwDart({ aimX: 25, aimY: 10, power });
    expect(at(66)).toMatchObject({ x: 25, y: 40 });
    expect(at(65)).toMatchObject({ x: 25, y: 70 });
    expect(at(74)).toMatchObject({ x: 25, y: -20 });
    expect(at(75)).toMatchObject({ x: 25, y: -50 });
    // The ends of the gauge: 67 and 27 points outside the window.
    expect(at(0)).toMatchObject({ x: 25, y: 10 + 67 * 30 });
    expect(at(DARTS_MAX_POWER)).toMatchObject({ x: 25, y: 10 - 27 * 30 });
  });

  it('scores where the dart lands, not where it was aimed', () => {
    // Treble 20, thrown soft: 90 low is out of the treble, into the single.
    expect(throwDart({ aimX: 0, aimY: -1030, power: 64 })).toEqual({
      x: 0,
      y: -940,
      bed: 'single',
      number: 20,
      points: 20,
    });
    // The bull, thrown hard, goes up into the 20s.
    expect(throwDart({ aimX: 0, aimY: 0, power: 80 })).toEqual({
      x: 0,
      y: -210,
      bed: 'single',
      number: 20,
      points: 20,
    });
    // Double 20, thrown hard, sails over the board.
    expect(throwDart({ aimX: 0, aimY: -1660, power: 75 })).toMatchObject({
      y: -1720,
      bed: 'miss',
      points: 0,
    });
  });

  it('is whole numbers and the same every time, at every power', () => {
    for (let power = 0; power <= DARTS_MAX_POWER; power++) {
      for (const [aimX, aimY] of [
        [0, 0],
        [-713, 901],
        [DARTS_AIM_MAX, -DARTS_AIM_MAX],
      ] as const) {
        const t = Object.freeze({ aimX, aimY, power });
        const hit = throwDart(t);
        expect([hit.x, hit.y, hit.number, hit.points].every(Number.isInteger)).toBe(true);
        expect(throwDart(t)).toEqual(hit);
        expect(hit).toEqual({ x: hit.x, y: hit.y, ...dartsScoreAt(hit.x, hit.y) });
      }
    }
  });
});

describe('sway', () => {
  const FRAME = 16;
  const trace = Array.from({ length: 20_000 }, (_, i) => dartsSway(i * FRAME));

  it('stays within 130 each way, in whole units', () => {
    const bad = trace.filter(
      (p) =>
        !Number.isInteger(p.x) ||
        !Number.isInteger(p.y) ||
        Math.abs(p.x) > 130 ||
        Math.abs(p.y) > 130,
    );
    expect(bad).toEqual([]);
  });

  it('drifts smoothly, without jumps', () => {
    let step = 0;
    trace.forEach((p, i) => {
      const before = trace[i - 1];
      if (before) step = Math.max(step, Math.abs(p.x - before.x), Math.abs(p.y - before.y));
    });
    expect(step).toBeGreaterThan(0);
    expect(step).toBeLessThanOrEqual(8);
  });

  it('wanders both ways on both axes, enough to miss a treble', () => {
    // A treble is 80 deep, so a hand that only drifted 40 would never miss it.
    for (const axis of [trace.map((p) => p.x), trace.map((p) => p.y)]) {
      expect(Math.max(...axis)).toBeGreaterThan(40);
      expect(Math.min(...axis)).toBeLessThan(-40);
    }
  });

  it('does not settle into a loop you could time', () => {
    // Slid along by anything from 1 to 30 seconds, ten seconds of it never match.
    for (let lag = 1000; lag <= 30_000; lag += 50) {
      let apart = 0;
      for (let ms = 0; ms < 10_000; ms += 100) {
        const a = dartsSway(ms);
        const b = dartsSway(ms + lag);
        apart = Math.max(apart, Math.abs(a.x - b.x), Math.abs(a.y - b.y));
      }
      expect(apart).toBeGreaterThan(20);
    }
  });

  it('is the same for the same moment', () => {
    expect(dartsSway(4321)).toEqual(dartsSway(4321));
  });
});
