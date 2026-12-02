import { describe, it, expect } from 'vitest';
import {
  playSkeeRoll,
  skeeScoreAt,
  SKEE_AIM_MAX,
  SKEE_BOARD_Y,
  SKEE_LANE_HALF,
  SKEE_MAX_POWER,
  SKEE_POCKETS,
  SKEE_RING_CENTER,
  SKEE_TOP_Y,
} from './skeeBall.js';

// The server scores every roll of a live race with this sim, and every screen
// in the arcade replays it to watch — so a roll must come out the same on
// every engine. These goldens lock that in: if they drift, the physics
// changed and screens would show balls landing where the server didn't score them.

describe('skee-ball', () => {
  it('plays the same roll the same way every time', () => {
    const a = playSkeeRoll({ aim: 3, power: 70 }, 99);
    const b = playSkeeRoll({ aim: 3, power: 70 }, 99);
    expect(a).toEqual(b);
  });

  it('matches the golden rolls', () => {
    const fifty = playSkeeRoll({ aim: 0, power: 64 }, 1);
    expect(fifty.points).toBe(50);
    expect(fifty.landed).toEqual({ x: 0.876810190058313, y: 252.14689555266824 });
    expect(fifty.path).toHaveLength(70);

    const corner = playSkeeRoll({ aim: -20, power: 82 }, 104732);
    expect(corner.points).toBe(100);
    expect(corner.landed).toEqual({ x: -17.179443646478447, y: 280.7564618154734 });
    expect(corner.rest).toEqual({ x: -19, y: 282 });
    expect(corner.path).toHaveLength(69);

    const thirty = playSkeeRoll({ aim: 5, power: 90 }, 42);
    expect(thirty.points).toBe(30);
    expect(thirty.landed).toEqual({ x: 5.545596018433567, y: 267.6571606315169 });

    const ten = playSkeeRoll({ aim: 0, power: 45 }, 9);
    expect(ten.points).toBe(10);
    expect(ten.landed).toEqual({ x: -1.4461011931300158, y: 206.7726637518035 });
  });

  it('gives nothing for a roll that never makes it up the ramp', () => {
    const r = playSkeeRoll({ aim: 0, power: 10 }, 1);
    expect(r.points).toBe(0);
    expect(r.landed).toBeNull();
    expect(r.rest).toEqual({ x: 0, y: 98.9999999999999 });
  });

  it('wobbles off the ramp with the seed, so the same roll isn’t a sure thing', () => {
    const landings = new Set<string>();
    for (let seed = 0; seed < 20; seed++) {
      const r = playSkeeRoll({ aim: -20, power: 82 }, seed * 7919);
      landings.add(`${String(r.landed?.x)},${String(r.landed?.y)}`);
    }
    expect(landings.size).toBeGreaterThan(10);
  });

  it('keeps every ball on the lane and every score a real hole', () => {
    const holes = new Set([0, 10, 20, 30, 40, 50, 100]);
    for (let aim = -SKEE_AIM_MAX; aim <= SKEE_AIM_MAX; aim += 4) {
      for (let power = 1; power <= SKEE_MAX_POWER; power += 3) {
        const r = playSkeeRoll({ aim, power }, aim * 1000 + power);
        expect(holes.has(r.points)).toBe(true);
        for (const p of r.path) {
          expect(Math.abs(p.x)).toBeLessThanOrEqual(SKEE_LANE_HALF + 1e-9);
          expect(p.y).toBeLessThanOrEqual(SKEE_TOP_Y + 1e-9);
          expect(p.z).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it('clamps nonsense input into range', () => {
    expect(playSkeeRoll({ aim: 9999, power: 9999 }, 5)).toEqual(
      playSkeeRoll({ aim: SKEE_AIM_MAX, power: SKEE_MAX_POWER }, 5),
    );
    expect(playSkeeRoll({ aim: Number.NaN, power: -3 }, 5).points).toBe(0);
  });

  it('scores by where a ball lands', () => {
    expect(skeeScoreAt(SKEE_RING_CENTER.x, SKEE_RING_CENTER.y).points).toBe(50);
    expect(skeeScoreAt(SKEE_RING_CENTER.x + 10, SKEE_RING_CENTER.y).points).toBe(40);
    expect(skeeScoreAt(SKEE_RING_CENTER.x, SKEE_RING_CENTER.y - 20).points).toBe(30);
    expect(skeeScoreAt(SKEE_RING_CENTER.x + 30, SKEE_RING_CENTER.y).points).toBe(20);
    const pocket = SKEE_POCKETS[0];
    expect(pocket && skeeScoreAt(pocket.x, pocket.y).points).toBe(100);
    expect(skeeScoreAt(0, SKEE_BOARD_Y - 1).points).toBe(10);
    expect(skeeScoreAt(-22, SKEE_BOARD_Y + 5).points).toBe(10);
  });
});
