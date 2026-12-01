// Deterministic pool (pocket billiards) simulation.
//
// The table, the balls and every shot run here: the browser steps it to draw
// the game, and the server replays every shot of a live game with it to
// settle what happened, so a client's word is never the result.
//
// Determinism, as in the other sims (see .cursor/rules/games.mdc):
//   - no Math.random() (the rack is fixed), no wall clock, one step() = one tick
//   - no transcendentals: only + - * / and Math.sqrt, which are correctly
//     rounded on every JS engine
//   - a shot is integers: where the cue was aimed (a point on the table, in
//     table units) and how hard (0..POOL_MAX_POWER) — the sim derives the
//     direction with sqrt
//   - balls are updated and collided in a fixed order
//
// Practice mode is just this: rack, shoot, rack again. Turns and fouls are
// in poolRules.ts; "winner stays on" is the server's pool table.

/**
 * Playing surface, in table units: the proportions of the table art (a
 * 210×106 px surface with 7 px balls), about 2:1 like a real table.
 */
export const POOL_W = 1000;
export const POOL_H = 505;
export const POOL_BALL_R = 17;
/** The hardest shot, in power units. */
export const POOL_MAX_POWER = 100;

/** Cue ball speed (units/tick) at full power. */
const MAX_SPEED = 30;
/** Steps per tick: a ball never moves more than a few units per step, so nothing tunnels. */
const SUBSTEPS = 10;
/**
 * Contact passes per step. One pass moves a hit one ball along; a rack is
 * five deep, so a few passes carry the break through the pack the way it
 * travels through a real one.
 */
const CONTACT_PASSES = 4;
/** Rolling resistance: speed lost per tick. */
const ROLL_FRICTION = 0.05;
/** Slower than this (units/tick) and a ball has stopped. */
const STOP_SPEED = 0.02;
/** Energy kept in a ball–ball hit, and off a cushion. */
const BALL_RESTITUTION = 0.98;
const CUSHION_RESTITUTION = 0.78;
/**
 * Where the cushions stop short of the pockets, measured along the rails: no
 * cushion within CORNER_GAP of a corner, or within SIDE_GAP either side of a
 * side pocket. A ball in a gap goes on past the rail line toward the hole.
 */
const CORNER_GAP = 45;
const SIDE_GAP = 20;
/**
 * How far past the cushion line (units) a ball can get in a pocket's mouth
 * before the jaws turn it back: only a ball heading for the hole reaches it.
 */
const POCKET_EDGE = 5;
/** Speed kept by a ball that rattles off a pocket's jaws instead of dropping. */
const RATTLE_RESTITUTION = 0.45;
/**
 * A side pocket only takes a ball coming at it: one skimming the rail fast
 * rattles out. It needs this share of its speed heading into the rail, or to
 * be rolling slower than SIDE_SLOW.
 */
const SIDE_ANGLE = 0.35;
const SIDE_SLOW = 6;
/** How far off centre the cue tip can strike, in steps each way (a 9×9 grid). */
export const POOL_TIP_MAX = 4;
/** Follow / draw: the most of its speed at impact the cue ball keeps going (or comes back). */
const FOLLOW_K = 0.9;
/** Follow / draw left per tick before the first hit (a long shot loses its draw). */
const FOLLOW_DECAY = 0.993;
/** Side spin: sideways speed added off a cushion, as a share of the speed into it. */
const SIDE_K = 0.35;
/** Side spin left after each cushion. */
const SIDE_DECAY = 0.5;
/** A shot never runs longer than this (ticks) — a safety net; real shots stop long before. */
export const POOL_MAX_SHOT_TICKS = 3000;

/** Where the cue ball starts and comes back to after a scratch: the head spot. */
export const POOL_HEAD_SPOT = { x: POOL_W * 0.25, y: POOL_H / 2 } as const;
/** Where the rack's apex ball sits: the foot spot. */
export const POOL_FOOT_SPOT = { x: POOL_W * 0.75, y: POOL_H / 2 } as const;

export interface PoolPocket {
  x: number;
  y: number;
  /** A ball whose centre comes this close drops. */
  r: number;
}

/** Four corners and two sides on the long rails — where the table art has its holes. */
export const POOL_POCKETS: readonly PoolPocket[] = [
  { x: -13, y: -13, r: 20 },
  { x: POOL_W / 2, y: -20, r: 20 },
  { x: POOL_W + 13, y: -13, r: 20 },
  { x: -13, y: POOL_H + 13, r: 20 },
  { x: POOL_W / 2, y: POOL_H + 20, r: 20 },
  { x: POOL_W + 13, y: POOL_H + 13, r: 20 },
];

export interface PoolBall {
  /** 0 = the cue ball, 1–15 the object balls (8 is the eight ball). */
  n: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Dropped into a pocket (index into POOL_POCKETS), or null while on the table. */
  pocket: number | null;
}

export interface PoolShot {
  /** The point on the table the cue was aimed at (integer table units). */
  aimX: number;
  aimY: number;
  /** 1..POOL_MAX_POWER. */
  power: number;
  /**
   * Where the tip strikes the cue ball, -POOL_TIP_MAX..POOL_TIP_MAX each way:
   * right of centre is +x (side spin), above centre is -y (follow; below draws).
   */
  tipX?: number;
  tipY?: number;
}

/** The cue ball's spin through one shot. */
interface CueSpin {
  /** Follow (+) or draw (−), as a share of FOLLOW_K. */
  follow: number;
  /** Right (+) or left (−) english, as a share of SIDE_K. */
  side: number;
  /** The shot's direction (unit). */
  dx: number;
  dy: number;
  /** It's met its first object ball (follow / draw spent). */
  hit: boolean;
}

/** What happened during one shot — for sound, messages, and (later) rules. */
export type PoolEvent =
  | { kind: 'cue' }
  | { kind: 'hit'; a: number; b: number; speed: number }
  | { kind: 'cushion'; n: number; speed: number }
  | { kind: 'pocket'; n: number; pocket: number };

export interface PoolState {
  balls: PoolBall[];
  /** A shot is rolling (input waits until everything stops). */
  moving: boolean;
  /** Ticks into the current shot. */
  shotTick: number;
  /** Shots taken since the rack. */
  shots: number;
  spin: CueSpin;
  /** The first object ball the cue ball touched this shot (null: none yet) — fouls hang on it. */
  firstHit: number | null;
}

/**
 * The standard rack: fifteen balls in a triangle pointing at the head of the
 * table, the eight in the middle of the third row, a solid and a stripe in
 * the back corners. Rows sit a ball's width apart (touching), fixed — no
 * randomness, so a rack is the same everywhere.
 */
const RACK_ORDER = [1, 9, 2, 10, 8, 3, 11, 4, 12, 13, 5, 14, 6, 15, 7];

export function poolRack(): PoolBall[] {
  const balls: PoolBall[] = [
    { n: 0, x: POOL_HEAD_SPOT.x, y: POOL_HEAD_SPOT.y, vx: 0, vy: 0, pocket: null },
  ];
  // Touching balls: rows step by r·√3 along the table, 2r across it. A hair
  // of space keeps them from starting in contact.
  const d = 2 * POOL_BALL_R + 0.02;
  const rowStep = d * 0.8660254037844386; // √3/2, a constant, not a sin()
  let i = 0;
  for (let row = 0; row < 5; row++) {
    for (let k = 0; k <= row; k++) {
      const n = RACK_ORDER[i++] ?? 0;
      balls.push({
        n,
        x: POOL_FOOT_SPOT.x + row * rowStep,
        y: POOL_FOOT_SPOT.y + (k - row / 2) * d,
        vx: 0,
        vy: 0,
        pocket: null,
      });
    }
  }
  return balls;
}

function noSpin(): CueSpin {
  return { follow: 0, side: 0, dx: 0, dy: 0, hit: true };
}

export class PoolSim {
  readonly state: PoolState;
  /** Events from the last step, for the renderer. */
  events: PoolEvent[] = [];

  constructor(balls: PoolBall[] = poolRack()) {
    this.state = {
      balls,
      moving: false,
      shotTick: 0,
      shots: 0,
      spin: noSpin(),
      firstHit: null,
    };
  }

  get cue(): PoolBall {
    const cue = this.state.balls[0];
    if (!cue || cue.n !== 0) throw new Error('pool: the cue ball is always first');
    return cue;
  }

  /** Strike the cue ball. Ignored while balls are moving or if the shot is degenerate. */
  shoot(shot: PoolShot): boolean {
    if (this.state.moving) return false;
    const cue = this.cue;
    if (cue.pocket !== null) this.respot();
    const dx = Math.round(shot.aimX) - cue.x;
    const dy = Math.round(shot.aimY) - cue.y;
    const len = Math.sqrt(dx * dx + dy * dy);
    const power = Math.max(0, Math.min(POOL_MAX_POWER, Math.round(shot.power)));
    if (len < 1 || power === 0) return false;
    const speed = (MAX_SPEED * power) / POOL_MAX_POWER;
    cue.vx = (dx / len) * speed;
    cue.vy = (dy / len) * speed;
    const tip = (v: number | undefined) =>
      Math.max(-POOL_TIP_MAX, Math.min(POOL_TIP_MAX, Math.round(v ?? 0))) / POOL_TIP_MAX;
    this.state.spin = {
      follow: -tip(shot.tipY),
      side: tip(shot.tipX),
      dx: dx / len,
      dy: dy / len,
      hit: false,
    };
    this.state.moving = true;
    this.state.shotTick = 0;
    this.state.shots++;
    this.state.firstHit = null;
    this.events = [{ kind: 'cue' }];
    return true;
  }

  /** A scratched cue ball comes back to the head spot (or the nearest free spot behind it). */
  respot(): void {
    const cue = this.cue;
    cue.pocket = null;
    cue.vx = 0;
    cue.vy = 0;
    // Walk back from the head spot until it's clear of every ball.
    for (let x = POOL_HEAD_SPOT.x; x >= POOL_BALL_R; x -= POOL_BALL_R) {
      const clear = this.state.balls.every(
        (b) =>
          b === cue ||
          b.pocket !== null ||
          (b.x - x) * (b.x - x) + (b.y - POOL_HEAD_SPOT.y) * (b.y - POOL_HEAD_SPOT.y) >=
            4 * POOL_BALL_R * POOL_BALL_R,
      );
      if (clear) {
        cue.x = x;
        cue.y = POOL_HEAD_SPOT.y;
        return;
      }
    }
    cue.x = POOL_HEAD_SPOT.x;
    cue.y = POOL_HEAD_SPOT.y;
  }

  /**
   * Put a ball back on the table at the foot spot — or the nearest clear
   * spot behind it, down the table's long axis (the eight, sunk on the break).
   */
  respotBall(n: number): void {
    const ball = this.state.balls.find((b) => b.n === n);
    if (!ball) return;
    ball.vx = 0;
    ball.vy = 0;
    const clear = (x: number) =>
      this.state.balls.every(
        (b) =>
          b === ball ||
          b.pocket !== null ||
          (b.x - x) * (b.x - x) + (b.y - POOL_FOOT_SPOT.y) * (b.y - POOL_FOOT_SPOT.y) >=
            4 * POOL_BALL_R * POOL_BALL_R,
      );
    let x = POOL_FOOT_SPOT.x;
    while (x < POOL_W - POOL_BALL_R && !clear(x)) x += POOL_BALL_R;
    ball.pocket = null;
    ball.x = Math.min(x, POOL_W - POOL_BALL_R);
    ball.y = POOL_FOOT_SPOT.y;
  }

  /** Lay the balls out as given, at rest (a table's state from the server). */
  setBalls(balls: readonly Pick<PoolBall, 'n' | 'x' | 'y' | 'pocket'>[]): void {
    this.state.balls = balls.map((b) => ({
      n: b.n,
      x: b.x,
      y: b.y,
      vx: 0,
      vy: 0,
      pocket: b.pocket,
    }));
    this.state.moving = false;
    this.state.shotTick = 0;
    this.state.firstHit = null;
    this.state.spin = noSpin();
    this.events = [];
  }

  /** Rack them up again. */
  rerack(): void {
    this.state.balls = poolRack();
    this.state.moving = false;
    this.state.shotTick = 0;
    this.state.shots = 0;
    this.state.spin = noSpin();
    this.events = [];
  }

  /** Advance one tick. */
  step(): void {
    const s = this.state;
    this.events = [];
    if (!s.moving) return;
    const live = s.balls.filter((b) => b.pocket === null);
    const dt = 1 / SUBSTEPS;
    for (let sub = 0; sub < SUBSTEPS; sub++) {
      for (const b of live) {
        if (b.pocket !== null) continue;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
      }
      for (let pass = 0; pass < CONTACT_PASSES; pass++) this.collideBalls(live);
      for (const b of live) {
        if (b.pocket === null) this.railsAndPockets(b);
      }
    }
    if (!s.spin.hit) s.spin.follow *= FOLLOW_DECAY;
    // Rolling resistance, once a tick: slow every ball along its path.
    let anyMoving = false;
    for (const b of live) {
      if (b.pocket !== null) continue;
      const v = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (v <= ROLL_FRICTION || v < STOP_SPEED) {
        b.vx = 0;
        b.vy = 0;
        continue;
      }
      const k = (v - ROLL_FRICTION) / v;
      b.vx *= k;
      b.vy *= k;
      anyMoving = true;
    }
    s.shotTick++;
    if (!anyMoving || s.shotTick >= POOL_MAX_SHOT_TICKS) {
      for (const b of s.balls) {
        b.vx = 0;
        b.vy = 0;
      }
      s.moving = false;
    }
  }

  /**
   * One contact pass. Every touching pair is found first, then all of them
   * are resolved together from the same starting speeds — the way a rack's
   * contacts happen at once. Resolving pairs one after another instead acts
   * like a Newton's cradle: a break's whole force shoots out of one back ball.
   */
  private collideBalls(live: PoolBall[]): void {
    const min = 2 * POOL_BALL_R;
    const n = live.length;
    const dvx = new Array<number>(n).fill(0);
    const dvy = new Array<number>(n).fill(0);
    const dx0 = new Array<number>(n).fill(0);
    const dy0 = new Array<number>(n).fill(0);
    let touched = false;
    /** The cue ball's speed as it met its first object ball (this pass), if it did. */
    let cueImpact = -1;
    for (let i = 0; i < n; i++) {
      const a = live[i];
      if (!a || a.pocket !== null) continue;
      for (let j = i + 1; j < n; j++) {
        const b = live[j];
        if (!b || b.pocket !== null) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min || d2 === 0) continue;
        touched = true;
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const ny = dy / d;
        // Separate them, half each.
        const push = (min - d) / 2;
        dx0[i] = (dx0[i] ?? 0) - nx * push;
        dy0[i] = (dy0[i] ?? 0) - ny * push;
        dx0[j] = (dx0[j] ?? 0) + nx * push;
        dy0[j] = (dy0[j] ?? 0) + ny * push;
        // Equal masses: exchange the speed along the line of centres.
        const rel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
        if (rel <= 0) continue; // already parting
        const imp = ((1 + BALL_RESTITUTION) / 2) * rel;
        if (this.state.firstHit === null && (a.n === 0 || b.n === 0)) {
          this.state.firstHit = a.n === 0 ? b.n : a.n;
        }
        if (!this.state.spin.hit && (a.n === 0 || b.n === 0) && cueImpact < 0) {
          const cue = a.n === 0 ? a : b;
          cueImpact = Math.sqrt(cue.vx * cue.vx + cue.vy * cue.vy);
        }
        dvx[i] = (dvx[i] ?? 0) - imp * nx;
        dvy[i] = (dvy[i] ?? 0) - imp * ny;
        dvx[j] = (dvx[j] ?? 0) + imp * nx;
        dvy[j] = (dvy[j] ?? 0) + imp * ny;
        this.events.push({ kind: 'hit', a: a.n, b: b.n, speed: rel });
      }
    }
    if (!touched) return;
    for (let i = 0; i < n; i++) {
      const b = live[i];
      if (!b) continue;
      b.x += dx0[i] ?? 0;
      b.y += dy0[i] ?? 0;
      b.vx += dvx[i] ?? 0;
      b.vy += dvy[i] ?? 0;
    }
    // First contact: follow carries the cue ball on through, draw pulls it back.
    if (cueImpact >= 0) {
      const spin = this.state.spin;
      spin.hit = true;
      const cue = this.cue;
      const k = spin.follow * FOLLOW_K * cueImpact;
      cue.vx += spin.dx * k;
      cue.vy += spin.dy * k;
    }
  }

  /** Drop a ball that reaches a pocket; otherwise bounce it off the cushions. */
  private railsAndPockets(b: PoolBall): void {
    for (let p = 0; p < POOL_POCKETS.length; p++) {
      const pocket = POOL_POCKETS[p];
      if (!pocket) continue;
      // A side pocket (mid-rail) turns away a ball skimming along the rail.
      if (pocket.x === POOL_W / 2) {
        const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
        const intoRail = pocket.y < 0 ? -b.vy : b.vy;
        if (speed >= SIDE_SLOW && intoRail < SIDE_ANGLE * speed) continue;
      }
      const dx = b.x - pocket.x;
      const dy = b.y - pocket.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < pocket.r * pocket.r) {
        b.pocket = p;
        b.vx = 0;
        b.vy = 0;
        this.events.push({ kind: 'pocket', n: b.n, pocket: p });
        return;
      }
    }
    // Past the cushion line in a mouth but off-line for the hole: it rattles
    // off the jaws back onto the table rather than dropping.
    const edge = POCKET_EDGE;
    let rattled = false;
    if (b.x < -edge && b.vx < 0) {
      b.x = -edge;
      b.vx = -b.vx * RATTLE_RESTITUTION;
      rattled = true;
    } else if (b.x > POOL_W + edge && b.vx > 0) {
      b.x = POOL_W + edge;
      b.vx = -b.vx * RATTLE_RESTITUTION;
      rattled = true;
    }
    if (b.y < -edge && b.vy < 0) {
      b.y = -edge;
      b.vy = -b.vy * RATTLE_RESTITUTION;
      rattled = true;
    } else if (b.y > POOL_H + edge && b.vy > 0) {
      b.y = POOL_H + edge;
      b.vy = -b.vy * RATTLE_RESTITUTION;
      rattled = true;
    }
    if (rattled) {
      this.events.push({ kind: 'cushion', n: b.n, speed: Math.sqrt(b.vx * b.vx + b.vy * b.vy) });
      return;
    }
    const r = POOL_BALL_R;
    const inX = b.vx;
    const inY = b.vy;
    // The end rails' cushions stop short of the corners; the side rails' of
    // the corners and the side pockets.
    const endGap = b.y < CORNER_GAP || b.y > POOL_H - CORNER_GAP;
    const sideGap =
      b.x < CORNER_GAP || b.x > POOL_W - CORNER_GAP || Math.abs(b.x - POOL_W / 2) < SIDE_GAP;
    if (endGap && (b.x < r || b.x > POOL_W - r)) {
      // In a corner's mouth: no cushion on this rail.
    } else if (b.x < r && b.vx < 0) {
      b.x = r;
      this.events.push({ kind: 'cushion', n: b.n, speed: -b.vx });
      b.vx = -b.vx * CUSHION_RESTITUTION;
    } else if (b.x > POOL_W - r && b.vx > 0) {
      b.x = POOL_W - r;
      this.events.push({ kind: 'cushion', n: b.n, speed: b.vx });
      b.vx = -b.vx * CUSHION_RESTITUTION;
    }
    if (sideGap && (b.y < r || b.y > POOL_H - r)) {
      // In a pocket's mouth: no cushion on this rail.
    } else if (b.y < r && b.vy < 0) {
      b.y = r;
      this.events.push({ kind: 'cushion', n: b.n, speed: -b.vy });
      b.vy = -b.vy * CUSHION_RESTITUTION;
    } else if (b.y > POOL_H - r && b.vy > 0) {
      b.y = POOL_H - r;
      this.events.push({ kind: 'cushion', n: b.n, speed: b.vy });
      b.vy = -b.vy * CUSHION_RESTITUTION;
    }
    // English: off a cushion the cue ball runs toward the side it was struck on.
    const spin = this.state.spin;
    if (b.n === 0 && spin.side !== 0 && (b.vx !== inX || b.vy !== inY)) {
      // Right of the way it was travelling (screen y points down), in step with its speed.
      const k = spin.side * SIDE_K;
      b.vx += -inY * k;
      b.vy += inX * k;
      spin.side *= SIDE_DECAY;
    }
  }
}

export interface PoolShotResult {
  /** Balls dropped, in the order they fell. */
  pocketed: number[];
  /** The cue ball went down. */
  scratch: boolean;
  /** The first object ball the cue ball touched (null: it touched none). */
  firstHit: number | null;
  ticks: number;
}

/**
 * Play a whole shot from rest to rest — what the server will use to replay a
 * game shot by shot. The sim is left where the balls stopped.
 */
export function playPoolShot(sim: PoolSim, shot: PoolShot): PoolShotResult {
  const pocketed: number[] = [];
  if (!sim.shoot(shot)) return { pocketed, scratch: false, firstHit: null, ticks: 0 };
  let ticks = 0;
  while (sim.state.moving && ticks < POOL_MAX_SHOT_TICKS) {
    sim.step();
    ticks++;
    for (const e of sim.events) if (e.kind === 'pocket') pocketed.push(e.n);
  }
  return { pocketed, scratch: pocketed.includes(0), firstHit: sim.state.firstHit, ticks };
}
