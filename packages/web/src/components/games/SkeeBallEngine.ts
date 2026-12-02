import {
  playSkeeRoll,
  SKEE_AIM_MAX,
  SKEE_BOARD_Y,
  SKEE_LANE_HALF,
  SKEE_POCKETS,
  SKEE_POCKET_R,
  SKEE_RAMP_Y,
  SKEE_RINGS,
  SKEE_RING_CENTER,
  SKEE_TOP_Y,
  type SkeePoint,
} from '@protoimsg/game-sim';
import type { SkeeBallRollWire } from '@protoimsg/shared';
import {
  RaceEngine,
  RACE_CANVAS_H,
  RACE_LANE_TOP,
  RACE_LANE_W,
  laneX,
  type RaceEngineHooks,
} from './RaceEngine';

// The arcade's three skee-ball lanes, top-down, side by side: wooden lanes
// running up to the ramp and the target board with its rings and the two
// corner pockets. Every roll is replayed from the sim (playSkeeRoll) with the
// server's seed, so every screen sees the ball land where it was scored.

/** Lane units → canvas px: across, and up the lane (squashed, like looking up it). */
const SX = (RACE_LANE_W / 2 - 4) / SKEE_LANE_HALF;
const SY = (RACE_CANVAS_H - RACE_LANE_TOP - 10) / SKEE_TOP_Y;
const BOTTOM = RACE_CANVAS_H - 6;

const INK = {
  cabinet: '#2a1a3a',
  lane: '#c58b4a',
  laneDark: '#8a5a2b',
  rail: '#5a3a1e',
  ramp: '#e0b070',
  board: '#3b2a4a',
  rings: ['#f2c14e', '#e0703a', '#c94070', '#7a4ab0'],
  pocket: '#ff4040',
  hole: '#120a18',
  ball: '#f4f0e8',
  ballShade: '#b8b0a0',
  shadow: 'rgba(0, 0, 0, 0.35)',
  you: '#7fdbff',
  aim: '#ffffff',
  gauge: '#ffe066',
  score: '#ffffff',
};

export class SkeeBallEngine extends RaceEngine<SkeeBallRollWire, SkeePoint> {
  protected readonly aimMin = -SKEE_AIM_MAX;
  protected readonly aimMax = SKEE_AIM_MAX;
  protected readonly aimStep = 1;
  protected readonly aimStepBig = 5;
  protected readonly aimUpKeys = ['ArrowRight'];
  protected readonly aimDownKeys = ['ArrowLeft'];

  constructor(canvas: HTMLCanvasElement, hooks: RaceEngineHooks<SkeeBallRollWire>) {
    super(canvas, hooks, 0);
  }

  protected makeInput(aim: number, power: number): SkeeBallRollWire {
    return { aim, power };
  }

  protected flightPath(input: SkeeBallRollWire, seed: number): SkeePoint[] {
    return playSkeeRoll(input, seed).path;
  }

  protected aimFromPoint(lane: number, x: number): number | null {
    const mid = laneX(lane) + RACE_LANE_W / 2;
    // Across your lane's width: the edges aim hardest.
    return ((x - mid) / (RACE_LANE_W / 2 - 6)) * SKEE_AIM_MAX;
  }

  /** A point on the lane, in canvas px. */
  private px(lane: number, x: number, y: number): { x: number; y: number } {
    return { x: laneX(lane) + RACE_LANE_W / 2 + x * SX, y: BOTTOM - y * SY };
  }

  protected draw(): void {
    const ctx = this.ctx;
    ctx.fillStyle = INK.cabinet;
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    for (let lane = 0; lane < this.lanes.length; lane++) {
      this.drawLane(lane);
      this.dimIfFree(lane);
    }
    this.drawPops((lane) => this.px(lane, 0, SKEE_RING_CENTER.y).y);
  }

  private drawLane(lane: number): void {
    const ctx = this.ctx;
    const x0 = laneX(lane);
    const mine = lane === this.myLane;
    // The cabinet's rails, and the lane.
    ctx.fillStyle = mine ? INK.you : INK.rail;
    ctx.fillRect(x0, RACE_LANE_TOP - 2, RACE_LANE_W, RACE_CANVAS_H - RACE_LANE_TOP);
    const left = this.px(lane, -SKEE_LANE_HALF, 0).x;
    const width = SKEE_LANE_HALF * 2 * SX;
    const rampY = this.px(lane, 0, SKEE_RAMP_Y).y;
    const boardY = this.px(lane, 0, SKEE_BOARD_Y).y;
    const topY = this.px(lane, 0, SKEE_TOP_Y).y;
    ctx.fillStyle = INK.lane;
    ctx.fillRect(left, rampY, width, BOTTOM - rampY + 2);
    // Planks.
    ctx.fillStyle = INK.laneDark;
    for (let i = 1; i < 4; i++)
      ctx.fillRect(left + Math.round((width * i) / 4), rampY, 1, BOTTOM - rampY);
    ctx.fillStyle = INK.ramp;
    ctx.fillRect(left, boardY, width, rampY - boardY);
    // The board: rings outside in, then the holes.
    ctx.fillStyle = INK.board;
    ctx.fillRect(left, topY, width, boardY - topY);
    const c = this.px(lane, SKEE_RING_CENTER.x, SKEE_RING_CENTER.y);
    // The outer rings run wider than the lane: the board's edges cut them off, as on a real one.
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, topY, width, boardY - topY);
    ctx.clip();
    for (let i = SKEE_RINGS.length - 1; i >= 0; i--) {
      const ring = SKEE_RINGS[i];
      if (!ring) continue;
      ctx.fillStyle = INK.rings[i] ?? INK.board;
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, ring.r * SX, ring.r * SY, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = INK.hole;
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, 2, 2, 0, 0, Math.PI * 2);
    ctx.fill();
    for (const p of SKEE_POCKETS) {
      const pp = this.px(lane, p.x, p.y);
      ctx.fillStyle = INK.pocket;
      ctx.beginPath();
      ctx.ellipse(pp.x, pp.y, SKEE_POCKET_R * SX, SKEE_POCKET_R * SY + 1, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // The score, over the board.
    const l = this.lanes[lane];
    if (l) this.text(String(this.shownScore(lane)), x0 + RACE_LANE_W / 2, 1, INK.score, 'center');
    // Your aim: where the ball leaves your hand, and the way it's headed.
    if (mine && this.canThrow) {
      const from = this.px(lane, 0, 0);
      const to = this.px(lane, this.aim * 0.9, 40);
      ctx.strokeStyle = INK.aim;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
      ctx.setLineDash([]);
      this.drawBall(from.x, from.y, 0);
      this.drawGauge(lane, INK.gauge);
    }
    for (const f of this.flights[lane] ?? []) {
      const p = f.path[Math.min(f.frame, f.path.length - 1)];
      if (!p) continue;
      const at = this.px(lane, p.x, p.y);
      // Its shadow stays on the lane; the ball rises off it.
      ctx.fillStyle = INK.shadow;
      ctx.beginPath();
      ctx.ellipse(at.x, at.y, 2, 1, 0, 0, Math.PI * 2);
      ctx.fill();
      this.drawBall(at.x, at.y - p.z * SY, p.z);
    }
  }

  private drawBall(x: number, y: number, z: number): void {
    const ctx = this.ctx;
    const r = 2 + Math.min(2, z / 12);
    ctx.fillStyle = INK.ballShade;
    ctx.beginPath();
    ctx.arc(Math.round(x), Math.round(y), r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = INK.ball;
    ctx.beginPath();
    ctx.arc(Math.round(x) - 0.5, Math.round(y) - 0.5, r - 0.8, 0, Math.PI * 2);
    ctx.fill();
  }
}
