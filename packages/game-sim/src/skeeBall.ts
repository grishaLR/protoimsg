// Deterministic skee-ball: one ball rolled up a lane, off the ramp, into the rings.
//
// The arcade's skee-ball lanes are a race: everyone rolls at once, and the
// server plays every roll here to score it, so a client's word is never the
// result. Every screen in the arcade replays the same roll from the same
// inputs to watch it go.
//
// Determinism, as in the other sims (see .cursor/rules/games.mdc):
//   - a roll is integers: where it's aimed (left/right) and how hard
//   - a little wobble off the ramp comes from a seeded Rng, so the same roll
//     isn't a sure thing — the server picks the seed after the roll arrives,
//     so nobody can line up a perfect one offline
//   - no transcendentals and no wall clock: + - * / only, one tick at a time
//
// The lane, top-down, in lane units: x across (0 is the middle), y up the
// lane from where the ball leaves your hand; z is height off the lane.
//
//         ┌──────────────┐  y = SKEE_TOP_Y (the back net)
//         │ 100      100 │
//         │   ◎ rings ◎  │  50 in the middle, then 40, 30, 20; anywhere else 10
//         └──────────────┘  y = SKEE_BOARD_Y
//               ramp        y = SKEE_RAMP_Y
//                │
//                ●          y = 0

import { Rng } from './rng.js';

/** Half the lane's width (it's the same width all the way up). */
export const SKEE_LANE_HALF = 24;
/** Where the ramp lifts the ball off the lane. */
export const SKEE_RAMP_Y = 160;
/** Where the target board starts; a ball landing short of it drops into the 10. */
export const SKEE_BOARD_Y = 170;
/** The back net: a ball still in the air here bounces back off it. */
export const SKEE_TOP_Y = 290;
/** The middle of the rings (the 50 hole). */
export const SKEE_RING_CENTER = { x: 0, y: 250 } as const;
/** Each ring's outer radius, and what it's worth — inside out. */
export const SKEE_RINGS: readonly { r: number; points: number }[] = [
  { r: 6, points: 50 },
  { r: 14, points: 40 },
  { r: 24, points: 30 },
  { r: 36, points: 20 },
];
/** The corner pockets, up at the back: worth 100. */
export const SKEE_POCKETS: readonly { x: number; y: number }[] = [
  { x: -19, y: 282 },
  { x: 19, y: 282 },
];
export const SKEE_POCKET_R = 3;
export const SKEE_POCKET_POINTS = 100;
/** Anywhere else on the board rolls down into the 10. */
export const SKEE_GUTTER_POINTS = 10;
/** The furthest left or right a roll can be aimed. */
export const SKEE_AIM_MAX = 20;
/** The hardest roll. */
export const SKEE_MAX_POWER = 100;
/** A roll never runs longer than this many ticks (it always ends well before). */
export const SKEE_MAX_TICKS = 600;
/** The ball's radius, for drawing (the sim treats it as a point). */
export const SKEE_BALL_R = 3;

/** Speed up the lane (units/tick): a base, plus this much per point of power. */
const SPEED_BASE = 1.5;
const SPEED_PER_POWER = 0.05;
/** Sideways speed per point of aim. */
const DRIFT_PER_AIM = 0.015;
/** Rolling resistance on the lane: speed lost per tick. */
const FRICTION = 0.02;
/** Off the ramp: upward speed as a share of the speed up the lane. */
const LIFT = 0.3;
/** Pull back down in the air (units/tick²). */
const GRAVITY = 0.1;
/** Speed kept off a side rail, and off the back net. */
const RAIL_BOUNCE = 0.6;
const NET_BOUNCE = 0.4;
/** The ramp's wobble: sideways (units/tick) and in speed (a share), each ± half this. */
const WOBBLE_X = 0.3;
const WOBBLE_SPEED = 0.05;
/** Ticks a landed ball takes to roll into its hole. */
const SETTLE_TICKS = 8;

/** A roll, all integers: aim −SKEE_AIM_MAX..SKEE_AIM_MAX, power 1..SKEE_MAX_POWER. */
export interface SkeeRoll {
  aim: number;
  power: number;
}

/** Where the ball is on one tick. */
export interface SkeePoint {
  x: number;
  y: number;
  z: number;
}

export interface SkeeResult {
  /** 0 (never made it up the ramp), 10, 20, 30, 40, 50 or 100. */
  points: number;
  /** Where it came down on the board (null: it never left the lane). */
  landed: { x: number; y: number } | null;
  /** Where it ended up: the hole it dropped into (or where it stopped). */
  rest: { x: number; y: number };
  /** The ball, tick by tick, from your hand to the hole. */
  path: SkeePoint[];
}

function clampInt(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.min(hi, Math.max(lo, Math.round(v)));
}

/** What a ball landing at (x, y) on the board scores, and the hole it rolls into. */
export function skeeScoreAt(
  x: number,
  y: number,
): { points: number; hole: { x: number; y: number } } {
  if (y < SKEE_BOARD_Y) return { points: SKEE_GUTTER_POINTS, hole: { x: 0, y: SKEE_BOARD_Y } };
  for (const p of SKEE_POCKETS) {
    const dx = x - p.x;
    const dy = y - p.y;
    if (dx * dx + dy * dy <= SKEE_POCKET_R * SKEE_POCKET_R) {
      return { points: SKEE_POCKET_POINTS, hole: { x: p.x, y: p.y } };
    }
  }
  const dx = x - SKEE_RING_CENTER.x;
  const dy = y - SKEE_RING_CENTER.y;
  const d2 = dx * dx + dy * dy;
  for (const ring of SKEE_RINGS) {
    if (d2 <= ring.r * ring.r) {
      // Each ring's hole sits at its bottom edge, below the 50.
      const inner = SKEE_RINGS[SKEE_RINGS.indexOf(ring) - 1]?.r ?? 0;
      return {
        points: ring.points,
        hole: { x: SKEE_RING_CENTER.x, y: SKEE_RING_CENTER.y - (inner + ring.r) / 2 },
      };
    }
  }
  return { points: SKEE_GUTTER_POINTS, hole: { x: 0, y: SKEE_BOARD_Y } };
}

/**
 * Play one roll: up the lane (losing speed, bouncing off the rails), off the
 * ramp with a little seeded wobble, through the air (off the back net if it's
 * hit too hard), and down into a hole. The same roll and seed always come out
 * the same, on every engine.
 */
export function playSkeeRoll(roll: SkeeRoll, seed: number): SkeeResult {
  const aim = clampInt(roll.aim, -SKEE_AIM_MAX, SKEE_AIM_MAX);
  const power = clampInt(roll.power, 1, SKEE_MAX_POWER);
  const rng = new Rng(seed);
  // Drawn up front, every roll, so the stream never depends on how it went.
  const wobbleX = (rng.next() - 0.5) * WOBBLE_X;
  const wobbleSpeed = 1 + (rng.next() - 0.5) * WOBBLE_SPEED;

  let x = 0;
  let y = 0;
  let z = 0;
  let vx = aim * DRIFT_PER_AIM;
  let vy = SPEED_BASE + power * SPEED_PER_POWER;
  let vz = 0;
  let flying = false;
  const path: SkeePoint[] = [{ x, y, z }];

  const rails = (): void => {
    if (x > SKEE_LANE_HALF) {
      x = SKEE_LANE_HALF - (x - SKEE_LANE_HALF);
      vx = -vx * RAIL_BOUNCE;
    } else if (x < -SKEE_LANE_HALF) {
      x = -SKEE_LANE_HALF - (x + SKEE_LANE_HALF);
      vx = -vx * RAIL_BOUNCE;
    }
  };

  for (let tick = 0; tick < SKEE_MAX_TICKS; tick++) {
    if (!flying) {
      vy -= FRICTION;
      if (vy <= 0) {
        // Never made it up the ramp: it rolls back to you for nothing.
        return { points: 0, landed: null, rest: { x, y }, path };
      }
      x += vx;
      y += vy;
      rails();
      if (y >= SKEE_RAMP_Y) {
        flying = true;
        vx += wobbleX;
        vy *= wobbleSpeed;
        vz = vy * LIFT;
      }
      path.push({ x, y, z });
      continue;
    }
    vz -= GRAVITY;
    x += vx;
    y += vy;
    z += vz;
    rails();
    if (y > SKEE_TOP_Y) {
      y = SKEE_TOP_Y - (y - SKEE_TOP_Y);
      vy = -vy * NET_BOUNCE;
    }
    if (z <= 0) {
      z = 0;
      path.push({ x, y, z });
      const { points, hole } = skeeScoreAt(x, y);
      // Rolls down into its hole.
      for (let i = 1; i <= SETTLE_TICKS; i++) {
        const t = i / SETTLE_TICKS;
        path.push({ x: x + (hole.x - x) * t, y: y + (hole.y - y) * t, z: 0 });
      }
      return { points, landed: { x, y }, rest: hole, path };
    }
    path.push({ x, y, z });
  }
  // Unreachable in practice (every roll lands or stops): count it as the 10.
  return { points: SKEE_GUTTER_POINTS, landed: null, rest: { x, y }, path };
}
