import {
  playBasketballShot,
  BB_ANGLE_MAX,
  BB_ANGLE_MIN,
  BB_BOARD_BOTTOM,
  BB_BOARD_TOP,
  BB_BOARD_X,
  BB_HOOP_X,
  BB_HOOP_Y,
  BB_RIM,
  BB_BALL_R,
} from '@protoimsg/game-sim';
import type { BasketballShotWire } from '@protoimsg/shared';
import {
  RaceEngine,
  RACE_CANVAS_H,
  RACE_LANE_TOP,
  RACE_LANE_W,
  laneX,
  type RaceEngineHooks,
} from './RaceEngine';

// The arcade's three basketball hoops, side by side, seen from behind the
// shooter: each a backboard and rim up at the far end of its cage, the ball
// flying up and away (smaller as it goes). The sim is side-on — distance to
// the hoop and height — so this projects it: further away is higher up the
// screen and smaller. Every shot is replayed from the sim (playBasketballShot)
// with the server's seed, so every screen sees the make the server called.

type Pt = { x: number; y: number };

/** Where the floor meets the far wall, and where it starts at your feet (canvas px). */
const HORIZON = 46;
const FEET = RACE_CANVAS_H - 8;
/** How fast things shrink with distance, and court units → px up close. */
const DEPTH = 1.5;
const UNIT = 1.3;
/** A default angle for the first shot: a comfortable arc. */
const START_ANGLE = 50;

const INK = {
  cage: '#1a2238',
  floor: '#b5763c',
  floorLine: '#8a5a2b',
  net: 'rgba(255, 255, 255, 0.35)',
  board: '#f4f4f4',
  boardEdge: '#c0392b',
  rim: '#ff7a1a',
  ball: '#e8742a',
  seam: '#5a2a10',
  shadow: 'rgba(0, 0, 0, 0.35)',
  you: '#7fdbff',
  aim: '#ffffff',
  gauge: '#ffe066',
  score: '#ffffff',
};

export class BasketballEngine extends RaceEngine<BasketballShotWire, Pt> {
  protected readonly aimMin = BB_ANGLE_MIN;
  protected readonly aimMax = BB_ANGLE_MAX;
  protected readonly aimStep = 1;
  protected readonly aimStepBig = 5;
  protected readonly aimUpKeys = ['ArrowUp', 'ArrowRight'];
  protected readonly aimDownKeys = ['ArrowDown', 'ArrowLeft'];

  constructor(canvas: HTMLCanvasElement, hooks: RaceEngineHooks<BasketballShotWire>) {
    super(canvas, hooks, START_ANGLE);
  }

  protected makeInput(angle: number, power: number): BasketballShotWire {
    return { angle, power };
  }

  protected flightPath(input: BasketballShotWire, seed: number): Pt[] {
    return playBasketballShot(input, seed).path;
  }

  protected aimFromPoint(_lane: number, _x: number, y: number): number | null {
    // Up your cage: higher is a steeper shot.
    const t = (FEET - y) / (FEET - RACE_LANE_TOP - 20);
    return BB_ANGLE_MIN + Math.min(1, Math.max(0, t)) * (BB_ANGLE_MAX - BB_ANGLE_MIN);
  }

  /** How big something `x` court units away looks (1 at your hands). */
  private scale(x: number): number {
    return 1 / (1 + (Math.max(-20, x) / BB_HOOP_X) * DEPTH);
  }

  /** A point in court units (distance, height) on screen, and how big it looks there. */
  private px(lane: number, x: number, y: number): { x: number; y: number; s: number } {
    const s = this.scale(x);
    const floor = HORIZON + (FEET - HORIZON) * s;
    return { x: laneX(lane) + RACE_LANE_W / 2, y: floor - y * UNIT * s, s };
  }

  protected draw(): void {
    const ctx = this.ctx;
    ctx.fillStyle = INK.cage;
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    for (let lane = 0; lane < this.lanes.length; lane++) {
      this.drawHoop(lane);
      this.dimIfFree(lane);
    }
    this.drawPops((lane) => this.px(lane, BB_HOOP_X, BB_HOOP_Y + 24).y);
  }

  private drawHoop(lane: number): void {
    const ctx = this.ctx;
    const x0 = laneX(lane);
    const mid = x0 + RACE_LANE_W / 2;
    const mine = lane === this.myLane;
    // The cage, and its floor running away to the wall.
    ctx.fillStyle = mine ? INK.you : INK.floorLine;
    ctx.fillRect(x0, RACE_LANE_TOP - 2, RACE_LANE_W, RACE_CANVAS_H - RACE_LANE_TOP);
    ctx.fillStyle = INK.cage;
    ctx.fillRect(x0 + 1, RACE_LANE_TOP - 1, RACE_LANE_W - 2, RACE_CANVAS_H - RACE_LANE_TOP - 2);
    const wall = this.px(lane, BB_BOARD_X, 0);
    ctx.fillStyle = INK.floor;
    ctx.beginPath();
    ctx.moveTo(x0 + 1, FEET + 6);
    ctx.lineTo(x0 + RACE_LANE_W - 1, FEET + 6);
    ctx.lineTo(mid + 14, wall.y);
    ctx.lineTo(mid - 14, wall.y);
    ctx.closePath();
    ctx.fill();
    // The backboard, then the rim and its net.
    const boardTop = this.px(lane, BB_BOARD_X, BB_BOARD_TOP);
    const boardBottom = this.px(lane, BB_BOARD_X, BB_BOARD_BOTTOM);
    const half = 22 * UNIT * boardTop.s;
    ctx.fillStyle = INK.boardEdge;
    ctx.fillRect(mid - half - 1, boardTop.y - 1, half * 2 + 2, boardBottom.y - boardTop.y + 2);
    ctx.fillStyle = INK.board;
    ctx.fillRect(mid - half, boardTop.y, half * 2, boardBottom.y - boardTop.y);
    ctx.strokeStyle = INK.boardEdge;
    const box = this.px(lane, BB_BOARD_X, BB_HOOP_Y + 14);
    ctx.strokeRect(mid - 6, box.y, 12, boardBottom.y - box.y - 2);
    const rim = this.px(lane, BB_HOOP_X, BB_HOOP_Y);
    const rimW = BB_RIM * UNIT * rim.s;
    ctx.strokeStyle = INK.net;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(mid + (i * rimW) / 2, rim.y);
      ctx.lineTo(mid + (i * rimW) / 3, rim.y + 7);
      ctx.stroke();
    }
    ctx.strokeStyle = INK.rim;
    ctx.beginPath();
    ctx.ellipse(mid, rim.y, rimW, 2, 0, 0, Math.PI * 2);
    ctx.stroke();
    // The score, over the cage.
    if (this.lanes[lane]) {
      this.text(String(this.shownScore(lane)), mid, 1, INK.score, 'center');
    }
    // Your angle: an arrow from your hands, and the gauge.
    if (mine && this.canThrow) {
      const rad = (this.aim * Math.PI) / 180;
      const len = 22;
      ctx.strokeStyle = INK.aim;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(mid, FEET - 4);
      // Side-on, the arc's angle reads as how far up the screen the arrow points.
      ctx.lineTo(mid + len * Math.cos(rad) * 0.5, FEET - 4 - len * Math.sin(rad));
      ctx.stroke();
      ctx.setLineDash([]);
      this.text(`${String(this.aim)}°`, x0 + 3, FEET - 12, INK.aim, 'left');
      this.drawBall(mid, FEET - 4, 1);
      this.drawGauge(lane, INK.gauge);
    }
    // The shots in the air, furthest first (so nearer balls are drawn over them).
    const balls = (this.flights[lane] ?? [])
      .map((f) => f.path[Math.min(f.frame, f.path.length - 1)])
      .filter((p): p is Pt => p !== undefined)
      .sort((a, b) => b.x - a.x);
    for (const p of balls) {
      const at = this.px(lane, p.x, p.y);
      const floor = this.px(lane, p.x, 0);
      ctx.fillStyle = INK.shadow;
      ctx.beginPath();
      ctx.ellipse(mid, floor.y, 3 * at.s, 1, 0, 0, Math.PI * 2);
      ctx.fill();
      // Behind the rim (further than it, below its height): the rim's drawn over it.
      this.drawBall(mid, at.y, at.s);
      if (p.x > BB_HOOP_X - BB_RIM && p.x < BB_HOOP_X + BB_RIM && p.y < BB_HOOP_Y) {
        ctx.strokeStyle = INK.rim;
        ctx.beginPath();
        ctx.ellipse(mid, rim.y, rimW, 2, 0, 0, Math.PI);
        ctx.stroke();
      }
    }
  }

  private drawBall(x: number, y: number, s: number): void {
    const ctx = this.ctx;
    const r = Math.max(1.5, BB_BALL_R * UNIT * s);
    ctx.fillStyle = INK.ball;
    ctx.beginPath();
    ctx.arc(Math.round(x), Math.round(y), r, 0, Math.PI * 2);
    ctx.fill();
    if (r < 3) return;
    ctx.strokeStyle = INK.seam;
    ctx.beginPath();
    ctx.moveTo(Math.round(x) - r, Math.round(y));
    ctx.lineTo(Math.round(x) + r, Math.round(y));
    ctx.stroke();
  }
}
