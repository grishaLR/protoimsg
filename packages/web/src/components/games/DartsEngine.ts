import {
  dartsAfterThrow,
  dartsSway,
  newDartsGame,
  throwDart,
  DARTS_AIM_MAX,
  DARTS_MAX_POWER,
  DARTS_NUMBERS,
  DARTS_PER_VISIT,
  DARTS_SWEET_POWER,
  DARTS_SWEET_WINDOW,
  type DartHit,
  type DartsGame,
  type DartsStart,
  type DartThrow,
} from '@protoimsg/game-sim';
import { DARTS_FLIGHT_MS, type DartsBoardView } from '@protoimsg/shared';
import { isTextEntry, spaceBelongsToFocus } from '../../lib/key-focus';
import {
  dartboardPaint,
  dartsCrosshair,
  dartsGaugePower,
  dartsOutcome,
  dartsStanding,
  dartsStep,
  dartsTotal,
  dartSticks,
  DARTS_TARGET_MAX_Y,
  type DartboardPaint,
} from './dartsPlay';

// The dartboard's renderer: canvas, controls and sound, built the way the
// pool table's is. Where a dart lands and what it scores is the sim's
// (@protoimsg/game-sim); this only draws it and turns input into throws.
//
// Everything is drawn in code, on a 512×384 canvas that CSS scales up with
// crisp pixels: the board, and the power bar to its right.
//
// Controls:
//   - point at the target (on a touch screen, press and drag); arrow keys
//     nudge it. The crosshair sways round it, like an unsteady hand
//   - Space starts the power gauge; Space again throws at the crosshair
//   - R starts practice again

export const DARTS_CANVAS_W = 512;
export const DARTS_CANVAS_H = 384;

/** The bull on the canvas, and board units (0.1 mm) → canvas px. */
const CX = 228;
const CY = 192;
const SCALE = 0.1;
/** The middle of the numbers' ring, in board units. */
const NUMBER_R = 1800;

/** The power bar: upright, filling from the bottom. */
const BAR_X = 472;
const BAR_Y = 42;
const BAR_W = 16;
const BAR_H = 300;

/** The visit's total, big, in the corner clear of the board. */
const TOTAL_X = 12;
const TOTAL_Y = 12;
const TOTAL_PX = 6;

/** Once a visit's over its darts stay up this long, then they're pulled out. */
export const DARTS_PULL_MS = 1500;
/** How long a throw of ours waits for the server's word before going back to its board. */
const CONFIRM_WAIT_MS = 2000;
/** A nudge with the arrow keys (board units); Shift for a bigger one. */
const NUDGE = 10;
const NUDGE_BIG = 100;
/** Each throw starts somewhere else in the sway, up to this far along (ms). */
const SWAY_SPREAD_MS = 600_000;

const INK = {
  wall: '#1c1512',
  number: '#ffffff',
  outline: '#000000',
  aim: '#ffffff',
  aimDot: '#ffff00',
  steel: '#e8e8e8',
  barrel: '#c9a227',
  flight: '#3d7bff',
  flightDark: '#1d3f99',
  frame: '#777777',
  barEmpty: '#000000',
  barFill: '#ffff00',
  sweet: '#0b6b2c',
  sweetFill: '#35e06a',
  total: '#ffff00',
  totalBust: '#ff4040',
};

/** The board's own colours, as pixels. */
const PAINT: Record<Exclude<DartboardPaint, null>, readonly [number, number, number]> = {
  black: [28, 26, 28],
  cream: [236, 217, 176],
  red: [204, 38, 44],
  green: [22, 128, 62],
  wire: [150, 150, 150],
  surround: [10, 10, 12],
};

/** Digits in pixels, as on the pool table's top bar: five rows, '#' lit. */
const DIGITS: Record<string, readonly string[]> = {
  '0': ['.##.', '#..#', '#..#', '#..#', '.##.'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###.', '...#', '.##.', '#...', '####'],
  '3': ['###.', '...#', '.##.', '...#', '###.'],
  '4': ['#..#', '#..#', '####', '...#', '...#'],
  '5': ['####', '#...', '###.', '...#', '###.'],
  '6': ['.##.', '#...', '###.', '#..#', '.##.'],
  '7': ['####', '...#', '..#.', '.#..', '.#..'],
  '8': ['.##.', '#..#', '.##.', '#..#', '.##.'],
  '9': ['.##.', '#..#', '.###', '...#', '.##.'],
};
const DIGIT_PX = 2;

/** What you practise: a leg on your own, or just throwing. */
export type DartsPractice = DartsStart | 'free';
export const DARTS_PRACTICES: readonly DartsPractice[] = [301, 501, 'free'];

/** Playing at the live board: how your throws reach the server. */
export interface DartsLive {
  /** Send a throw; `seq` is the dart number it follows. */
  onThrow: (t: DartThrow, seq: number) => void;
}

export interface DartsView {
  /** The power gauge is running. */
  charging: boolean;
  /** A dart's in the air (or ours is waiting for the server's word). */
  flying: boolean;
  /** Practice: the leg so far (null: free throw, or the live board). */
  game: DartsGame | null;
  /** Practice: the darts standing in the board, and how many you've thrown in all. */
  standing: DartHit[];
  thrown: number;
  /** The last visit's darts have been pulled out, ready for the next. */
  pulled: boolean;
}

/** A dart on its way to the board. */
interface Flight {
  hit: DartHit;
  start: number;
  /** The darts already in the board under it. */
  under: DartHit[];
}

/** Our own throw, on screen before the server has said it counts. */
interface Pending {
  throw: DartThrow;
  hit: DartHit;
  under: DartHit[];
}

const toPx = (x: number, y: number) => ({
  x: Math.floor(CX + x * SCALE),
  y: Math.floor(CY + y * SCALE),
});

export class DartsEngine {
  private ctx: CanvasRenderingContext2D;
  private board: HTMLCanvasElement | null;
  /** Where you're pointing, in board units (the crosshair sways round it). */
  private target = { x: 0, y: 0 };
  /** A click has set the target down: the mouse can go (to the Throw button) without it. */
  private held = false;
  private swayFrom = 0;
  private chargeStart: number | null = null;
  private flight: Flight | null = null;
  /** The darts in the board, once nothing's in the air. */
  private standing: DartHit[] = [];
  /** When a finished visit's last dart landed (null: the visit's still going). */
  private overSince: number | null = null;
  private raf = 0;
  private destroyed = false;
  private audio: AudioContext | null = null;
  private lastView = '';

  /** Practice: the leg (null: free throw). */
  private game: DartsGame | null = null;
  private thrown = 0;

  /** Live: may you throw right now (your turn, in a game)? */
  private myTurn = false;
  /** Live: the last dart number we've caught up to (null: nothing yet — the first board snaps). */
  private liveSeq: number | null = null;
  /** Live: this visit's darts on the server's board (the winning dart comes without them). */
  private liveVisit: DartHit[] = [];
  /** Live: the leg on the server's board, if one's on. */
  private liveGame: DartsBoardView['game'] = null;
  /** Live: our throw, not yet confirmed. While it's set there's no throwing another. */
  private pending: Pending | null = null;
  private confirmTimer: ReturnType<typeof setTimeout> | null = null;
  /** Live: what the dart in the air (or the one we're waiting on) turns out to do. */
  private outcome: 'bust' | 'win' | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private onView: (view: DartsView) => void,
    private practice: DartsPractice = 501,
    /** Playing at the live board (null: practice, on your own). */
    private live: DartsLive | null = null,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('darts: no 2d canvas');
    this.ctx = ctx;
    canvas.width = DARTS_CANVAS_W;
    canvas.height = DARTS_CANVAS_H;
    ctx.imageSmoothingEnabled = false;
    this.board = renderBoard();
    this.newSway();
    if (!live && practice !== 'free') this.game = newDartsGame(1, practice);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('keydown', this.onKey);
    this.raf = requestAnimationFrame(this.loop);
    this.emit();
  }

  /** A dart's in the air, or ours is waiting for the server's word. */
  get flying(): boolean {
    return this.flight !== null || this.pending !== null;
  }

  /** Practice: choose what to practise, and start it. */
  setPractice(practice: DartsPractice): void {
    this.practice = practice;
    this.restart();
  }

  /** Practice: start again. */
  restart(): void {
    if (this.live) return;
    this.game = this.practice === 'free' ? null : newDartsGame(1, this.practice);
    this.thrown = 0;
    this.standing = [];
    this.overSince = null;
    this.flight = null;
    this.chargeStart = null;
    this.emit();
  }

  /**
   * Live: the board as the server has it. A dart that follows the one we
   * last saw is played out on screen (our own already has been); anything
   * further behind snaps straight there.
   */
  applyLive(board: DartsBoardView, myTurn: boolean): void {
    if (!this.live) return;
    this.myTurn = myTurn;
    if (!myTurn) this.chargeStart = null;
    const step = dartsStep(
      { seq: this.liveSeq, pending: this.pending?.throw ?? null },
      board,
      myTurn,
    );
    const last = board.lastThrow;
    const visit = this.liveVisit;
    this.liveSeq = board.seq;
    this.liveVisit = board.game?.visit ?? [];
    this.liveGame = board.game;
    if (step === 'match' || step === 'wait') {
      this.standing = dartsStanding(board.game, this.standing);
    } else if (step === 'snap' || step === 'refused') {
      this.clearPending();
      this.flight = null;
      this.overSince = null;
      this.outcome = null;
      const otherwise = step === 'refused' ? this.standing : last ? [last.hit] : [];
      this.standing = dartsStanding(board.game, otherwise);
    } else if (last) {
      this.standing = dartsStanding(board.game, [...visit, last.hit]);
      this.outcome = dartsOutcome(board);
      this.clearPending();
      if (step === 'play') {
        // Someone else's dart (or ours, from another tab).
        this.launch(last.hit, board.game ? this.standing.slice(0, -1) : visit);
      } else if (!this.flight) {
        // Ours, confirmed after it had already landed here.
        this.playOutcome();
      }
    }
    this.emit();
  }

  /** Space: start the gauge, or throw at the power it's showing. */
  charge(): void {
    if (!this.canThrow()) return;
    this.wakeAudio();
    if (this.chargeStart === null) {
      this.chargeStart = performance.now();
      // Stepping up to throw: the last visit's darts come out now, if they haven't.
      if (this.visitOver()) this.overSince = -Infinity;
    } else {
      this.throwNow(dartsGaugePower(performance.now() - this.chargeStart));
    }
    this.emit();
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('keydown', this.onKey);
    this.clearPending();
    void this.audio?.close();
    this.audio = null;
  }

  private canThrow(): boolean {
    if (this.flying) return false;
    if (this.live) return this.myTurn && this.liveSeq !== null;
    return !this.game || this.game.winner === null;
  }

  /** The darts in the board are a finished visit's (the winning ones stay up). */
  private visitOver(): boolean {
    if (this.flying || this.standing.length === 0) return false;
    if (this.live) return this.liveGame !== null && this.liveVisit.length === 0;
    if (this.game) return this.game.winner === null && this.game.visit.length === 0;
    return this.standing.length >= DARTS_PER_VISIT;
  }

  /** The finished visit's darts have had their time in the board. */
  private get pulled(): boolean {
    return (
      this.overSince !== null &&
      this.visitOver() &&
      performance.now() - this.overSince >= DARTS_PULL_MS
    );
  }

  private clearPending(): void {
    if (this.confirmTimer) clearTimeout(this.confirmTimer);
    this.confirmTimer = null;
    this.pending = null;
  }

  // ── Input ─────────────────────────────────────────────────────────────

  /**
   * Pointer position in canvas px. The canvas is drawn letterboxed in its box
   * (object-fit: contain) so the board stays round however the window is
   * sized: map into the drawn area, not the whole box.
   */
  private point(e: PointerEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const scale = Math.min(rect.width / DARTS_CANVAS_W, rect.height / DARTS_CANVAS_H);
    const left = rect.left + (rect.width - DARTS_CANVAS_W * scale) / 2;
    const top = rect.top + (rect.height - DARTS_CANVAS_H * scale) / 2;
    return { x: (e.clientX - left) / scale, y: (e.clientY - top) / scale };
  }

  private setTarget(x: number, y: number): void {
    const c = (v: number, max: number) => Math.max(-max, Math.min(max, Math.round(v)));
    this.target = { x: c(x, DARTS_AIM_MAX), y: c(y, DARTS_TARGET_MAX_Y) };
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.wakeAudio();
    // A click sets the target down there, or takes hold of it again (like
    // pool's cue). A finger has no need: it only points while it's pressed.
    this.held = e.pointerType !== 'touch' && !this.held;
    this.aimAt(e);
  };

  /** A mouse points just by moving, until a click sets the target down. */
  private onPointerMove = (e: PointerEvent): void => {
    if (!this.held) this.aimAt(e);
  };

  private aimAt(e: PointerEvent): void {
    const p = this.point(e);
    this.setTarget((p.x - CX) / SCALE, (p.y - CY) / SCALE);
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
    const step = e.shiftKey ? NUDGE_BIG : NUDGE;
    const { x, y } = this.target;
    if (e.key === 'ArrowLeft') this.setTarget(x - step, y);
    else if (e.key === 'ArrowRight') this.setTarget(x + step, y);
    else if (e.key === 'ArrowUp') this.setTarget(x, y - step);
    else if (e.key === 'ArrowDown') this.setTarget(x, y + step);
    else {
      if ((e.key === 'r' || e.key === 'R') && !e.repeat) this.restart();
      return;
    }
    e.preventDefault();
  };

  /** A new throw's sway starts somewhere else, so it can't be learnt by heart. */
  private newSway(): void {
    this.swayFrom = performance.now() - Math.random() * SWAY_SPREAD_MS;
  }

  private crosshair(): { x: number; y: number } {
    return dartsCrosshair(this.target, dartsSway(performance.now() - this.swayFrom));
  }

  private throwNow(power: number): void {
    this.chargeStart = null;
    const aim = this.crosshair();
    const t: DartThrow = { aimX: aim.x, aimY: aim.y, power };
    const hit = throwDart(t);
    if (this.live) {
      if (this.liveSeq === null) return;
      // Tell the server, and throw it here at once: the sim is the same on
      // both sides, so what you see is what it'll say happened.
      const under = this.liveVisit;
      this.pending = { throw: t, hit, under };
      this.outcome = null;
      this.confirmTimer = setTimeout(() => {
        // No word: it was turned away (or lost). Back to the server's board.
        this.clearPending();
        this.flight = null;
        this.emit();
      }, CONFIRM_WAIT_MS);
      this.launch(hit, under);
      this.live.onThrow(t, this.liveSeq);
    } else {
      const under = this.game
        ? this.game.visit
        : this.standing.length >= DARTS_PER_VISIT
          ? []
          : this.standing;
      this.thrown++;
      this.launch(hit, under);
    }
  }

  private launch(hit: DartHit, under: DartHit[]): void {
    this.flight = { hit, under, start: performance.now() };
    this.overSince = null;
    this.newSway();
    this.sound('throw');
  }

  // ── Loop ──────────────────────────────────────────────────────────────

  private loop = (): void => {
    if (this.destroyed) return;
    if (this.flight && performance.now() - this.flight.start >= DARTS_FLIGHT_MS) {
      this.landed(this.flight);
    }
    if (!this.visitOver()) this.overSince = null;
    else this.overSince ??= performance.now();
    this.draw();
    this.emit();
    this.raf = requestAnimationFrame(this.loop);
  };

  private landed({ hit, under }: Flight): void {
    this.flight = null;
    this.sound(dartSticks(hit) ? 'thud' : 'wall');
    if (!this.live) {
      if (this.game) {
        this.game = dartsAfterThrow(this.game, hit);
        this.standing = dartsStanding(this.game, []);
        if (this.game.winner !== null) this.outcome = 'win';
        else if (this.game.visit.length === 0 && this.game.lastVisit?.bust) this.outcome = 'bust';
      } else {
        this.standing = [...under, hit];
      }
    }
    this.playOutcome();
  }

  private playOutcome(): void {
    if (this.outcome) this.sound(this.outcome);
    this.outcome = null;
  }

  private emit(): void {
    const view: DartsView = {
      charging: this.chargeStart !== null,
      flying: this.flying,
      game: this.game,
      standing: this.live ? [] : this.standing,
      thrown: this.thrown,
      pulled: this.pulled,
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

  /** Little blips like the pool table's; a win is four of them, going up. */
  private sound(kind: 'throw' | 'thud' | 'wall' | 'bust' | 'win'): void {
    if (kind === 'win') {
      [523, 659, 784, 1047].forEach((f, i) => {
        this.blip('square', f, f, 0.14, 0.06, i * 0.11);
      });
    } else if (kind === 'bust') {
      this.blip('square', 330, 82, 0.4, 0.07, 0.08);
    } else if (kind === 'throw') {
      this.blip('triangle', 500, 1100, 0.09, 0.05);
    } else if (kind === 'thud') {
      this.blip('triangle', 190, 70, 0.09, 0.25);
    } else {
      this.blip('square', 900, 500, 0.04, 0.04);
    }
  }

  private blip(
    type: OscillatorType,
    f0: number,
    f1: number,
    dur: number,
    vol: number,
    after = 0,
  ): void {
    const ac = this.audio;
    if (!ac) return;
    const t = ac.currentTime + after;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.start(t);
    osc.stop(t + dur + 0.01);
  }

  // ── Drawing ───────────────────────────────────────────────────────────

  private draw(): void {
    const ctx = this.ctx;
    ctx.fillStyle = INK.wall;
    ctx.fillRect(0, 0, DARTS_CANVAS_W, DARTS_CANVAS_H);
    if (this.board) ctx.drawImage(this.board, 0, 0);
    const darts = this.flight
      ? this.flight.under
      : this.pending
        ? [...this.pending.under, this.pending.hit]
        : this.standing;
    // A dart that missed the board altogether has dropped to the floor.
    for (const d of this.pulled ? [] : darts) {
      if (!dartSticks(d)) continue;
      const p = toPx(d.x, d.y);
      this.drawDart(ctx, p.x, p.y, 1);
    }
    if (this.flight) this.drawFlight(ctx, this.flight);
    else if (this.canThrow()) this.drawCrosshair(ctx);
    this.drawPower(ctx);
    this.drawTotal(ctx, darts);
  }

  /** What the visit's come to so far; it stays after the darts are out, until the next one lands. */
  private drawTotal(ctx: CanvasRenderingContext2D, darts: DartHit[]): void {
    if (darts.length === 0) return;
    const leg = this.live ? this.liveGame : this.game;
    const bust = this.visitOver() && leg?.lastVisit?.bust === true;
    ctx.fillStyle = bust ? INK.totalBust : INK.total;
    drawDigits(ctx, dartsTotal(darts), TOTAL_X, TOTAL_Y, TOTAL_PX);
  }

  /** In the air: from your hand, below the board, shrinking away in a low arc. */
  private drawFlight(ctx: CanvasRenderingContext2D, flight: Flight): void {
    const t = Math.min(1, (performance.now() - flight.start) / DARTS_FLIGHT_MS);
    const to = toPx(flight.hit.x, flight.hit.y);
    const fromX = CX + (to.x - CX) * 0.4 + 30;
    const fromY = DARTS_CANVAS_H + 30;
    const x = Math.round(fromX + (to.x - fromX) * t);
    const y = Math.round(fromY + (to.y - fromY) * t - Math.sin(t * Math.PI) * 28);
    this.drawDart(ctx, x, y, 3 - 2 * t);
  }

  /** A dart, its tip exactly on (x, y), the rest of it leaning down and away. */
  private drawDart(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): void {
    // Along the dart from the tip: how far, how wide, what colour.
    const w = Math.max(1, Math.round(size));
    const part = (from: number, to: number, wide: number, ink: string) => {
      ctx.fillStyle = ink;
      for (let i = Math.round(from * size); i < Math.round(to * size); i++) {
        ctx.fillRect(x + Math.round(i * 0.4) - Math.floor((wide * w) / 2), y + i, wide * w, 1);
      }
    };
    part(1, 19, 3, INK.outline);
    part(12, 21, 7, INK.outline);
    part(0, 5, 1, INK.steel);
    part(5, 11, 2, INK.barrel);
    part(11, 13, 1, INK.steel);
    part(13, 20, 5, INK.flight);
    part(13, 20, 1, INK.flightDark);
  }

  /** The crosshair, white on a black edge so it shows on every bed. */
  private drawCrosshair(ctx: CanvasRenderingContext2D): void {
    const aim = this.crosshair();
    const { x, y } = toPx(aim.x, aim.y);
    const arms = (grow: number) => {
      const g = grow * 2;
      for (const s of [-13, 5]) {
        ctx.fillRect(x + s - grow, y - grow, 9 + g, 1 + g);
        ctx.fillRect(x - grow, y + s - grow, 1 + g, 9 + g);
      }
    };
    ctx.fillStyle = INK.outline;
    arms(1);
    ctx.fillRect(x - 1, y - 1, 3, 3);
    ctx.fillStyle = INK.aim;
    arms(0);
    ctx.fillStyle = INK.aimDot;
    ctx.fillRect(x, y, 1, 1);
  }

  /** The power bar, with the part that flies true in green between two white marks. */
  private drawPower(ctx: CanvasRenderingContext2D): void {
    const px = BAR_H / DARTS_MAX_POWER;
    const at = (power: number) => Math.round(BAR_Y + BAR_H - power * px);
    // Half a point either side: the gauge reads in whole ones.
    const top = at(DARTS_SWEET_POWER + DARTS_SWEET_WINDOW + 0.5);
    const bottom = at(DARTS_SWEET_POWER - DARTS_SWEET_WINDOW - 0.5);
    ctx.fillStyle = INK.frame;
    ctx.fillRect(BAR_X - 2, BAR_Y - 2, BAR_W + 4, BAR_H + 4);
    ctx.fillStyle = INK.barEmpty;
    ctx.fillRect(BAR_X, BAR_Y, BAR_W, BAR_H);
    ctx.fillStyle = INK.sweet;
    ctx.fillRect(BAR_X, top, BAR_W, bottom - top);
    if (this.chargeStart !== null) {
      const level = at(dartsGaugePower(performance.now() - this.chargeStart));
      ctx.fillStyle = INK.barFill;
      ctx.fillRect(BAR_X, level, BAR_W, BAR_Y + BAR_H - level);
      if (level < bottom) {
        ctx.fillStyle = INK.sweetFill;
        const from = Math.max(level, top);
        ctx.fillRect(BAR_X, from, BAR_W, bottom - from);
      }
      ctx.fillStyle = INK.aim;
      ctx.fillRect(BAR_X - 2, level - 1, BAR_W + 4, 2);
    }
    ctx.fillStyle = INK.aim;
    ctx.fillRect(BAR_X - 8, top - 1, BAR_W + 16, 1);
    ctx.fillRect(BAR_X - 8, bottom, BAR_W + 16, 1);
  }
}

/** The board, drawn once: a pixel at a time, each asking the sim what it scores. */
function renderBoard(): HTMLCanvasElement | null {
  const c = document.createElement('canvas');
  c.width = DARTS_CANVAS_W;
  c.height = DARTS_CANVAS_H;
  const g = c.getContext('2d');
  if (!g) return null;
  const img = g.createImageData(DARTS_CANVAS_W, DARTS_CANVAS_H);
  for (let py = 0; py < DARTS_CANVAS_H; py++) {
    for (let px = 0; px < DARTS_CANVAS_W; px++) {
      const x = Math.round((px + 0.5 - CX) / SCALE);
      const y = Math.round((py + 0.5 - CY) / SCALE);
      const paint = dartboardPaint(x, y, 1 / SCALE);
      if (!paint) continue;
      img.data.set([...PAINT[paint], 255], (py * DARTS_CANVAS_W + px) * 4);
    }
  }
  g.putImageData(img, 0, 0);
  g.fillStyle = INK.number;
  DARTS_NUMBERS.forEach((n, i) => {
    const angle = (i * Math.PI) / 10;
    drawNumber(
      g,
      n,
      CX + Math.sin(angle) * NUMBER_R * SCALE,
      CY - Math.cos(angle) * NUMBER_R * SCALE,
    );
  });
  return c;
}

const glyphsOf = (n: number) => Array.from(String(n), (d) => DIGITS[d] ?? []);

/** A number in pixels, centred on a spot. */
function drawNumber(g: CanvasRenderingContext2D, n: number, cx: number, cy: number): void {
  const width = glyphsOf(n).reduce((w, rows) => w + (rows[0]?.length ?? 0) + 1, -1);
  const x = Math.round(cx - (width * DIGIT_PX) / 2);
  drawDigits(g, n, x, Math.round(cy - (5 * DIGIT_PX) / 2), DIGIT_PX);
}

/** A number in pixels from its top left, each pixel `size` across. */
function drawDigits(
  g: CanvasRenderingContext2D,
  n: number,
  left: number,
  top: number,
  size: number,
): void {
  let x = left;
  for (const rows of glyphsOf(n)) {
    rows.forEach((row, ry) => {
      for (let rx = 0; rx < row.length; rx++) {
        if (row[rx] === '#') g.fillRect(x + rx * size, top + ry * size, size, size);
      }
    });
    x += ((rows[0]?.length ?? 0) + 1) * size;
  }
}
