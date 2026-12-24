import { describe, it, expect } from 'vitest';
import type { DartHit } from './darts.js';
import {
  dartsAfterThrow,
  dartsForfeit,
  dartsTimeout,
  newDartsGame,
  type DartsGame,
} from './dartsRules.js';

/** A dart by its usual name: S5, D16, T20, 25 (outer bull), BULL, or MISS. */
function dart(name: string): DartHit {
  const at = { x: 0, y: 0 };
  if (name === 'MISS') return { ...at, bed: 'miss', number: 0, points: 0 };
  if (name === '25') return { ...at, bed: 'outerBull', number: 25, points: 25 };
  if (name === 'BULL') return { ...at, bed: 'bull', number: 25, points: 50 };
  const number = Number(name.slice(1));
  if (name.startsWith('T')) return { ...at, bed: 'treble', number, points: 3 * number };
  if (name.startsWith('D')) return { ...at, bed: 'double', number, points: 2 * number };
  return { ...at, bed: 'single', number, points: number };
}

const darts = (names: string) => names.split(' ').map(dart);

/** Frozen all the way down, so a rule that changes its input throws. */
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
}

/** Throw some darts, one after another. */
function play(game: DartsGame, names: string): DartsGame {
  return darts(names).reduce((g, d) => dartsAfterThrow(frozen(g), frozen(d)), game);
}

/** A leg part way through: what each seat has left, and who's up. */
function leg(scores: number[], turn = 0): DartsGame {
  return { ...newDartsGame(scores.length, 501), scores, turn, visitStart: scores[turn] ?? 0 };
}

describe('a new leg', () => {
  it.each([301, 501] as const)('starts everyone on %i', (start) => {
    for (const players of [1, 2, 3, 4]) {
      expect(newDartsGame(players, start)).toEqual({
        start,
        players,
        scores: Array(players).fill(start),
        out: Array(players).fill(false),
        turn: 0,
        visit: [],
        visitStart: start,
        darts: Array(players).fill(0),
        lastVisit: null,
        timedOut: false,
        winner: null,
      });
    }
  });

  it('is for one to four players', () => {
    for (const players of [0, 5, -1, 1.5, NaN]) {
      expect(() => newDartsGame(players, 501)).toThrow();
    }
  });
});

describe('a visit', () => {
  it('takes each dart off the score as it lands, from the very first (straight in)', () => {
    const one = play(newDartsGame(2, 301), 'T20');
    expect(one).toMatchObject({ scores: [241, 301], turn: 0, visitStart: 301, darts: [1, 0] });
    expect(one.visit).toEqual(darts('T20'));
    expect(one.lastVisit).toBeNull();
    const two = play(one, 'S5');
    expect(two).toMatchObject({ scores: [236, 301], turn: 0, visitStart: 301, darts: [2, 0] });
    expect(two.visit).toEqual(darts('T20 S5'));
  });

  it('is put away after three darts, and the next seat is up', () => {
    const g = play(newDartsGame(2, 501), 'T20 S5 S1');
    expect(g).toMatchObject({
      scores: [435, 501],
      turn: 1,
      visit: [],
      visitStart: 501,
      darts: [3, 0],
      winner: null,
    });
    expect(g.lastVisit).toEqual({ seat: 0, hits: darts('T20 S5 S1'), bust: false, scored: 66 });
    // Back round to seat 0, the visit starts from what they had left.
    const back = play(g, 'MISS MISS MISS');
    expect(back).toMatchObject({ turn: 0, visitStart: 435, darts: [3, 3] });
    expect(back.lastVisit).toMatchObject({ seat: 1, bust: false, scored: 0 });
  });

  it('counts a miss as a dart thrown', () => {
    const g = play(newDartsGame(2, 501), 'MISS 25 MISS');
    expect(g).toMatchObject({ scores: [476, 501], turn: 1, darts: [3, 0] });
  });

  it.each([
    [1, [0, 0, 0, 0, 0]],
    [2, [0, 1, 0, 1, 0]],
    [3, [0, 1, 2, 0, 1]],
    [4, [0, 1, 2, 3, 0]],
  ])('goes round %i player(s) in seat order', (players, order) => {
    let g = newDartsGame(players, 501);
    const seen: number[] = [];
    for (let i = 0; i < order.length; i++) {
      seen.push(g.turn);
      g = play(g, 'S1 S1 S1');
    }
    expect(seen).toEqual(order);
  });
});

describe('a bust', () => {
  const ways: [string, number, string][] = [
    ['below zero', 10, 'S20'],
    ['below zero on a double', 10, 'D20'],
    ['leaving one', 21, 'S20'],
    ['leaving one after a double', 41, 'D20'],
    ['zero on a single', 20, 'S20'],
    ['zero on a treble', 60, 'T20'],
    ['zero on the outer bull', 25, '25'],
  ];
  const seconds: [string, string, number][] = [
    ['first', '', 0],
    ['second', 'S3', 3],
    ['third', 'S3 S4', 7],
  ];
  const cases = ways.flatMap(([why, left, last]) =>
    seconds.map(([nth, before, taken]) => ({ why, nth, before, last, from: left + taken })),
  );

  it.each(cases)('$why, on the $nth dart, puts the score back', ({ before, last, from }) => {
    const names = `${before} ${last}`.trim();
    const g = play(leg([from, 200]), names);
    expect(g).toMatchObject({
      scores: [from, 200],
      turn: 1,
      visit: [],
      visitStart: 200,
      darts: [darts(names).length, 0],
      winner: null,
    });
    expect(g.lastVisit).toEqual({ seat: 0, hits: darts(names), bust: true, scored: 0 });
  });

  it('puts the score back to the start of this visit, not of the leg', () => {
    const g = play(newDartsGame(1, 301), 'T20 T20 T20 T20 S19 T20');
    // 301 - 180 = 121, then 60 and 19 leave 42, and treble 20 is too many.
    expect(g).toMatchObject({ scores: [121], visitStart: 121, turn: 0, darts: [6] });
    expect(g.lastVisit).toMatchObject({ bust: true, scored: 0 });
  });

  it('is not leaving two: double one is still on', () => {
    const g = play(leg([22, 200]), 'S20');
    expect(g).toMatchObject({ scores: [2, 200], turn: 0, winner: null });
    expect(play(g, 'D1').winner).toBe(0);
  });
});

describe('checking out', () => {
  it('works on every double, and on the bull', () => {
    for (let n = 1; n <= 20; n++) {
      expect(play(leg([2 * n, 200]), `D${n}`)).toMatchObject({ winner: 0, scores: [0, 200] });
    }
    const bull = play(leg([200, 50], 1), 'BULL');
    expect(bull).toMatchObject({ winner: 1, scores: [200, 0], visit: [], darts: [0, 1] });
    expect(bull.lastVisit).toEqual({ seat: 1, hits: darts('BULL'), bust: false, scored: 50 });
  });

  it('takes out 170, the highest there is', () => {
    const g = play(leg([170, 200]), 'T20 T20 BULL');
    expect(g).toMatchObject({ winner: 0, scores: [0, 200], darts: [3, 0] });
    expect(g.lastVisit).toEqual({
      seat: 0,
      hits: darts('T20 T20 BULL'),
      bust: false,
      scored: 170,
    });
  });

  it('wins 501 in nine darts', () => {
    const eight = play(newDartsGame(1, 501), 'T20 T20 T20 T20 T20 T20 T20 T19');
    expect(eight).toMatchObject({ winner: null, scores: [24], visitStart: 141 });
    const g = play(eight, 'D12');
    expect(g).toMatchObject({ winner: 0, scores: [0], darts: [9] });
    expect(g.lastVisit).toMatchObject({ bust: false, scored: 141 });
  });

  it('wins 301 against someone else', () => {
    const g = play(newDartsGame(2, 301), 'T20 T20 T20 T20 T20 T20 T20 T15 D8');
    expect(g).toMatchObject({ winner: 0, scores: [0, 121], darts: [6, 3] });
  });

  it('ends the leg: nothing after it changes anything', () => {
    const won = frozen(play(leg([40, 200, 200]), 'D20'));
    expect(play(won, 'T20')).toEqual(won);
    expect(dartsTimeout(won)).toEqual(won);
    for (const seat of [0, 1, 2]) expect(dartsForfeit(won, seat)).toEqual(won);
  });
});

describe('running out of time', () => {
  it.each([
    ['no darts', '', 501, 0],
    ['one dart', 'T20', 441, 1],
    ['two darts', 'T20 S1', 440, 2],
  ])('ends the visit with %s thrown, and they count', (_, names, left, thrown) => {
    const hits = names ? darts(names) : [];
    const before = names ? play(newDartsGame(2, 501), names) : newDartsGame(2, 501);
    const g = dartsTimeout(frozen(before));
    expect(g).toMatchObject({
      scores: [left, 501],
      turn: 1,
      visit: [],
      visitStart: 501,
      darts: [thrown, 0],
      timedOut: true,
      winner: null,
    });
    expect(g.lastVisit).toEqual({ seat: 0, hits, bust: false, scored: 501 - left });
  });

  it('is forgotten at the next throw', () => {
    const g = dartsTimeout(newDartsGame(2, 501));
    expect(play(g, 'S1').timedOut).toBe(false);
    expect(dartsTimeout(g)).toMatchObject({ timedOut: true, turn: 0 });
  });

  it('is forgotten by a throw that ends the visit too', () => {
    const g = dartsTimeout(leg([200, 40]));
    expect(play(g, 'D20')).toMatchObject({ winner: 1, timedOut: false });
    expect(play(g, 'T20')).toMatchObject({ turn: 0, timedOut: false });
  });
});

describe('leaving mid-leg', () => {
  it('by the thrower ends their visit, and the turn passes', () => {
    const g = dartsForfeit(frozen(play(newDartsGame(3, 501), 'T20 S1')), 0);
    expect(g).toMatchObject({
      out: [true, false, false],
      turn: 1,
      visit: [],
      visitStart: 501,
      darts: [2, 0, 0],
      winner: null,
    });
    expect(g.lastVisit).toEqual({ seat: 0, hits: darts('T20 S1'), bust: false, scored: 61 });
  });

  it('by someone waiting leaves the visit alone', () => {
    const before = frozen(play(newDartsGame(3, 501), 'T20 S1'));
    const g = dartsForfeit(before, 1);
    expect(g).toEqual({ ...before, out: [false, true, false] });
    // Seat 1's turn is skipped.
    expect(play(g, 'S1').turn).toBe(2);
  });

  it('skips empty seats all the way round', () => {
    let g = dartsForfeit(dartsForfeit(newDartsGame(4, 501), 1), 3);
    const seen: number[] = [];
    for (let i = 0; i < 4; i++) {
      seen.push(g.turn);
      g = play(g, 'S1 S1 S1');
    }
    expect(seen).toEqual([0, 2, 0, 2]);
    // After a bust and a timeout too.
    expect(play({ ...g, scores: [10, 501, 501, 501], visitStart: 10 }, 'T20').turn).toBe(2);
    expect(dartsTimeout(g).turn).toBe(2);
  });

  it('by the last seat, on their turn, comes back round to the first', () => {
    const g = dartsForfeit(play(newDartsGame(3, 501), 'S1 S1 S1 S1 S1 S1 S5'), 2);
    expect(g).toMatchObject({ turn: 0, visitStart: 498, out: [false, false, true] });
  });

  it('gives the leg to the last one left', () => {
    expect(dartsForfeit(newDartsGame(2, 501), 0).winner).toBe(1);
    expect(dartsForfeit(newDartsGame(2, 501), 1).winner).toBe(0);
    const three = dartsForfeit(newDartsGame(4, 501), 0);
    const two = dartsForfeit(three, 2);
    expect([three.winner, two.winner]).toEqual([null, null]);
    expect(dartsForfeit(two, 1)).toMatchObject({ winner: 3, out: [true, true, true, false] });
  });

  it('puts the visit away even when it hands someone the leg', () => {
    const g = dartsForfeit(play(newDartsGame(2, 501), 'T20 S1'), 0);
    expect(g).toMatchObject({ winner: 1, visit: [], out: [true, false] });
    expect(g.lastVisit).toEqual({ seat: 0, hits: darts('T20 S1'), bust: false, scored: 61 });
  });

  it('does nothing for a seat already out, or one that is not there', () => {
    const g = frozen(dartsForfeit(newDartsGame(3, 501), 1));
    for (const seat of [1, -1, 3]) expect(dartsForfeit(g, seat)).toEqual(g);
  });
});

describe('the rules', () => {
  it('never change the game they are given', () => {
    const games = [
      play(newDartsGame(3, 501), 'T20 S1'),
      play(newDartsGame(3, 501), 'T20 S1 S5 T19'),
      leg([40, 40, 40]),
      leg([2, 40, 40]),
    ];
    for (const g of games) {
      const copy = structuredClone(g);
      dartsAfterThrow(g, dart('D20'));
      dartsTimeout(g);
      for (const seat of [0, 1, 2]) dartsForfeit(g, seat);
      expect(g).toEqual(copy);
    }
  });
});
