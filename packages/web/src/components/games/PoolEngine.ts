import {
  PoolSim,
  POOL_BALL_R,
  POOL_H,
  POOL_MAX_POWER,
  POOL_TIP_MAX,
  POOL_W,
  type PoolBall,
  type PoolEvent,
  type PoolShot,
} from '@protoimsg/game-sim';
import type { PoolBallWire } from '@protoimsg/shared';
import { isTextEntry, spaceBelongsToFocus } from '../../lib/key-focus';

// The pool table's renderer: canvas, controls and sound. All physics is the
// sim's (@protoimsg/game-sim); this only draws it and turns input into shots.
//
// Art: "SMS 8-Ball Pool" by chasersgaming (public domain). Everything is
// drawn at the art's own size on a 256×192 canvas, which CSS scales up with
// crisp pixels — table across the middle, sunk balls along the top, and the
// HUD along the bottom: chalk, the power bar, and the cue ball you click to
// choose spin.
//
// Controls (practice):
//   - click the table to take hold of the cue; move the mouse / trackpad to
//     swing it round the cue ball; click again to set it down
//   - Space starts the power gauge; Space again strikes at that power
//   - click the big cue ball (bottom right) to choose where the tip strikes;
//     arrow keys nudge the aim, R re-racks, C changes the cloth

export const POOL_CANVAS_W = 256;
export const POOL_CANVAS_H = 192;

const ART = '/assets/paid/pool';

/** The cloths the table comes in. */
export type PoolCloth = 'green' | 'blue' | 'red';
export const POOL_CLOTHS: readonly PoolCloth[] = ['green', 'blue', 'red'];

/** Where the table sits in its file (the red one is drawn lower in its file). */
const TABLE_SRC: Record<PoolCloth, { x: number; y: number }> = {
  green: { x: 8, y: 16 },
  blue: { x: 8, y: 16 },
  red: { x: 8, y: 40 },
};
const TABLE_W = 240;
const TABLE_H = 136;
/** The table on the canvas, and its playing surface inside the cushions. */
const TABLE_X = 8;
const TABLE_Y = 16;
const SURF_X = 23;
const SURF_Y = 31;
/** Table units → canvas px (a 210 px wide surface for POOL_W units). */
const SCALE = 210 / POOL_W;

/** Ball sprites: 8×8 cells, five rolling frames each. */
const CELL = 8;
const FRAMES = 5;
/** Ball number → [row, first column] on the ball sheet. */
const BALL_CELL: Record<number, readonly [number, number]> = {
  0: [0, 0],
  8: [1, 0],
  1: [2, 0],
  2: [2, 5],
  9: [3, 0],
  10: [3, 5],
  5: [4, 0],
  4: [4, 5],
  13: [5, 0],
  12: [5, 5],
  6: [6, 0],
  14: [7, 0],
  3: [8, 0],
  7: [8, 5],
  11: [9, 0],
  15: [9, 5],
};
/** Table units a ball rolls per animation frame. */
const ROLL_PER_FRAME = 9;

/** Pieces of the HUD sheet: x, y, w, h. */
const GUI = {
  chalk: [146, 0, 22, 24],
  cueStick: [177, 2, 6, 30],
  target: [208, 0, 8, 8],
  bigCueBall: [216, 0, 23, 24],
  pwr: [192, 2, 16, 6],
  p1: [192, 10, 10, 6],
  p2: [192, 18, 11, 6],
} as const;
/** Team names on the top bar: the room they may take, and the fallback font. */
const TEXT_FONT = 'bold 8px sans-serif';
const TEXT_MAX_W = 52;

/**
 * A pixel alphabet to match the HUD sheet's lettering ("PWR", "P1"): five
 * rows tall, '#' lit, letters shown in capitals. Names with anything it
 * doesn't cover (accents, other scripts, emoji) fall back to TEXT_FONT.
 */
const PIXEL_FONT: Record<string, readonly string[]> = {
  A: ['.##.', '#..#', '####', '#..#', '#..#'],
  B: ['###.', '#..#', '###.', '#..#', '###.'],
  C: ['.###', '#...', '#...', '#...', '.###'],
  D: ['###.', '#..#', '#..#', '#..#', '###.'],
  E: ['####', '#...', '###.', '#...', '####'],
  F: ['####', '#...', '###.', '#...', '#...'],
  G: ['.###', '#...', '#.##', '#..#', '.###'],
  H: ['#..#', '#..#', '####', '#..#', '#..#'],
  I: ['###', '.#.', '.#.', '.#.', '###'],
  J: ['..##', '...#', '...#', '#..#', '.##.'],
  K: ['#..#', '#.#.', '##..', '#.#.', '#..#'],
  L: ['#...', '#...', '#...', '#...', '####'],
  M: ['#...#', '##.##', '#.#.#', '#...#', '#...#'],
  N: ['#..#', '##.#', '#.##', '#..#', '#..#'],
  O: ['.##.', '#..#', '#..#', '#..#', '.##.'],
  P: ['###.', '#..#', '###.', '#...', '#...'],
  Q: ['.##.', '#..#', '#..#', '#.##', '.###'],
  R: ['###.', '#..#', '###.', '#.#.', '#..#'],
  S: ['.###', '#...', '.##.', '...#', '###.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..'],
  U: ['#..#', '#..#', '#..#', '#..#', '.##.'],
  V: ['#..#', '#..#', '#..#', '.##.', '.##.'],
  W: ['#...#', '#...#', '#.#.#', '##.##', '#...#'],
  X: ['#..#', '#..#', '.##.', '#..#', '#..#'],
  Y: ['#.#', '#.#', '.#.', '.#.', '.#.'],
  Z: ['####', '...#', '.##.', '#...', '####'],
  '0': ['.##.', '#.##', '#..#', '##.#', '.##.'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###.', '...#', '.##.', '#...', '####'],
  '3': ['###.', '...#', '.##.', '...#', '###.'],
  '4': ['#..#', '#..#', '####', '...#', '...#'],
  '5': ['####', '#...', '###.', '...#', '###.'],
  '6': ['.##.', '#...', '###.', '#..#', '.##.'],
  '7': ['####', '...#', '..#.', '.#..', '.#..'],
  '8': ['.##.', '#..#', '.##.', '#..#', '.##.'],
  '9': ['.##.', '#..#', '.###', '...#', '.##.'],
  ' ': ['..', '..', '..', '..', '..'],
  '-': ['...', '...', '###', '...', '...'],
  '+': ['...', '.#.', '###', '.#.', '...'],
  '.': ['.', '.', '.', '.', '#'],
  ',': ['.', '.', '.', '#', '#'],
  '!': ['#', '#', '#', '.', '#'],
  "'": ['#', '#', '.', '.', '.'],
  '?': ['###.', '...#', '.##.', '....', '.#..'],
  '&': ['.#..', '#.#.', '.#..', '#.#.', '.#.#'],
  _: ['....', '....', '....', '....', '####'],
};

/** The spin picker on the canvas: the big cue ball's centre, and how far the marker reaches. */
const SPIN_X = 227;
const SPIN_Y = 167;
const SPIN_REACH = 8;
/** The power bar. */
const BAR_X = 120;
const BAR_Y = 175;
const BAR_W = 80;
const BAR_H = 6;

const FRAME_MS = 1000 / 60;
/** How long a stopped shot of ours waits for the server's word before going back to its table. */
const CONFIRM_WAIT_MS = 2000;
const MAX_FRAME_GAP_MS = 250;
const MAX_CATCHUP_STEPS = 5;
/** The gauge sweeps empty → full → empty in this long. */
const GAUGE_PERIOD_MS = 1800;
/** A nudge with the arrow keys (radians); Shift for a bigger one. */
const NUDGE = 0.0025;
const NUDGE_BIG = 0.03;

/** The art's palette (the Master System's). */
const INK = {
  cue: '#ffaa00',
  cueDark: '#aa5500',
  tip: '#ffffff',
  guide: '#ffffff',
  frame: '#555555',
  barEmpty: '#000000',
  barLow: '#ffff00',
  barHigh: '#ff0000',
  hud: '#000000',
  /** Without the (paid) table art: a plain rail and cloth. */
  railPlain: '#5a3a1e',
  clothPlain: '#1f7a3a',
};

/** Without the (paid) ball art: each ball a plain disc — 1–7 and 9–15 by colour, the eight black, the cue white. */
const BALL_PLAIN = [
  '#ffffff',
  '#f4c20d',
  '#1d4fd8',
  '#d92020',
  '#6b2fa8',
  '#f07c12',
  '#178a3a',
  '#7a1414',
  '#000000',
];

/** A shot as the server sends it back: what was played, and from where. */
export interface PoolLiveShot {
  seq: number;
  shot: PoolShot;
  from: PoolBallWire[];
}

/** The game as the top bar needs it: the mode, who's on which balls, whose shot. */
export interface PoolLiveGame {
  mode: 'eightBall' | 'teams';
  players: number;
  turn: number;
  groups: readonly ('solids' | 'stripes' | null)[];
  /** Teams: each side's name (null: shown as P1 / P2). */
  teamNames: readonly (string | null)[];
}

/** Playing at the live table: how your shots reach the server. */
export interface PoolLive {
  /** Send a shot; `seq` is the shot number it follows. */
  onShot: (shot: Required<PoolShot>, seq: number) => void;
}

export interface PoolView {
  /** Holding the cue (moving the pointer swings it). */
  aiming: boolean;
  /** The power gauge is running. */
  charging: boolean;
  /** Balls are rolling. */
  moving: boolean;
  /** Balls left on the table (not counting the cue ball). */
  left: number;
  shots: number;
  tipX: number;
  tipY: number;
  cloth: PoolCloth;
}

/** A name in the pixel alphabet, or null if it has a character the alphabet lacks. */
function pixelText(text: string): HTMLCanvasElement | null {
  const glyphs: (readonly string[])[] = [];
  for (const ch of text.toUpperCase()) {
    const g = PIXEL_FONT[ch];
    if (!g) return null;
    glyphs.push(g);
  }
  const width = Math.min(
    TEXT_MAX_W,
    glyphs.reduce((w, g) => w + (g[0]?.length ?? 0) + 1, 0),
  );
  const c = document.createElement('canvas');
  c.width = Math.max(1, width);
  c.height = 5;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = INK.tip;
  let x = 0;
  for (const rows of glyphs) {
    rows.forEach((row, ry) => {
      for (let rx = 0; rx < row.length; rx++) if (row[rx] === '#') g.fillRect(x + rx, ry, 1, 1);
    });
    x += (rows[0]?.length ?? 0) + 1;
  }
  return c;
}

/** A name the pixel alphabet can't spell: drawn in a small font, every pixel on or off. */
function fontText(text: string): HTMLCanvasElement | null {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  if (!g) return null;
  g.font = TEXT_FONT;
  c.width = Math.max(1, Math.min(TEXT_MAX_W, Math.ceil(g.measureText(text).width) + 1));
  c.height = 8;
  g.font = TEXT_FONT;
  g.textBaseline = 'top';
  g.fillStyle = INK.tip;
  g.fillText(text, 0, -1, TEXT_MAX_W);
  const data = g.getImageData(0, 0, c.width, c.height);
  for (let i = 3; i < data.data.length; i += 4) data.data[i] = (data.data[i] ?? 0) >= 110 ? 255 : 0;
  g.putImageData(data, 0, 0);
  return c;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve(img);
    };
    img.onerror = () => {
      reject(new Error(`pool: couldn't load ${src}`));
    };
    img.src = src;
  });
}

export class PoolEngine {
  private ctx: CanvasRenderingContext2D;
  private sim = new PoolSim();
  /** Aim, radians: 0 points right, down the table. */
  private angle = 0;
  private aiming = false;
  private chargeStart: number | null = null;
  private tipX = 0;
  private tipY = 0;
  private cloth: PoolCloth;
  private tables = new Map<PoolCloth, HTMLImageElement>();
  private balls = new Map<PoolCloth, HTMLImageElement>();
  private gui: HTMLImageElement | null = null;
  /** How far each ball has rolled (for its animation frame). */
  private rolled = new Map<number, { x: number; y: number; d: number }>();
  /** Balls sunk since the rack, in order (shown along the top). */
  private sunk: number[] = [];
  private raf = 0;
  private last = 0;
  private acc = 0;
  private destroyed = false;
  private audio: AudioContext | null = null;
  private lastView = '';
  /** Live: the table on the server, and you a player at it (null: practice, on your own). */
  private live: PoolLive | null = null;
  /** Live: the game in progress (who plays which balls, whose shot), for the top bar. */
  private liveGame: PoolLiveGame | null = null;
  /** Team names drawn as pixels, made once each. */
  private textCache = new Map<string, HTMLCanvasElement>();
  /** Live: may you shoot right now (your turn, in a game)? */
  private canShoot = false;
  /** Live: the last shot number we've caught up to (-1: nothing yet — the first table snaps). */
  private liveSeq = -1;
  /** Live: the shot now rolling on screen, and the balls the server says it ends with. */
  private rollingSeq: number | null = null;
  private settleTo: PoolBallWire[] | null = null;
  /** Live: the server's latest table while our own shot waits to be confirmed. */
  private latest: PoolBallWire[] | null = null;
  /** Live: our shot has stopped but the server hasn't said so yet — give up waiting after a bit. */
  private confirmTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private onView: (view: PoolView) => void,
    cloth: PoolCloth = 'green',
    live: PoolLive | null = null,
  ) {
    this.live = live;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('pool: no 2d canvas');
    this.ctx = ctx;
    this.cloth = cloth;
    canvas.width = POOL_CANVAS_W;
    canvas.height = POOL_CANVAS_H;
    ctx.imageSmoothingEnabled = false;
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('keydown', this.onKey);
    void this.loadArt();
    this.raf = requestAnimationFrame(this.loop);
    this.emit();
  }

  private async loadArt(): Promise<void> {
    const results = await Promise.allSettled([
      ...POOL_CLOTHS.map((c) => loadImage(`${ART}/table_${c}.png`)),
      ...POOL_CLOTHS.map((c) => loadImage(`${ART}/balls_${c}.png`)),
      loadImage(`${ART}/gui.png`),
    ]);
    if (this.destroyed) return;
    POOL_CLOTHS.forEach((c, i) => {
      const table = results[i];
      const balls = results[i + POOL_CLOTHS.length];
      if (table?.status === 'fulfilled') this.tables.set(c, table.value);
      if (balls?.status === 'fulfilled') this.balls.set(c, balls.value);
    });
    const gui = results[POOL_CLOTHS.length * 2];
    if (gui?.status === 'fulfilled') this.gui = gui.value;
  }

  /** Change the cloth (the table's colour). */
  setCloth(cloth: PoolCloth): void {
    this.cloth = cloth;
    this.emit();
  }

  /**
   * Live: the table as the server has it. A shot that follows the one we
   * last saw is played out on screen from where it started (the same
   * deterministic physics as the server), then the balls settle where the
   * server says; anything further behind snaps straight there.
   */
  applyLive(
    table: {
      balls: PoolBallWire[];
      seq: number;
      lastShot: PoolLiveShot | null;
      cloth: PoolCloth;
      game: PoolLiveGame | null;
    },
    canShoot: boolean,
  ): void {
    if (!this.live) return;
    this.liveGame = table.game;
    this.cloth = table.cloth;
    this.canShoot = canShoot;
    if (!canShoot) {
      this.aiming = false;
      this.chargeStart = null;
    }
    if (table.seq === this.liveSeq) {
      // Same shot count (a rack, a turn passing, someone joining, our shot
      // turned away): match the table. A shot still rolling settles there
      // when it stops — the newest table always wins.
      if (this.rollingSeq === null) {
        this.sim.setBalls(table.balls);
        this.syncSunk();
      } else if (this.rollingSeq === this.liveSeq) {
        this.settleTo = table.balls;
      } else {
        // Our own shot, not yet confirmed: if the server turns it away, this is the table.
        this.latest = table.balls;
      }
    } else if (table.seq === this.liveSeq + 1 && table.lastShot?.seq === table.seq) {
      this.clearConfirm();
      if (this.rollingSeq === table.seq && !this.sim.state.moving) {
        // Our shot, confirmed after it had already stopped here.
        this.snap(table.balls, table.seq);
        this.emit();
        return;
      }
      if (this.rollingSeq !== table.seq) {
        // Someone else's shot (or ours, from another tab): play it out.
        this.sim.setBalls(table.lastShot.from);
        this.syncSunk();
        if (this.sim.shoot(table.lastShot.shot)) {
          this.sound('cue', table.lastShot.shot.power / POOL_MAX_POWER);
        }
        this.rollingSeq = table.seq;
      }
      this.settleTo = table.balls;
      this.liveSeq = table.seq;
    } else {
      this.snap(table.balls, table.seq);
    }
    this.emit();
  }

  /** Straight to the server's table (we'd fallen behind). */
  private snap(balls: PoolBallWire[], seq: number): void {
    this.clearConfirm();
    this.sim.setBalls(balls);
    this.liveSeq = seq;
    this.rollingSeq = null;
    this.settleTo = null;
    this.latest = null;
    this.syncSunk();
  }

  private clearConfirm(): void {
    if (this.confirmTimer) clearTimeout(this.confirmTimer);
    this.confirmTimer = null;
  }

  /** Live: the sunk balls along the top come from the table itself. */
  private syncSunk(): void {
    if (!this.live) return;
    this.sunk = this.sim.state.balls
      .filter((b) => b.n !== 0 && b.pocket !== null)
      .map((b) => b.n)
      .sort((a, b) => a - b);
  }

  /** Rack them up again. */
  rerack(): void {
    if (this.live) return;
    this.sim.rerack();
    this.chargeStart = null;
    this.aiming = false;
    this.angle = 0;
    this.sunk = [];
    this.rolled.clear();
    this.emit();
  }

  /** Space: start the gauge, or strike at the power it's showing. */
  charge(): void {
    if (this.sim.state.moving || (this.live && !this.canShoot)) return;
    if (this.chargeStart === null) {
      this.chargeStart = performance.now();
      this.aiming = false;
      this.wakeAudio();
    } else {
      this.strike(this.gaugePower());
    }
    this.emit();
  }

  /** Where the tip strikes, -POOL_TIP_MAX..POOL_TIP_MAX each way (screen y down = below centre). */
  setTip(x: number, y: number): void {
    const c = (v: number) => Math.max(-POOL_TIP_MAX, Math.min(POOL_TIP_MAX, Math.round(v)));
    let tx = c(x);
    let ty = c(y);
    // Keep it on the ball: off the edge, pull it back in.
    while (tx * tx + ty * ty > POOL_TIP_MAX * POOL_TIP_MAX) {
      tx -= Math.sign(tx);
      ty -= Math.sign(ty);
    }
    this.tipX = tx;
    this.tipY = ty;
    this.emit();
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('keydown', this.onKey);
    this.clearConfirm();
    void this.audio?.close();
    this.audio = null;
  }

  // ── Input ─────────────────────────────────────────────────────────────

  /**
   * Pointer position in canvas px. The canvas is drawn letterboxed in its box
   * (object-fit: contain) so the table keeps its shape however the window is
   * sized: map into the drawn area, not the whole box.
   */
  private point(e: PointerEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const scale = Math.min(rect.width / POOL_CANVAS_W, rect.height / POOL_CANVAS_H);
    const left = rect.left + (rect.width - POOL_CANVAS_W * scale) / 2;
    const top = rect.top + (rect.height - POOL_CANVAS_H * scale) / 2;
    return { x: (e.clientX - left) / scale, y: (e.clientY - top) / scale };
  }

  private onPointerDown = (e: PointerEvent): void => {
    const p = this.point(e);
    if (this.live && !this.canShoot) return;
    this.wakeAudio();
    // The spin picker: where on the cue ball the tip will strike.
    const dx = p.x - SPIN_X;
    const dy = p.y - SPIN_Y;
    if (dx * dx + dy * dy <= 13 * 13) {
      this.setTip((dx / SPIN_REACH) * POOL_TIP_MAX, (dy / SPIN_REACH) * POOL_TIP_MAX);
      return;
    }
    if (this.sim.state.moving || this.chargeStart !== null) return;
    // On the table: take hold of the cue (or set it down).
    this.aiming = !this.aiming;
    if (this.aiming) this.aimAt(p);
    this.emit();
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.aiming || this.sim.state.moving) return;
    this.aimAt(this.point(e));
  };

  private aimAt(p: { x: number; y: number }): void {
    const cue = this.sim.cue;
    const cx = SURF_X + cue.x * SCALE;
    const cy = SURF_Y + cue.y * SCALE;
    if (Math.abs(p.x - cx) + Math.abs(p.y - cy) < 0.5) return;
    this.angle = Math.atan2(p.y - cy, p.x - cx);
  }

  private onKey = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isTextEntry(e.target)) return;
    if (e.key === ' ') {
      // A button the keyboard focused takes Space; one you clicked doesn't.
      if (spaceBelongsToFocus(e.target)) return;
      e.preventDefault();
      if (!e.repeat) this.charge();
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, [role="button"], [role="tab"]')) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      if (this.sim.state.moving) return;
      const step = e.shiftKey ? NUDGE_BIG : NUDGE;
      this.angle += e.key === 'ArrowLeft' ? -step : step;
    } else if ((e.key === 'c' || e.key === 'C') && !e.repeat && !this.live) {
      // C: the next cloth.
      const i = POOL_CLOTHS.indexOf(this.cloth);
      this.setCloth(POOL_CLOTHS[(i + 1) % POOL_CLOTHS.length] ?? 'green');
    } else if (e.key === 'r' || e.key === 'R') {
      if (!e.repeat) this.rerack();
    }
  };

  /** The gauge's power now: a triangle wave, empty → full → empty. */
  private gaugePower(): number {
    if (this.chargeStart === null) return 0;
    const t = ((performance.now() - this.chargeStart) % GAUGE_PERIOD_MS) / GAUGE_PERIOD_MS;
    const level = t < 0.5 ? t * 2 : 2 - t * 2;
    return Math.max(1, Math.round(level * POOL_MAX_POWER));
  }

  private strike(power: number): void {
    this.chargeStart = null;
    const cue = this.sim.cue;
    // A shot is integers: a point far down the line of aim, and the power.
    const shot = {
      aimX: Math.round(cue.x + Math.cos(this.angle) * 1000),
      aimY: Math.round(cue.y + Math.sin(this.angle) * 1000),
      power,
      tipX: this.tipX,
      tipY: this.tipY,
    };
    if (this.live) {
      if (!this.canShoot || this.rollingSeq !== null) return;
      // Tell the server, and roll it here at once: the physics is the same
      // on both sides, so what you see is what it'll say happened.
      this.live.onShot(shot, this.liveSeq);
      this.canShoot = false;
      this.rollingSeq = this.liveSeq + 1;
    }
    if (this.sim.shoot(shot)) this.sound('cue', power / POOL_MAX_POWER);
  }

  // ── Loop ──────────────────────────────────────────────────────────────

  private loop = (now: number): void => {
    if (this.destroyed) return;
    if (this.last === 0) this.last = now;
    this.acc += Math.min(now - this.last, MAX_FRAME_GAP_MS);
    this.last = now;
    let steps = 0;
    while (this.acc >= FRAME_MS && steps < MAX_CATCHUP_STEPS) {
      this.acc -= FRAME_MS;
      steps++;
      const wasMoving = this.sim.state.moving;
      this.sim.step();
      for (const e of this.sim.events) {
        if (e.kind === 'pocket' && e.n !== 0) this.sunk.push(e.n);
      }
      this.playEvents(this.sim.events);
      if (wasMoving && !this.sim.state.moving) this.shotOver();
    }
    if (steps === MAX_CATCHUP_STEPS) this.acc = 0;
    this.draw();
    this.emit();
    this.raf = requestAnimationFrame(this.loop);
  };

  /** The balls have stopped. */
  private shotOver(): void {
    if (this.live) {
      // Settle exactly where the server put them (respots and all).
      if (this.settleTo) {
        this.snap(this.settleTo, this.liveSeq);
      } else if (this.rollingSeq === this.liveSeq + 1) {
        // Our own shot stopped before the server confirmed it: wait for the
        // confirmation (applyLive settles it). If it never comes — the shot
        // was turned away — go back to the server's table.
        if (!this.confirmTimer) {
          this.confirmTimer = setTimeout(() => {
            this.confirmTimer = null;
            if (this.rollingSeq === this.liveSeq + 1) {
              this.snap(this.latest ?? this.sim.state.balls, this.liveSeq);
              this.emit();
            }
          }, CONFIRM_WAIT_MS);
        }
      } else {
        this.rollingSeq = null;
      }
      return;
    }
    // Practice: a scratched cue ball comes back for the next shot.
    if (this.sim.cue.pocket !== null) this.sim.respot();
  }

  private emit(): void {
    const s = this.sim.state;
    const view: PoolView = {
      aiming: this.aiming,
      charging: this.chargeStart !== null,
      moving: s.moving,
      left: s.balls.filter((b) => b.n !== 0 && b.pocket === null).length,
      shots: s.shots,
      tipX: this.tipX,
      tipY: this.tipY,
      cloth: this.cloth,
    };
    const key = JSON.stringify(view);
    if (key === this.lastView) return;
    this.lastView = key;
    this.onView(view);
  }

  // ── Sound ─────────────────────────────────────────────────────────────

  private wakeAudio(): void {
    if (this.audio) return;
    const w = window as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const AC = w.AudioContext ?? w.webkitAudioContext;
    if (AC) this.audio = new AC();
  }

  private playEvents(events: readonly PoolEvent[]): void {
    // One sound of each kind per tick, the loudest: a break is a clack, not a roar.
    let hit = 0;
    let cushion = 0;
    let pocket = false;
    for (const e of events) {
      if (e.kind === 'hit') hit = Math.max(hit, e.speed);
      else if (e.kind === 'cushion') cushion = Math.max(cushion, e.speed);
      else if (e.kind === 'pocket') pocket = true;
    }
    if (hit > 0.3) this.sound('hit', Math.min(1, hit / 20));
    if (cushion > 0.5) this.sound('cushion', Math.min(1, cushion / 20));
    if (pocket) this.sound('pocket', 1);
  }

  /** Little square-wave blips, like the console the art is drawn after. */
  private sound(kind: 'cue' | 'hit' | 'cushion' | 'pocket', loud: number): void {
    const ac = this.audio;
    if (!ac) return;
    const t = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.connect(gain);
    gain.connect(ac.destination);
    const spec = {
      cue: { type: 'square', f0: 660, f1: 330, dur: 0.05, vol: 0.06 },
      hit: { type: 'square', f0: 1760, f1: 1320, dur: 0.03, vol: 0.07 },
      cushion: { type: 'triangle', f0: 220, f1: 140, dur: 0.07, vol: 0.12 },
      pocket: { type: 'square', f0: 440, f1: 110, dur: 0.2, vol: 0.07 },
    }[kind];
    osc.type = spec.type as OscillatorType;
    osc.frequency.setValueAtTime(spec.f0, t);
    osc.frequency.exponentialRampToValueAtTime(spec.f1, t + spec.dur);
    gain.gain.setValueAtTime(spec.vol * (0.3 + 0.7 * loud), t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + spec.dur);
    osc.start(t);
    osc.stop(t + spec.dur + 0.01);
  }

  // ── Drawing ───────────────────────────────────────────────────────────

  private draw(): void {
    const ctx = this.ctx;
    ctx.fillStyle = INK.hud;
    ctx.fillRect(0, 0, POOL_CANVAS_W, POOL_CANVAS_H);
    const table = this.tables.get(this.cloth);
    if (table) {
      const src = TABLE_SRC[this.cloth];
      ctx.drawImage(table, src.x, src.y, TABLE_W, TABLE_H, TABLE_X, TABLE_Y, TABLE_W, TABLE_H);
    } else {
      // No art (a checkout without the paid packs): a plain table, still playable.
      const w = POOL_W * SCALE;
      const h = POOL_H * SCALE;
      ctx.fillStyle = INK.railPlain;
      ctx.fillRect(SURF_X - 6, SURF_Y - 6, w + 12, h + 12);
      ctx.fillStyle = INK.clothPlain;
      ctx.fillRect(SURF_X, SURF_Y, w, h);
    }
    // The cue and its guide: practice, or your turn at a live table.
    const ready =
      !this.sim.state.moving && this.sim.cue.pocket === null && (!this.live || this.canShoot);
    if (ready) this.drawGuide(ctx);
    // Balls further down the table drawn last, so their shadows sit right.
    const live = this.sim.state.balls.filter((b) => b.pocket === null).sort((a, b) => a.y - b.y);
    for (const b of live) this.drawBall(ctx, b);
    if (ready) this.drawCue(ctx);
    this.drawTop(ctx);
    this.drawHud(ctx);
  }

  /** One ball on its rolling frame — centred on its spot, or at `at` (top-left). */
  private drawBall(
    ctx: CanvasRenderingContext2D,
    b: Pick<PoolBall, 'n' | 'x' | 'y'>,
    at?: { x: number; y: number },
  ): void {
    const sheet = this.balls.get(this.cloth);
    const cell = BALL_CELL[b.n];
    if (!sheet) {
      const cx = at ? at.x + CELL / 2 : SURF_X + b.x * SCALE;
      const cy = at ? at.y + CELL / 2 : SURF_Y + b.y * SCALE;
      ctx.fillStyle = BALL_PLAIN[b.n > 8 ? b.n - 8 : b.n] ?? INK.tip;
      ctx.beginPath();
      ctx.arc(Math.round(cx), Math.round(cy), Math.max(2, POOL_BALL_R * SCALE), 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    if (!cell) return;
    const x = at ? at.x : Math.round(SURF_X + b.x * SCALE - CELL / 2);
    const y = at ? at.y : Math.round(SURF_Y + b.y * SCALE - CELL / 2);
    const frame = at ? 0 : this.rollFrame(b);
    ctx.drawImage(sheet, (cell[1] + frame) * CELL, cell[0] * CELL, CELL, CELL, x, y, CELL, CELL);
  }

  /** Which of a ball's five frames it's on, from how far it has rolled. */
  private rollFrame(b: Pick<PoolBall, 'n' | 'x' | 'y'>): number {
    let r = this.rolled.get(b.n);
    if (!r) {
      r = { x: b.x, y: b.y, d: 0 };
      this.rolled.set(b.n, r);
    }
    r.d += Math.hypot(b.x - r.x, b.y - r.y);
    r.x = b.x;
    r.y = b.y;
    return Math.floor(r.d / ROLL_PER_FRAME) % FRAMES;
  }

  /** A pixel at a time (every `every`th for a dotted line), so lines stay as crisp as the art. */
  private plot(
    ctx: CanvasRenderingContext2D,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    every = 1,
  ): void {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let i = 0; i <= n; i += every) {
      ctx.fillRect(
        Math.round(x0 + ((x1 - x0) * i) / (n || 1)),
        Math.round(y0 + ((y1 - y0) * i) / (n || 1)),
        1,
        1,
      );
    }
  }

  /** The line of aim: dotted, to the first ball (with its ghost) or cushion it would meet. */
  private drawGuide(ctx: CanvasRenderingContext2D): void {
    const cue = this.sim.cue;
    const dx = Math.cos(this.angle);
    const dy = Math.sin(this.angle);
    let best = Infinity;
    let target: PoolBall | null = null;
    const min = 2 * POOL_BALL_R;
    for (const b of this.sim.state.balls) {
      if (b === cue || b.pocket !== null) continue;
      const ox = b.x - cue.x;
      const oy = b.y - cue.y;
      const along = ox * dx + oy * dy;
      if (along <= 0) continue;
      const off2 = ox * ox + oy * oy - along * along;
      if (off2 > min * min) continue;
      const t = along - Math.sqrt(min * min - off2);
      if (t < best) {
        best = t;
        target = b;
      }
    }
    const r = POOL_BALL_R;
    const tx = dx > 0 ? (POOL_W - r - cue.x) / dx : dx < 0 ? (r - cue.x) / dx : Infinity;
    const ty = dy > 0 ? (POOL_H - r - cue.y) / dy : dy < 0 ? (r - cue.y) / dy : Infinity;
    const wall = Math.min(tx, ty);
    const t = Math.min(best, wall);
    const sx = SURF_X + cue.x * SCALE;
    const sy = SURF_Y + cue.y * SCALE;
    const ex = SURF_X + (cue.x + dx * t) * SCALE;
    const ey = SURF_Y + (cue.y + dy * t) * SCALE;
    ctx.fillStyle = INK.guide;
    this.plot(
      ctx,
      Math.round(sx + dx * 5),
      Math.round(sy + dy * 5),
      Math.round(ex),
      Math.round(ey),
      3,
    );
    // The ghost ball: where the cue ball will be at the hit.
    ctx.globalAlpha = 0.5;
    this.drawBall(ctx, cue, { x: Math.round(ex - CELL / 2), y: Math.round(ey - CELL / 2) });
    ctx.globalAlpha = 1;
    if (target && best <= wall) {
      // Where the object ball will head: along the line from the ghost through its centre.
      const gx = cue.x + dx * best;
      const gy = cue.y + dy * best;
      const nx = (target.x - gx) / min;
      const ny = (target.y - gy) / min;
      const ox = SURF_X + target.x * SCALE;
      const oy = SURF_Y + target.y * SCALE;
      ctx.fillStyle = INK.barLow;
      this.plot(
        ctx,
        Math.round(ox + nx * 5),
        Math.round(oy + ny * 5),
        Math.round(ox + nx * 16),
        Math.round(oy + ny * 16),
        2,
      );
    }
  }

  /** The cue behind the cue ball, drawn back further the harder the gauge reads. */
  private drawCue(ctx: CanvasRenderingContext2D): void {
    const cue = this.sim.cue;
    const cx = SURF_X + cue.x * SCALE;
    const cy = SURF_Y + cue.y * SCALE;
    const dx = Math.cos(this.angle);
    const dy = Math.sin(this.angle);
    const pull = 5 + (this.gaugePower() / POOL_MAX_POWER) * 12;
    const len = 70;
    const tipX = Math.round(cx - dx * pull);
    const tipY = Math.round(cy - dy * pull);
    const buttX = Math.round(cx - dx * (pull + len));
    const buttY = Math.round(cy - dy * (pull + len));
    // A dark edge under the wood, the wood, then the white tip.
    ctx.fillStyle = INK.cueDark;
    this.plot(ctx, tipX + 1, tipY + 1, buttX + 1, buttY + 1);
    ctx.fillStyle = INK.cue;
    this.plot(ctx, tipX, tipY, buttX, buttY);
    ctx.fillStyle = INK.tip;
    this.plot(ctx, tipX, tipY, Math.round(tipX - dx * 2), Math.round(tipY - dy * 2));
  }

  /**
   * Along the top: each side — P1 and P2, or the teams' names — with the
   * balls of its group that are down, and an arrow at whoever's shot it is.
   * Practice: P1 and everything sunk.
   */
  private drawTop(ctx: CanvasRenderingContext2D): void {
    const game = this.live ? this.liveGame : null;
    if (!game) {
      this.drawLabel(ctx, 1, 10, 5);
      this.sunk.slice(0, 15).forEach((n, i) => {
        this.drawBall(ctx, { n, x: 0, y: 0 }, { x: 24 + i * 9, y: 4 });
      });
      return;
    }
    const down = new Set(this.sunk);
    const width = Math.floor((POOL_CANVAS_W - 20) / 2);
    // Whose shot: seats alternate sides, so it's the shooter's side.
    const turnSide = game.turn % 2;
    const claimed = new Set<number>();
    for (let side = 0; side < 2; side++) {
      const x = 10 + side * width;
      if (side === turnSide) this.drawTurnMarker(ctx, x - 6, 5);
      // Teams show their names; otherwise (and until named) P1 / P2.
      const name = game.mode === 'teams' ? (game.teamNames[side] ?? null) : null;
      const labelW = name
        ? this.drawText(ctx, name, x, 4)
        : (this.drawLabel(ctx, side === 0 ? 1 : 2, x, 5), 10);
      const group = game.groups[side] ?? null;
      const mine =
        group === 'solids'
          ? [1, 2, 3, 4, 5, 6, 7]
          : group === 'stripes'
            ? [9, 10, 11, 12, 13, 14, 15]
            : [];
      mine
        .filter((n) => down.has(n))
        .forEach((n, i) => {
          claimed.add(n);
          this.drawBall(ctx, { n, x: 0, y: 0 }, { x: x + labelW + 4 + i * 9, y: 4 });
        });
    }
    // Table still open: what's down so far waits in the middle, nobody's yet.
    const loose = this.sunk.filter((n) => !claimed.has(n) && n !== 8);
    loose.forEach((n, i) => {
      this.drawBall(ctx, { n, x: 0, y: 0 }, { x: width - 20 + i * 9, y: 4 });
    });
  }

  /**
   * A team name in crisp pixels, to sit with the art: drawn small, then every
   * pixel either fully lit or not (no blur when it's scaled up). Returns its width.
   */
  private drawText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number): number {
    let img = this.textCache.get(text);
    if (!img) {
      img = pixelText(text) ?? fontText(text) ?? undefined;
      if (!img) return 0;
      this.textCache.set(text, img);
    }
    ctx.drawImage(img, x, y + 1);
    return img.width;
  }

  /** "P1" or "P2", from the HUD sheet's own lettering. */
  private drawLabel(ctx: CanvasRenderingContext2D, n: 1 | 2, x: number, y: number): void {
    const gui = this.gui;
    if (!gui) return;
    const [sx, sy, w, h] = n === 1 ? GUI.p1 : GUI.p2;
    ctx.drawImage(gui, sx, sy, w, h, x, y, w, h);
  }

  /** A little yellow arrow: whose shot it is. */
  private drawTurnMarker(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.fillStyle = INK.barLow;
    for (let i = 0; i < 3; i++) ctx.fillRect(x + i, y + i, 1, 5 - i * 2);
  }

  /** Along the bottom: chalk, the power bar, and the spin picker. */
  private drawHud(ctx: CanvasRenderingContext2D): void {
    const gui = this.gui;
    if (gui) {
      const piece = (k: keyof typeof GUI, dx: number, dy: number) => {
        const [x, y, w, h] = GUI[k];
        ctx.drawImage(gui, x, y, w, h, dx, dy, w, h);
      };
      piece('chalk', 10, 160);
      piece('pwr', BAR_X - 20, BAR_Y);
      piece('bigCueBall', SPIN_X - 11, SPIN_Y - 11);
      piece('cueStick', SPIN_X - 3, SPIN_Y + 12);
      // The spin marker, where the tip will strike.
      const [x, y, w, h] = GUI.target;
      ctx.drawImage(
        gui,
        x,
        y,
        w,
        h,
        Math.round(SPIN_X + (this.tipX / POOL_TIP_MAX) * SPIN_REACH - w / 2),
        Math.round(SPIN_Y + (this.tipY / POOL_TIP_MAX) * SPIN_REACH - h / 2),
        w,
        h,
      );
    }
    // Power: yellow, turning red for the hardest shots, filled to the gauge.
    const level = this.gaugePower() / POOL_MAX_POWER;
    ctx.fillStyle = INK.frame;
    ctx.fillRect(BAR_X - 1, BAR_Y - 1, BAR_W + 2, BAR_H + 2);
    ctx.fillStyle = INK.barEmpty;
    ctx.fillRect(BAR_X, BAR_Y, BAR_W, BAR_H);
    const fill = Math.round(BAR_W * level);
    const yellow = Math.round(BAR_W * 0.7);
    ctx.fillStyle = INK.barLow;
    ctx.fillRect(BAR_X, BAR_Y, Math.min(fill, yellow), BAR_H);
    if (fill > yellow) {
      ctx.fillStyle = INK.barHigh;
      ctx.fillRect(BAR_X + yellow, BAR_Y, fill - yellow, BAR_H);
    }
  }
}
