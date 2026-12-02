import { ARCADE_RACE_LANES, type ArcadeLaneWire, type ArcadeRaceView } from '@protoimsg/shared';
import { isTextEntry, spaceBelongsToFocus } from '../../lib/key-focus';

// What the arcade's race machines (skee-ball, basketball) share on screen:
// three lanes side by side on a small canvas that CSS scales up with crisp
// pixels, every throw at the machine replayed from the sim as it arrives
// (the same deterministic sim the server scored it with), and the controls
// for your own lane: aim, and a power gauge that swings empty → full → empty.
// All scoring is the server's; this only draws it and turns input into throws.
//
// Controls (at your lane, in a round):
//   - arrow keys aim (Shift for a bigger step); Space starts the gauge,
//     Space again throws at that power
//   - or with a mouse / finger: move over your lane to aim, press and hold
//     to swing the gauge, let go to throw

export const RACE_CANVAS_W = 256;
export const RACE_CANVAS_H = 192;
/** Each lane's column on the canvas. */
export const RACE_LANE_W = 80;
export const RACE_LANE_GAP = 4;
export const RACE_LANE_TOP = 12;

const FRAME_MS = 1000 / 60;
const MAX_FRAME_GAP_MS = 250;
/** The gauge sweeps empty → full → empty in this long. */
const GAUGE_PERIOD_MS = 1600;
/** A "+50" over a lane lasts this many frames after the ball lands. */
const POP_FRAMES = 50;

/** The left edge of a lane's column. */
export function laneX(lane: number): number {
  return RACE_LANE_GAP + lane * (RACE_LANE_W + RACE_LANE_GAP);
}

/** A throw in the air (or on the lane) on screen: its path from the sim, and how far along it is. */
export interface RaceFlight<P> {
  seq: number;
  points: number;
  path: P[];
  frame: number;
}

export interface RaceEngineView {
  /** The power gauge is swinging. */
  charging: boolean;
  /** Your aim, in the machine's own units. */
  aim: number;
}

export interface RaceEngineHooks<I> {
  /** Throw (it's your lane, in round `round`). */
  onThrow: (input: I, round: number) => void;
  /** A throw has landed on screen: `mine` if it was your lane's. */
  onLanded?: (lane: number, points: number, mine: boolean) => void;
  onView: (view: RaceEngineView) => void;
}

export abstract class RaceEngine<I, P> {
  protected ctx: CanvasRenderingContext2D;
  protected lanes: (ArcadeLaneWire<I> | null)[] = Array.from(
    { length: ARCADE_RACE_LANES },
    () => null,
  );
  protected flights: RaceFlight<P>[][] = Array.from({ length: ARCADE_RACE_LANES }, () => []);
  /** Landed throws' points, popping up over their lane for a moment. */
  protected pops: { lane: number; points: number; frame: number }[] = [];
  protected myLane: number | null = null;
  protected canThrow = false;
  protected aim: number;
  protected chargeStart: number | null = null;
  protected now = 0;
  private round = 0;
  /** The newest throw seen on each lane (-1: nothing yet — the first view snaps, it doesn't replay). */
  private seen: number[] = Array.from({ length: ARCADE_RACE_LANES }, () => -1);
  private primed = false;
  private raf = 0;
  private last = 0;
  private acc = 0;
  private destroyed = false;
  private audio: AudioContext | null = null;
  private lastView = '';
  /** The pointer is down: the gauge swings until it's let go. */
  private holding = false;

  /** The aim's range and its arrow-key steps. */
  protected abstract readonly aimMin: number;
  protected abstract readonly aimMax: number;
  protected abstract readonly aimStep: number;
  protected abstract readonly aimStepBig: number;
  /** Arrow keys that aim "up" the range (the rest aim down). */
  protected abstract readonly aimUpKeys: readonly string[];
  protected abstract readonly aimDownKeys: readonly string[];

  /** A throw from your aim and the gauge's power (1–100). */
  protected abstract makeInput(aim: number, power: number): I;
  /** A throw's path, replayed on the sim from what was thrown and the server's seed. */
  protected abstract flightPath(input: I, seed: number): P[];
  /** The aim a pointer over your lane at canvas point (x, y) means, or null to leave it. */
  protected abstract aimFromPoint(lane: number, x: number, y: number): number | null;
  /** Draw everything: the machine, its throws, and your controls. */
  protected abstract draw(): void;

  constructor(
    protected canvas: HTMLCanvasElement,
    protected hooks: RaceEngineHooks<I>,
    aim: number,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('arcade: no 2d canvas');
    this.ctx = ctx;
    this.aim = aim;
    canvas.width = RACE_CANVAS_W;
    canvas.height = RACE_CANVAS_H;
    ctx.imageSmoothingEnabled = false;
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerCancel);
    window.addEventListener('keydown', this.onKey);
    this.raf = requestAnimationFrame(this.loop);
  }

  /**
   * The machine as the server has it. A lane's throw newer than the last one
   * we saw flies on screen; the very first view just shows the lanes as they are.
   */
  apply(view: ArcadeRaceView<I>, canThrow: boolean): void {
    this.myLane = view.you.lane;
    // Fewer rounds than before: the server started over, and so do its throw numbers.
    if (view.round < this.round) this.seen = this.seen.map(() => -1);
    this.round = view.round;
    this.canThrow = canThrow;
    if (!canThrow) this.stopCharging();
    view.lanes.forEach((lane, i) => {
      const last = lane?.last ?? null;
      const seen = this.seen[i] ?? -1;
      if (last && last.seq > seen && this.primed) {
        this.flights[i]?.push({
          seq: last.seq,
          points: last.points,
          path: this.flightPath(last.input, last.seed),
          frame: 0,
        });
        this.sound('throw');
      }
      if (last) this.seen[i] = Math.max(seen, last.seq);
      // A new round (or a lane changing hands) clears what's still flying there.
      if (!lane || (lane.thrown === 0 && !last)) this.flights[i] = [];
    });
    this.lanes = view.lanes;
    this.primed = true;
  }

  /** Space, or the power button: start the gauge, or throw at its power. */
  charge(): void {
    if (!this.canThrow) return;
    this.wakeAudio();
    if (this.chargeStart === null) {
      this.chargeStart = performance.now();
      this.emit();
      return;
    }
    this.release();
  }

  /** Nudge the aim one step (Shift: a big one); `dir` 1 is up the range. */
  nudge(dir: 1 | -1, big = false): void {
    const step = big ? this.aimStepBig : this.aimStep;
    this.aim = Math.min(this.aimMax, Math.max(this.aimMin, this.aim + dir * step));
    this.emit();
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    window.removeEventListener('keydown', this.onKey);
    void this.audio?.close();
    this.audio = null;
  }

  /** The gauge's power right now (1–100), or null when it isn't swinging. */
  protected power(): number | null {
    if (this.chargeStart === null) return null;
    const phase = ((this.now - this.chargeStart) % GAUGE_PERIOD_MS) / GAUGE_PERIOD_MS;
    const up = phase < 0.5 ? phase * 2 : 2 - phase * 2;
    return 1 + Math.round(up * 99);
  }

  /** What a lane's score reads on screen: not counting throws still in the air. */
  protected shownScore(lane: number): number {
    const l = this.lanes[lane];
    if (!l) return 0;
    const flying = (this.flights[lane] ?? []).reduce((sum, f) => sum + f.points, 0);
    return Math.max(0, l.score - flying);
  }

  private release(): void {
    const power = this.power();
    this.stopCharging();
    if (power === null || !this.canThrow) return;
    this.hooks.onThrow(this.makeInput(this.aim, power), this.round);
  }

  private stopCharging(): void {
    this.chargeStart = null;
    this.holding = false;
    this.emit();
  }

  // ── Input ─────────────────────────────────────────────────────────────

  /** Pointer position in canvas px (the canvas is letterboxed: object-fit: contain). */
  private point(e: PointerEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const scale = Math.min(rect.width / RACE_CANVAS_W, rect.height / RACE_CANVAS_H);
    const left = rect.left + (rect.width - RACE_CANVAS_W * scale) / 2;
    const top = rect.top + (rect.height - RACE_CANVAS_H * scale) / 2;
    return { x: (e.clientX - left) / scale, y: (e.clientY - top) / scale };
  }

  private aimAt(e: PointerEvent): void {
    if (this.myLane === null) return;
    const p = this.point(e);
    const aim = this.aimFromPoint(this.myLane, p.x, p.y);
    if (aim === null) return;
    this.aim = Math.min(this.aimMax, Math.max(this.aimMin, Math.round(aim)));
    this.emit();
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.canThrow) return;
    this.wakeAudio();
    this.aimAt(e);
    if (this.chargeStart !== null) return;
    this.holding = true;
    this.chargeStart = performance.now();
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Not every pointer can be captured; letting go over the canvas still throws.
    }
    this.emit();
  };

  private onPointerMove = (e: PointerEvent): void => {
    // Aim follows the pointer until the gauge is swinging (then it's locked in).
    if (this.canThrow && this.chargeStart === null) this.aimAt(e);
  };

  private onPointerUp = (): void => {
    if (this.holding) this.release();
  };

  private onPointerCancel = (): void => {
    if (this.holding) this.stopCharging();
  };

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
    const up = this.aimUpKeys.includes(e.key);
    if (!up && !this.aimDownKeys.includes(e.key)) return;
    e.preventDefault();
    if (this.chargeStart !== null) return;
    this.nudge(up ? 1 : -1, e.shiftKey);
  };

  // ── The loop ──────────────────────────────────────────────────────────

  private loop = (now: number): void => {
    if (this.destroyed) return;
    this.now = now;
    if (this.last === 0) this.last = now;
    this.acc += Math.min(now - this.last, MAX_FRAME_GAP_MS);
    this.last = now;
    while (this.acc >= FRAME_MS) {
      this.acc -= FRAME_MS;
      this.tick();
    }
    this.draw();
    this.emit();
    this.raf = requestAnimationFrame(this.loop);
  };

  /** One frame: every throw moves one tick along its path. */
  private tick(): void {
    this.flights.forEach((list, lane) => {
      for (const f of list) {
        f.frame++;
        if (f.frame === f.path.length - 1) {
          this.pops.push({ lane, points: f.points, frame: 0 });
          this.sound(f.points > 0 ? 'score' : 'miss');
          this.hooks.onLanded?.(lane, f.points, lane === this.myLane);
        }
      }
      this.flights[lane] = list.filter((f) => f.frame < f.path.length - 1);
    });
    for (const p of this.pops) p.frame++;
    this.pops = this.pops.filter((p) => p.frame < POP_FRAMES);
  }

  private emit(): void {
    const view: RaceEngineView = { charging: this.chargeStart !== null, aim: this.aim };
    const key = `${String(view.charging)}|${String(view.aim)}`;
    if (key === this.lastView) return;
    this.lastView = key;
    this.hooks.onView(view);
  }

  // ── Drawing helpers ───────────────────────────────────────────────────

  /** Small text, every pixel on or off (the canvas is scaled up, crisp). */
  protected text(s: string, x: number, y: number, color: string, align: CanvasTextAlign): void {
    const ctx = this.ctx;
    ctx.font = 'bold 8px monospace';
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#000000';
    ctx.fillText(s, x + 1, y + 1);
    ctx.fillStyle = color;
    ctx.fillText(s, x, y);
  }

  /** The power gauge beside your lane: a bar filling bottom to top. */
  protected drawGauge(lane: number, color: string): void {
    const power = this.power();
    if (power === null) return;
    const ctx = this.ctx;
    const x = laneX(lane) + RACE_LANE_W - 7;
    const top = 60;
    const h = 100;
    ctx.fillStyle = '#000000';
    ctx.fillRect(x, top, 6, h);
    const fill = Math.round((h - 2) * (power / 100));
    ctx.fillStyle = power > 80 ? '#ff4040' : color;
    ctx.fillRect(x + 1, top + h - 1 - fill, 4, fill);
  }

  /** Nobody at this lane: it's drawn dimmed, waiting for someone. */
  protected dimIfFree(lane: number): void {
    if (this.lanes[lane]) return;
    this.ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    this.ctx.fillRect(laneX(lane), RACE_LANE_TOP - 2, RACE_LANE_W, RACE_CANVAS_H - RACE_LANE_TOP);
  }

  /** The points a landed throw scored, floating up over its lane. */
  protected drawPops(yFor: (lane: number) => number): void {
    for (const p of this.pops) {
      const label = p.points > 0 ? `+${String(p.points)}` : '0';
      const x = laneX(p.lane) + RACE_LANE_W / 2;
      this.text(
        label,
        x,
        yFor(p.lane) - p.frame / 3,
        p.points > 0 ? '#ffe066' : '#bbbbbb',
        'center',
      );
    }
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

  /** Little square-wave blips, like the pool table's. */
  private sound(kind: 'throw' | 'score' | 'miss'): void {
    const ac = this.audio;
    if (!ac) return;
    const t = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.connect(gain);
    gain.connect(ac.destination);
    const spec = {
      throw: { type: 'triangle', f0: 180, f1: 120, dur: 0.12, vol: 0.08 },
      score: { type: 'square', f0: 660, f1: 1320, dur: 0.15, vol: 0.05 },
      miss: { type: 'square', f0: 220, f1: 110, dur: 0.15, vol: 0.05 },
    }[kind];
    osc.type = spec.type as OscillatorType;
    osc.frequency.setValueAtTime(spec.f0, t);
    osc.frequency.exponentialRampToValueAtTime(spec.f1, t + spec.dur);
    gain.gain.setValueAtTime(spec.vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + spec.dur);
    osc.start(t);
    osc.stop(t + spec.dur + 0.01);
  }
}
