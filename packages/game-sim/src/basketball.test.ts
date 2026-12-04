import { describe, it, expect } from 'vitest';
import { playBasketballShot, BB_ANGLE_MAX, BB_ANGLE_MIN, BB_MAX_POWER } from './basketball.js';

// The server decides every shot of a live shootout with this sim, and every
// screen in the arcade replays it to watch — so a shot must come out the same
// on every engine. These goldens lock that in: if they drift, the physics
// changed and screens would show makes the server called misses.

describe('basketball', () => {
  it('plays the same shot the same way every time', () => {
    expect(playBasketballShot({ angle: 50, power: 49 }, 8)).toEqual(
      playBasketballShot({ angle: 50, power: 49 }, 8),
    );
  });

  it('matches the golden shots', () => {
    const swish = playBasketballShot({ angle: 55, power: 46 }, 5);
    expect(swish).toMatchObject({ made: true, how: 'swish', bank: false });
    expect(swish.path).toHaveLength(69);
    expect(swish.path.at(-1)).toEqual({ x: 160.06762923752288, y: -30.767901234567866 });

    const bank = playBasketballShot({ angle: 40, power: 62 }, 5);
    expect(bank).toMatchObject({ made: true, how: 'swish', bank: true });
    expect(bank.path.at(-1)).toEqual({ x: 125.84777374573792, y: -30.032592592592565 });

    const short = playBasketballShot({ angle: 45, power: 30 }, 5);
    expect(short).toMatchObject({ made: false, how: 'miss', bank: false });
    expect(short.path).toHaveLength(53);
  });

  it('rattles a ball that clips the rim in or out on the seed', () => {
    // The same shot, clipping the rim: seed 1 drops, seed 2 doesn't.
    expect(playBasketballShot({ angle: 45, power: 52 }, 1)).toMatchObject({
      made: true,
      how: 'rim',
    });
    const out = playBasketballShot({ angle: 45, power: 52 }, 2);
    expect(out).toMatchObject({ made: false, how: 'rimOut' });
    expect(out.path.at(-1)).toEqual({ x: 89.53674130819083, y: -34.172625000000004 });
  });

  it('only scores through the rim — a range of power that makes, either side of it misses', () => {
    const made = (power: number) => playBasketballShot({ angle: 55, power }, 5).made;
    expect(made(40)).toBe(false);
    expect(made(46)).toBe(true);
    expect(made(60)).toBe(false);
  });

  it('clamps nonsense input into range', () => {
    expect(playBasketballShot({ angle: 500, power: 500 }, 3)).toEqual(
      playBasketballShot({ angle: BB_ANGLE_MAX, power: BB_MAX_POWER }, 3),
    );
    expect(playBasketballShot({ angle: Number.NaN, power: 50 }, 3)).toEqual(
      playBasketballShot({ angle: BB_ANGLE_MIN, power: 50 }, 3),
    );
  });

  it('always ends', () => {
    for (let angle = BB_ANGLE_MIN; angle <= BB_ANGLE_MAX; angle += 5) {
      for (let power = 1; power <= BB_MAX_POWER; power += 7) {
        const r = playBasketballShot({ angle, power }, angle + power);
        expect(r.path.length).toBeGreaterThan(1);
        expect(r.path.length).toBeLessThanOrEqual(401);
      }
    }
  });
});
