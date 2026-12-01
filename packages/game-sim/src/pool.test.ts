import { describe, it, expect } from 'vitest';
import {
  PoolSim,
  playPoolShot,
  poolRack,
  POOL_BALL_R,
  POOL_FOOT_SPOT,
  POOL_H,
  POOL_HEAD_SPOT,
  POOL_POCKETS,
  POOL_W,
  type PoolShot,
} from './pool.js';

// Pool will be settled on the server by replaying each shot, so a shot must
// come out the same on every engine. These goldens lock that in: if they
// drift, the physics changed and every replay would disagree with what the
// players saw.

/** Where every ball ended up, rounded to keep the goldens readable. */
function snapshot(sim: PoolSim): string {
  return sim.state.balls
    .map((b) =>
      b.pocket === null ? `${b.n}@${b.x.toFixed(3)},${b.y.toFixed(3)}` : `${b.n}#${b.pocket}`,
    )
    .join(' ');
}

const BREAK: PoolShot = { aimX: POOL_FOOT_SPOT.x, aimY: POOL_FOOT_SPOT.y, power: 100 };

describe('pool', () => {
  it('racks fifteen balls in a triangle with the eight in the middle', () => {
    const balls = poolRack();
    expect(balls).toHaveLength(16);
    expect(balls[0]?.n).toBe(0);
    expect(new Set(balls.map((b) => b.n)).size).toBe(16);
    // The eight sits in the third row, centred.
    const eight = balls.find((b) => b.n === 8);
    expect(eight?.y).toBeCloseTo(POOL_FOOT_SPOT.y, 6);
    // Nobody overlaps.
    for (const a of balls) {
      for (const b of balls) {
        if (a === b) continue;
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(2 * POOL_BALL_R);
      }
    }
  });

  it('plays the same break every time', () => {
    const a = new PoolSim();
    const b = new PoolSim();
    const ra = playPoolShot(a, BREAK);
    const rb = playPoolShot(b, BREAK);
    expect(ra).toEqual(rb);
    expect(snapshot(a)).toBe(snapshot(b));
  });

  it('matches the golden break', () => {
    const sim = new PoolSim();
    const result = playPoolShot(sim, BREAK);
    expect(result).toMatchSnapshot();
    expect(snapshot(sim)).toMatchSnapshot();
  });

  it('comes to rest with every ball on the table and no two overlapping', () => {
    const sim = new PoolSim();
    playPoolShot(sim, BREAK);
    const live = sim.state.balls.filter((b) => b.pocket === null);
    for (const b of live) {
      expect(b.x).toBeGreaterThanOrEqual(POOL_BALL_R - 0.001);
      expect(b.x).toBeLessThanOrEqual(POOL_W - POOL_BALL_R + 0.001);
      expect(b.y).toBeGreaterThanOrEqual(POOL_BALL_R - 0.001);
      expect(b.y).toBeLessThanOrEqual(POOL_H - POOL_BALL_R + 0.001);
      expect(b.vx).toBe(0);
      expect(b.vy).toBe(0);
    }
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length; j++) {
        const a = live[i];
        const b = live[j];
        if (!a || !b) continue;
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(2 * POOL_BALL_R - 0.5);
      }
    }
  });

  it('sinks a ball shot straight at a corner pocket', () => {
    // The cue ball and one object ball, in line with the bottom-right pocket.
    const corner = POOL_POCKETS[5];
    if (!corner) throw new Error('no corner pocket');
    const cue = { x: 700, y: 315 };
    const len = Math.hypot(corner.x - cue.x, corner.y - cue.y);
    const ball = {
      x: cue.x + ((corner.x - cue.x) / len) * 150,
      y: cue.y + ((corner.y - cue.y) / len) * 150,
    };
    const sim = new PoolSim([
      { n: 0, ...cue, vx: 0, vy: 0, pocket: null },
      { n: 1, ...ball, vx: 0, vy: 0, pocket: null },
    ]);
    const result = playPoolShot(sim, { aimX: corner.x, aimY: corner.y, power: 60 });
    expect(result.pocketed).toContain(1);
    expect(sim.state.balls[1]?.pocket).toBe(5);
  });

  it('rattles a ball that comes at a corner off-line, instead of dropping it', () => {
    const corner = POOL_POCKETS[5];
    if (!corner) throw new Error('no corner pocket');
    // A lone ball sent at the corner but well wide of the hole.
    const sim = new PoolSim([{ n: 0, x: 820, y: 395, vx: 0, vy: 0, pocket: null }]);
    const result = playPoolShot(sim, { aimX: corner.x - 40, aimY: corner.y, power: 40 });
    expect(result.scratch).toBe(false);
    expect(sim.state.balls[0]?.pocket).toBeNull();
  });

  it('turns away a fast ball skimming the rail past a side pocket', () => {
    // Running along the top rail, straight past the side pocket.
    const sim = new PoolSim([{ n: 0, x: 300, y: POOL_BALL_R + 1, vx: 0, vy: 0, pocket: null }]);
    const result = playPoolShot(sim, { aimX: 900, aimY: POOL_BALL_R + 1, power: 50 });
    expect(result.scratch).toBe(false);
  });

  it('brings a scratched cue ball back to the head spot for the next shot', () => {
    const sim = new PoolSim([{ n: 0, x: 900, y: 400, vx: 0, vy: 0, pocket: null }]);
    const result = playPoolShot(sim, { aimX: 1000, aimY: 500, power: 50 });
    expect(result.scratch).toBe(true);
    // The next shot puts it back on the spot first.
    expect(sim.shoot({ aimX: 600, aimY: 250, power: 10 })).toBe(true);
    expect(sim.state.balls[0]?.pocket).toBeNull();
    expect(sim.state.balls[0]?.y).toBe(POOL_HEAD_SPOT.y);
  });

  it('ignores a shot while balls are rolling, or with no power', () => {
    const sim = new PoolSim();
    expect(sim.shoot({ aimX: 500, aimY: 252, power: 0 })).toBe(false);
    expect(sim.shoot(BREAK)).toBe(true);
    sim.step();
    expect(sim.shoot(BREAK)).toBe(false);
  });

  describe('spin', () => {
    // The cue ball and one object ball, dead in line along the table.
    const lineUp = () =>
      new PoolSim([
        { n: 0, x: 300, y: 252, vx: 0, vy: 0, pocket: null },
        { n: 1, x: 500, y: 252, vx: 0, vy: 0, pocket: null },
      ]);
    const cueX = (sim: PoolSim) => sim.state.balls[0]?.x ?? NaN;

    it('stops the cue ball dead on a centre-ball hit, follows through with top, draws back with bottom', () => {
      const stun = lineUp();
      // Soft enough that the object ball stops short of the far cushion.
      playPoolShot(stun, { aimX: 500, aimY: 252, power: 20 });
      const follow = lineUp();
      playPoolShot(follow, { aimX: 500, aimY: 252, power: 20, tipY: -4 });
      const draw = lineUp();
      playPoolShot(draw, { aimX: 500, aimY: 252, power: 20, tipY: 4 });
      // Centre: it stays about where it met the ball.
      expect(Math.abs(cueX(stun) - 478)).toBeLessThan(15);
      expect(cueX(follow)).toBeGreaterThan(cueX(stun) + 50);
      expect(cueX(draw)).toBeLessThan(cueX(stun) - 50);
    });

    it('bends the cue ball off a cushion with side spin, and not without', () => {
      const shot = (tipX: number) => {
        // Straight down onto the bottom cushion.
        const sim = new PoolSim([{ n: 0, x: 300, y: 250, vx: 0, vy: 0, pocket: null }]);
        playPoolShot(sim, { aimX: 300, aimY: 400, power: 30, tipX });
        return sim.state.balls[0]?.x ?? NaN;
      };
      expect(shot(0)).toBeCloseTo(300, 6);
      // Travelling down, its right is screen-left: right english runs it left off the cushion.
      expect(shot(4)).toBeLessThan(280);
      expect(shot(-4)).toBeGreaterThan(320);
    });

    it('clamps the tip to the edge of the ball', () => {
      const a = lineUp();
      const b = lineUp();
      playPoolShot(a, { aimX: 500, aimY: 252, power: 40, tipY: 4 });
      playPoolShot(b, { aimX: 500, aimY: 252, power: 40, tipY: 99 });
      expect(cueX(a)).toBe(cueX(b));
    });
  });

  it('stops every shot within the tick cap', () => {
    const sim = new PoolSim();
    const result = playPoolShot(sim, BREAK);
    expect(result.ticks).toBeGreaterThan(0);
    expect(sim.state.moving).toBe(false);
  });
});
