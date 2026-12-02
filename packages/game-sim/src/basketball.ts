// Deterministic basketball: one shot at a hoop, from the free-throw spot.
//
// The arcade's hoops are a shootout: everyone shoots at once against the
// clock, and the server plays every shot here to decide make or miss, so a
// client's word is never the result. Every screen in the arcade replays the
// same shot from the same inputs to watch it fly.
//
// Determinism, as in the other sims (see .cursor/rules/games.mdc):
//   - a shot is integers: the angle it leaves your hands at (degrees) and how hard
//   - a ball that clips the rim rattles in or out on a seeded Rng — the server
//     picks the seed after the shot arrives, so a near miss is never a sure thing
//   - no transcendentals: the angle goes through dsin(), never Math.sin/cos
//   - no wall clock: one tick at a time
//
// Side on, in court units: x toward the hoop from your hands, y up.
//
//                       ┃ backboard (x = BB_BOARD_X)
//                 ══O═══┫ rim at (BB_HOOP_X ± BB_RIM, BB_HOOP_Y)
//        ↗
//     ●              (made: through the rim on the way down)

import { Rng, dsin } from './rng.js';

/** Where the hoop is: its middle, from your hands. */
export const BB_HOOP_X = 140;
export const BB_HOOP_Y = 60;
/** Half the rim's width. */
export const BB_RIM = 9;
/** The ball's radius. */
export const BB_BALL_R = 4;
/** The backboard's face, and how far it reaches above and below the rim. */
export const BB_BOARD_X = BB_HOOP_X + BB_RIM + 3;
export const BB_BOARD_TOP = BB_HOOP_Y + 36;
export const BB_BOARD_BOTTOM = BB_HOOP_Y - 4;
/** The flattest and steepest a shot can leave your hands, degrees. */
export const BB_ANGLE_MIN = 20;
export const BB_ANGLE_MAX = 80;
/** The hardest shot. */
export const BB_MAX_POWER = 100;
/** A shot never runs longer than this many ticks (it always ends well before). */
export const BB_MAX_TICKS = 400;

const PI = 3.141592653589793;
/** Speed out of your hands (units/tick): a base, plus this much per point of power. */
const SPEED_BASE = 3;
const SPEED_PER_POWER = 0.06;
/** Pull back down (units/tick²). */
const GRAVITY = 0.15;
/** Speed kept off the backboard. */
const BOARD_BOUNCE = 0.55;
/** Through the net: sideways speed kept while it drops. */
const NET_DRAG = 0.2;
/** Off the rim and out: how hard it's knocked away. */
const RIM_KICK = 1.2;
/** The shot's over once the ball's this far below the rim, or out of the picture. */
const FLOOR_Y = -30;
const OUT_LEFT = -40;
const OUT_RIGHT = 220;

/** A shot, all integers: angle BB_ANGLE_MIN..BB_ANGLE_MAX (degrees), power 1..BB_MAX_POWER. */
export interface BasketballShot {
  angle: number;
  power: number;
}

/**
 * How it went: `swish` (clean through), `rim` (clipped the rim and rattled
 * in), `rimOut` (clipped it and rattled out), `miss` (nowhere near).
 * `bank` notes it came off the backboard first.
 */
export interface BasketballResult {
  made: boolean;
  how: 'swish' | 'rim' | 'rimOut' | 'miss';
  bank: boolean;
  /** The ball, tick by tick, from your hands to the floor. */
  path: { x: number; y: number }[];
}

function clampInt(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.min(hi, Math.max(lo, Math.round(v)));
}

/**
 * Play one shot: up in an arc, maybe off the backboard, and down through the
 * rim — or not. Only the first time the ball comes down past the rim's height
 * counts. The same shot and seed always come out the same, on every engine.
 */
export function playBasketballShot(shot: BasketballShot, seed: number): BasketballResult {
  const angle = clampInt(shot.angle, BB_ANGLE_MIN, BB_ANGLE_MAX);
  const power = clampInt(shot.power, 1, BB_MAX_POWER);
  // Drawn up front, every shot, so the stream never depends on how it went.
  const luck = new Rng(seed).next();
  const rad = (angle * PI) / 180;
  const speed = SPEED_BASE + power * SPEED_PER_POWER;
  let vx = speed * dsin(rad + PI / 2);
  let vy = speed * dsin(rad);
  let x = 0;
  let y = 0;
  let bank = false;
  let decided: BasketballResult['how'] | null = null;
  const path: { x: number; y: number }[] = [{ x, y }];

  for (let tick = 0; tick < BB_MAX_TICKS; tick++) {
    const px = x;
    const py = y;
    vy -= GRAVITY;
    x += vx;
    y += vy;
    // Off the backboard (only before it's been decided: after, it's falling clear).
    if (
      decided === null &&
      vx > 0 &&
      x + BB_BALL_R >= BB_BOARD_X &&
      y >= BB_BOARD_BOTTOM &&
      y <= BB_BOARD_TOP
    ) {
      x = BB_BOARD_X - BB_BALL_R - (x + BB_BALL_R - BB_BOARD_X);
      vx = -vx * BOARD_BOUNCE;
      bank = true;
    }
    // Coming down through the rim's height for the first time: in or out.
    if (decided === null && py > BB_HOOP_Y && y <= BB_HOOP_Y) {
      const t = (py - BB_HOOP_Y) / (py - y);
      const cx = px + (x - px) * t;
      const off = Math.abs(cx - BB_HOOP_X);
      if (off <= BB_RIM - BB_BALL_R) {
        decided = 'swish';
      } else if (off <= BB_RIM + BB_BALL_R) {
        // Clipped the rim: the closer to the middle, the likelier it drops.
        const chance = (BB_RIM + BB_BALL_R - off) / (2 * BB_BALL_R);
        decided = luck < chance ? 'rim' : 'rimOut';
      } else {
        decided = 'miss';
      }
      if (decided === 'swish' || decided === 'rim') {
        x = cx;
        vx *= NET_DRAG;
      } else if (decided === 'rimOut') {
        x = cx;
        y = BB_HOOP_Y;
        vy = Math.abs(vy) * 0.5;
        vx = cx < BB_HOOP_X ? -RIM_KICK : RIM_KICK;
      }
    }
    path.push({ x, y });
    if (y < FLOOR_Y || x < OUT_LEFT || x > OUT_RIGHT) break;
  }
  const how = decided ?? 'miss';
  return { made: how === 'swish' || how === 'rim', how, bank, path };
}
