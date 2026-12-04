import i18n from 'i18next';
import type { HopperInput, HopperState, HurdlesState } from '@protoimsg/game-sim';
import type { ArcadeCabinetId, ArcadeCabinetView } from '@protoimsg/shared';
import { API_URL } from '../../lib/config';
import { fetchProfiles } from '../../lib/profiles';
import { NORMALIZED_SPRITE, currentSpriteUrl } from '../../lib/actor-sprite';
import { HopperEngine } from './HopperEngine';
import { HurdlesEngine, HURDLES_CANVAS_H, HURDLES_CANVAS_W } from './HurdlesEngine';

const FRAME_MS = 1000 / 60;
/** The screen runs this far behind the live run (ticks): room for the next batch to arrive. */
const DELAY_TICKS = 30;
/** Further behind than this (a late arrival, a stall): fast-forward to the live run. */
const CATCHUP_TICKS = 120;
/** A little behind the live run: this much faster than real time until caught up. */
const CATCHUP_RATE = 0.25;
/** The most sim steps in one frame, so fast-forwarding a long run takes a few frames, not one long one. */
const MAX_STEPS_PER_FRAME = 3000;
/** A frame gap longer than this (a hidden tab) counts as this. */
const MAX_FRAME_GAP_MS = 250;
/** The attract screen's high scores are fetched again this often. */
const BOARD_REFRESH_MS = 60_000;
/** The attract screen's demo run (no one's: a fixed seed, nobody pressing anything). */
const DEMO_SEED = 7;

const SIZE: Record<ArcadeCabinetId, { w: number; h: number }> = {
  hopper: { w: 352, h: 520 },
  hurdles: { w: HURDLES_CANVAS_W, h: HURDLES_CANVAS_H },
};

/** The game, with the same face for both: stepped and drawn by the screen. */
interface Watched {
  reset(seed: number, difficulty: 'fast' | 'faster'): void;
  /** Who's playing, as their rpg.actor sprite (null: the game's own little runner). */
  wear(img: HTMLImageElement | null): void;
  /** Step to the next tick with the inputs logged so far. */
  step(): void;
  /** The inputs the run has (the whole log so far). */
  setInputs(view: ArcadeCabinetView): void;
  ticks(): number;
  /** The sim's whole state, read-only. */
  state(): Readonly<HopperState> | Readonly<HurdlesState>;
  score(): number;
  dead(): boolean;
  draw(): void;
  destroy(): void;
}

function watchHopper(canvas: HTMLCanvasElement): Watched {
  const engine = new HopperEngine(canvas, {
    difficulty: 'fast',
    seed: DEMO_SEED,
    watch: true,
  });
  let log: { t: number; l: boolean; r: boolean }[] = [];
  let next = 0;
  const held: HopperInput = { left: false, right: false };
  return {
    reset: (seed, difficulty) => {
      engine.watchReset(seed, difficulty);
      log = [];
      next = 0;
      held.left = false;
      held.right = false;
    },
    // As the server's replay (`simulate`): every change logged at or before this tick, the last one wins.
    step: () => {
      const t = engine.ticks;
      for (let ev = log[next]; ev && ev.t <= t; ev = log[++next]) {
        held.left = ev.l;
        held.right = ev.r;
      }
      engine.watchStep(held);
    },
    setInputs: (view) => {
      if (view.station === 'hopper') log = view.inputs;
    },
    wear: (img) => {
      engine.updateActor(img ? NORMALIZED_SPRITE : null, img);
    },
    ticks: () => engine.ticks,
    state: () => engine.watchState,
    score: () => engine.watchState.score,
    dead: () => engine.watchState.dead,
    draw: () => {
      engine.watchDraw();
    },
    destroy: () => {
      engine.destroy();
    },
  };
}

function watchHurdles(canvas: HTMLCanvasElement): Watched {
  const engine = new HurdlesEngine(canvas, {
    difficulty: 'fast',
    seed: DEMO_SEED,
    watch: true,
  });
  let log: number[] = [];
  let next = 0;
  return {
    reset: (seed, difficulty) => {
      engine.watchReset(seed, difficulty);
      log = [];
      next = 0;
    },
    // As the server's replay (`simulateHurdles`): a jump logged at this tick.
    step: () => {
      const t = engine.ticks;
      let jump = false;
      for (let jt = log[next]; jt !== undefined && jt <= t; jt = log[++next]) {
        if (jt === t) jump = true;
      }
      engine.watchStep(jump);
    },
    setInputs: (view) => {
      if (view.station === 'hurdles') log = view.inputs;
    },
    wear: (img) => {
      engine.updateActor(img ? NORMALIZED_SPRITE : null, img);
    },
    ticks: () => engine.ticks,
    state: () => engine.watchState,
    score: () => engine.watchState.score,
    dead: () => engine.watchState.dead,
    draw: () => {
      engine.watchDraw();
    },
    destroy: () => {
      engine.destroy();
    },
  };
}

/** The run on the screen. */
interface Run {
  /** Which run (its seed and when it began). */
  key: string;
  /** Where the replay should be (ticks, fractional): it moves with the clock. */
  pos: number;
  /** Has `pos` been set from the clock yet. */
  synced: boolean;
  /** The player's name (as the viewer may see it), and whether it's still going. */
  name: string;
  playing: boolean;
  /** How far the player has got: the replay never steps past this. */
  through: number;
  /** The run's elapsed time (ms) as of `anchorAt` (local, performance.now()). */
  anchorElapsed: number;
  anchorAt: number;
}

/**
 * An arcade cabinet's wall screen. While someone plays Hopper or Hurdles at
 * the cabinet, it replays their run live from the server's state — the run's
 * seed and the player's inputs, through the game's own sim and drawn by the
 * game's own engine in watch mode — a little behind, never ahead of the
 * inputs that have arrived. Between runs, it's an attract screen: the game's
 * demo, its title, the last result and its high scores.
 *
 * Nothing here listens for keys, plays a sound or posts a score.
 */
export class CabinetWatch {
  private ctx: CanvasRenderingContext2D;
  private game: Watched;
  private w: number;
  private h: number;
  private run: Run | null = null;
  /** The attract screen's last result, already named. */
  private last: { name: string; score: number } | null = null;
  /** The last result we've heard of (undefined: not heard yet). */
  private lastSeen: string | null | undefined = undefined;
  private board: { name: string; score: number }[] = [];
  private boardTimer: ReturnType<typeof setInterval> | null = null;
  private boardFetch: AbortController | null = null;
  private boardSoon: ReturnType<typeof setTimeout> | null = null;
  private lastNow: number | null = null;
  /** The demo's running (true) or the watched run is (false). */
  private demo = true;
  /** The demo's part-ticks, carried from frame to frame. */
  private demoAcc = 0;
  /** Whose sprite the runner wears (or is about to: it's loading). */
  private wearing: string | null = null;
  private destroyed = false;

  constructor(
    canvas: HTMLCanvasElement,
    private station: ArcadeCabinetId,
  ) {
    const size = SIZE[station];
    this.w = size.w;
    this.h = size.h;
    canvas.width = size.w;
    canvas.height = size.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    this.ctx = ctx;
    this.game = station === 'hopper' ? watchHopper(canvas) : watchHurdles(canvas);
    this.game.reset(DEMO_SEED, 'fast');
    this.loadBoard();
    this.boardTimer = setInterval(() => {
      this.loadBoard();
    }, BOARD_REFRESH_MS);
  }

  /** The cabinet's latest state from the server (null: nothing known). */
  show(view: ArcadeCabinetView | null, nameOf: (did: string | null) => string): void {
    if (view && view.station !== this.station) return;
    // The last result, and the high scores again once a new one's in.
    const last = view?.last ?? null;
    this.last = last ? { name: nameOf(last.player), score: last.score } : null;
    const lastKey = last ? `${last.player ?? ''}|${last.score}` : null;
    if (this.lastSeen !== undefined && lastKey !== this.lastSeen) this.loadBoardSoon();
    this.lastSeen = lastKey;

    if (!view || view.seed === null || view.startedAt === null || view.difficulty === null) {
      this.endRun();
      return;
    }
    const key = `${view.seed}|${view.startedAt}`;
    if (this.run?.key !== key) {
      // A run that's already over by the time we hear of it isn't one to watch.
      if (!view.playing) {
        this.endRun();
        return;
      }
      this.game.reset(view.seed, view.difficulty);
      this.demo = false;
      this.run = {
        key,
        pos: 0,
        synced: false,
        name: '',
        playing: true,
        through: 0,
        anchorElapsed: 0,
        anchorAt: 0,
      };
    }
    const run = this.run;
    this.game.setInputs(view);
    run.name = nameOf(view.player);
    // Drawn as themselves; "someone" (you can't see them here) as the game's runner.
    this.dress(view.player);
    run.playing = view.playing;
    run.through = view.ticks;
    // Paced from the player's latest report (where they'd got to, and when we
    // heard), not the run's start: a hitch on their side mustn't leave the
    // screen running into the end of the inputs every frame after.
    run.anchorElapsed = view.ticks * FRAME_MS;
    run.anchorAt = performance.now();
  }

  /**
   * Step the replay and redraw; call each frame (`nowMs` from performance.now()
   * or requestAnimationFrame). True if the canvas changed.
   */
  tick(nowMs: number): boolean {
    if (this.destroyed) return false;
    const dt =
      this.lastNow === null ? 0 : Math.min(MAX_FRAME_GAP_MS, Math.max(0, nowMs - this.lastNow));
    this.lastNow = nowMs;
    const run = this.run;
    if (!run || this.demo) {
      this.stepDemo(dt);
      this.drawAttract();
      return true;
    }

    // Keep up with the live run, a little behind it (a finished one plays out to its end).
    run.pos += dt / FRAME_MS;
    if (run.playing) {
      const live = (run.anchorElapsed + nowMs - run.anchorAt) / FRAME_MS - DELAY_TICKS;
      const behind = live - run.pos;
      // Just tuned in, or well behind (a stall): straight to the live run.
      if (!run.synced || behind > CATCHUP_TICKS) run.pos = Math.max(0, live);
      // A little behind (the stream held us up): a quarter faster until caught up.
      else if (behind > 1) run.pos += Math.min(behind, (dt / FRAME_MS) * CATCHUP_RATE);
      if (run.pos > live) run.pos = live;
    }
    run.synced = true;
    // Never past the inputs that have arrived: if the stream lags, the screen holds.
    if (run.pos > run.through) run.pos = run.through;
    const target = Math.floor(run.pos);
    let steps = 0;
    while (this.game.ticks() < target && !this.game.dead() && steps < MAX_STEPS_PER_FRAME) {
      this.game.step();
      steps++;
    }
    if (steps === 0 && this.drawn === run.key) return false;
    this.drawn = run.key;
    this.game.draw();
    this.drawRunOverlay(run);
    return true;
  }

  /** The run being replayed, as its sim has it (null: the attract screen). */
  get replay(): Readonly<HopperState> | Readonly<HurdlesState> | null {
    return this.run && !this.demo ? this.game.state() : null;
  }

  destroy(): void {
    this.destroyed = true;
    if (this.boardTimer) clearInterval(this.boardTimer);
    this.boardTimer = null;
    if (this.boardSoon) clearTimeout(this.boardSoon);
    this.boardSoon = null;
    this.boardFetch?.abort();
    this.game.destroy();
  }

  // ── The run ───────────────────────────────────────────────────────────

  /** Which run the canvas last showed (nothing new to draw when it's unchanged). */
  private drawn: string | null = null;

  private endRun(): void {
    if (!this.run) return;
    this.run = null;
    this.drawn = null;
    this.demo = true;
    this.dress(null);
    this.game.reset(DEMO_SEED, 'fast');
  }

  /**
   * The runner wears `did`'s rpg.actor sprite, the same one the town draws
   * them with (until it loads, and without one, the game's own runner).
   */
  private dress(did: string | null): void {
    if (did === this.wearing) return;
    this.wearing = did;
    this.game.wear(null);
    this.drawn = null;
    if (!did || typeof Image === 'undefined') return;
    const img = new Image();
    img.onload = () => {
      if (this.destroyed || this.wearing !== did) return;
      this.game.wear(img);
      this.drawn = null;
    };
    currentSpriteUrl(did)
      .then((url) => {
        if (!this.destroyed && this.wearing === did) img.src = url;
      })
      // No sprite to be had: the game's own runner it is.
      .catch(() => {});
  }

  private drawRunOverlay(run: Run): void {
    const ctx = this.ctx;
    const over = this.game.dead();
    ctx.save();
    ctx.textBaseline = 'middle';
    // Who's playing, and the live score.
    ctx.fillStyle = 'rgba(6, 0, 15, 0.7)';
    ctx.fillRect(0, 0, this.w, 28);
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'left';
    if (!over) {
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(10, 10, 8, 8);
    }
    ctx.fillStyle = '#e2e8f0';
    const label = over ? run.name : `${i18n.t('town.arcade.watch.live')} · ${run.name}`;
    ctx.fillText(clip(ctx, label, this.w - 120), 24, 14);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#4ade80';
    ctx.fillText(String(this.game.score()), this.w - 10, 14);
    if (over) {
      ctx.fillStyle = 'rgba(6, 0, 15, 0.6)';
      ctx.fillRect(0, this.h / 2 - 34, this.w, 68);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f472b6';
      ctx.font = 'bold 20px monospace';
      ctx.fillText(i18n.t('town.arcade.watch.gameOver'), this.w / 2, this.h / 2 - 10);
      ctx.fillStyle = '#e2e8f0';
      ctx.font = 'bold 15px monospace';
      ctx.fillText(String(this.game.score()), this.w / 2, this.h / 2 + 16);
    }
    ctx.restore();
  }

  // ── Attract mode ──────────────────────────────────────────────────────

  /** The demo run plays on behind the attract screen (and starts over when it ends). */
  private stepDemo(dt: number): void {
    if (this.game.dead()) this.game.reset(DEMO_SEED, 'fast');
    // Whole ticks only, the rest carried over (a 144 Hz screen's frames are under one).
    this.demoAcc = Math.min(5, this.demoAcc + dt / FRAME_MS);
    const steps = Math.floor(this.demoAcc);
    this.demoAcc -= steps;
    for (let i = 0; i < steps && !this.game.dead(); i++) this.game.step();
  }

  private drawAttract(): void {
    const ctx = this.ctx;
    const { w, h } = this;
    this.game.draw();
    ctx.save();
    ctx.fillStyle = 'rgba(6, 0, 15, 0.72)';
    ctx.fillRect(0, 0, w, h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Hurdles' screen is wide and short: the title and the scores sit side by side.
    const wide = w > h;
    const titleX = wide ? w * 0.3 : w / 2;
    const titleY = wide ? h / 2 - 20 : h * 0.18;
    ctx.fillStyle = '#c084fc';
    ctx.font = 'bold 30px monospace';
    ctx.fillText(
      clip(ctx, i18n.t(`town.arcade.stations.${this.station}`).toLocaleUpperCase(), w * 0.5),
      titleX,
      titleY,
    );
    if (this.last) {
      ctx.font = 'bold 13px monospace';
      ctx.fillStyle = '#e2e8f0';
      const text = i18n.t('town.arcade.watch.last', {
        name: this.last.name,
        score: this.last.score,
      });
      ctx.fillText(clip(ctx, text, wide ? w * 0.5 : w - 24), titleX, titleY + 36);
    }

    const boardX = wide ? w * 0.72 : w / 2;
    let y = wide ? h / 2 - 62 : h * 0.42;
    ctx.font = 'bold 14px monospace';
    ctx.fillStyle = '#fbbf24';
    ctx.fillText(i18n.t('town.arcade.watch.top'), boardX, y);
    y += 30;
    ctx.font = '13px monospace';
    if (this.board.length === 0) {
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(i18n.t('town.arcade.watch.noScores'), boardX, y);
    }
    const colW = wide ? w * 0.4 : w - 48;
    for (const [i, e] of this.board.entries()) {
      ctx.fillStyle = i === 0 ? '#fbbf24' : '#e2e8f0';
      ctx.textAlign = 'left';
      ctx.fillText(clip(ctx, `${i + 1}. ${e.name}`, colW - 70), boardX - colW / 2, y);
      ctx.textAlign = 'right';
      ctx.fillText(String(e.score), boardX + colW / 2, y);
      y += 22;
    }
    ctx.restore();
  }

  /** A run just ended: the high scores again once its score has had time to land. */
  private loadBoardSoon(): void {
    if (this.boardSoon) clearTimeout(this.boardSoon);
    this.boardSoon = setTimeout(() => {
      this.boardSoon = null;
      this.loadBoard();
    }, 3000);
  }

  /** This game's high scores (its "fast" board), named from their public Bluesky profiles. */
  private loadBoard(): void {
    if (this.destroyed) return;
    this.boardFetch?.abort();
    const ac = new AbortController();
    this.boardFetch = ac;
    void (async () => {
      try {
        const res = await fetch(`${API_URL}/api/games/leaderboard/${this.station}_fast`, {
          signal: ac.signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as { entries?: { did: string; score: number }[] };
        const top = (data.entries ?? []).slice(0, 5);
        const names: Record<string, string> = {};
        if (top.length > 0) {
          // With our labelers' redactions, as everywhere else names are shown.
          const profiles = await fetchProfiles(top.map((e) => e.did)).catch(() => []);
          for (const p of profiles) names[p.did] = p.displayName?.trim() || p.handle;
        }
        if (ac.signal.aborted) return;
        this.board = top.map((e) => ({ name: names[e.did] ?? '…', score: e.score }));
      } catch {
        /* no board: the attract screen says so */
      }
    })();
  }
}

/** `text`, cut to fit `max` pixels wide (with an ellipsis). */
function clip(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s}…`;
}
