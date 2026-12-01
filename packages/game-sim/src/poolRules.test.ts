import { describe, it, expect } from 'vitest';
import {
  newPoolGame,
  poolAfterShot,
  poolForfeit,
  poolTimeout,
  type PoolGame,
  type PoolShotFacts,
} from './poolRules.js';

const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

/** Facts for a shot: what the cue hit first, what dropped, and what's left. */
function shot(
  firstHit: number | null,
  pocketed: number[],
  downBefore: number[] = [],
): PoolShotFacts {
  const gone = new Set([...downBefore, ...pocketed]);
  return { firstHit, pocketed, onTable: new Set(ALL.filter((n) => !gone.has(n))) };
}

/** An 8-ball game past the break, seat 0 on solids. */
function solidsVsStripes(): PoolGame {
  return { ...newPoolGame(2), shots: 1, groups: ['solids', 'stripes'] };
}

describe('8-ball', () => {
  it('picks the mode by how many are playing', () => {
    expect(newPoolGame(2).mode).toBe('eightBall');
    expect(newPoolGame(3).mode).toBe('teams');
    expect(newPoolGame(4).mode).toBe('teams');
  });

  it('keeps the table open after the break, and the breaker shoots again if something drops', () => {
    const g = poolAfterShot(newPoolGame(2), shot(1, [3, 12]));
    expect(g.groups).toEqual([null, null]);
    expect(g.turn).toBe(0);
    const dry = poolAfterShot(newPoolGame(2), shot(1, []));
    expect(dry.turn).toBe(1);
  });

  it('spots the eight sunk on the break instead of ending the game', () => {
    const g = poolAfterShot(newPoolGame(2), shot(1, [8]));
    expect(g.winners).toBeNull();
  });

  it('gives the shooter the group of the first ball they sink on an open table', () => {
    const open = { ...newPoolGame(2), shots: 1 };
    const g = poolAfterShot(open, shot(11, [11]));
    expect(g.groups).toEqual(['stripes', 'solids']);
    expect(g.turn).toBe(0);
  });

  it('passes the turn on a miss, a scratch, no hit, or hitting the wrong group first', () => {
    const g = solidsVsStripes();
    expect(poolAfterShot(g, shot(2, [])).turn).toBe(1);
    const scratch = poolAfterShot(g, shot(2, [0, 2]));
    expect(scratch.foul).toBe('scratch');
    expect(scratch.turn).toBe(1);
    expect(poolAfterShot(g, shot(null, [])).foul).toBe('noHit');
    const wrong = poolAfterShot(g, shot(10, [2]));
    expect(wrong.foul).toBe('wrongBall');
    expect(wrong.turn).toBe(1);
  });

  it('wins on the eight once your group is cleared, and loses on it any earlier', () => {
    const cleared = [1, 2, 3, 4, 5, 6, 7];
    expect(poolAfterShot(solidsVsStripes(), shot(8, [8], cleared)).winners).toEqual([0]);
    expect(poolAfterShot(solidsVsStripes(), shot(1, [8])).winners).toEqual([1]);
    // Sinking the eight while scratching loses, even with the group cleared.
    expect(poolAfterShot(solidsVsStripes(), shot(8, [8, 0], cleared)).winners).toEqual([1]);
  });

  it('plays two against two, partners taking turns', () => {
    const g = { ...newPoolGame(4), shots: 1, groups: ['solids', 'stripes'] as PoolGame['groups'] };
    // Seat 0 misses: seat 1 (the other side) is up, then seat 2 (seat 0's partner), then seat 3.
    const a = poolAfterShot(g, shot(2, []));
    expect(a.turn).toBe(1);
    const b = poolAfterShot(a, shot(9, []));
    expect(b.turn).toBe(2);
    const c = poolAfterShot(b, shot(2, []));
    expect(c.turn).toBe(3);
    // Seat 3 misses, back round to seat 0.
    expect(poolAfterShot(c, shot(9, [])).turn).toBe(0);
    // Seat 2 sinks the eight with solids cleared: seats 0 and 2 win together.
    const won = poolAfterShot(b, shot(8, [8], [1, 2, 3, 4, 5, 6, 7]));
    expect(won.winners).toEqual([0, 2]);
  });

  it('plays two against one, the solo player shooting every other turn', () => {
    const g = { ...newPoolGame(3), shots: 1, groups: ['solids', 'stripes'] as PoolGame['groups'] };
    expect(g.mode).toBe('teams');
    const order: number[] = [g.turn];
    let cur = g;
    for (let i = 0; i < 5; i++) {
      cur = poolAfterShot(cur, shot(cur.turn === 1 ? 9 : 2, []));
      order.push(cur.turn);
    }
    // Seats 0 and 2 are a pair; seat 1 plays alone.
    expect(order).toEqual([0, 1, 2, 1, 0, 1]);
  });

  it('forfeits a side when one of its players leaves', () => {
    expect(poolForfeit(solidsVsStripes(), 0).winners).toEqual([1]);
    expect(poolForfeit({ ...newPoolGame(4), shots: 1 }, 3).winners).toEqual([0, 2]);
    expect(poolForfeit({ ...newPoolGame(3), shots: 1 }, 2).winners).toEqual([1]);
  });

  it('passes the turn when the shot clock runs out', () => {
    const g = poolTimeout(solidsVsStripes());
    expect(g.turn).toBe(1);
    expect(g.foul).toBe('time');
  });
});
