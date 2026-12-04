import {
  HopperSim,
  PLAYER_H,
  type HopperDifficulty,
  type HopperInput,
  type HopperInputEvent,
  type HopperInputLog,
  type HopperState,
  type Plat,
  type Alien,
  type BlackHole,
} from '@protoimsg/game-sim';
import type { Agent } from '@atproto/api';

export type { HopperDifficulty };

const CW = 352;
const CH = 520;
const PLAT_H = 10;
const BH_RADIUS = 20;
const BH_PULL_RADIUS = 100;
const JETPACK_DURATION = 210;

/** Cap on accumulated time after a long/backgrounded frame — avoids fast-forward. */
const MAX_FRAME_GAP_MS = 250;
/** Max sim steps run per rAF — bounds catch-up so a long frame can't spiral. */
const MAX_CATCHUP_STEPS = 5;

export interface SpriteRecord {
  frameWidth: number;
  frameHeight: number;
  columns: number;
  width: number;
  height: number;
  spriteSheet: { ref: { $link: string } };
}

export interface HopperDeathInfo {
  score: number;
  hi: number;
  rank: number | null;
  cause: 'fall' | 'alien' | 'blackhole';
  result: 'leaderboard' | 'best' | 'lose';
}

/** A finished run, handed to the host for persistence / server submission. */
export interface HopperRun {
  score: number;
  ticks: number;
  inputLog: HopperInputLog;
}

type Phase = 'start' | 'playing' | 'suck' | 'deadDelay' | 'dead';

interface HopperSfx {
  jetpack: HTMLAudioElement;
  alien: HTMLAudioElement;
  alienProximity: HTMLAudioElement;
  blackHole: HTMLAudioElement;
  lose: HTMLAudioElement;
  win: HTMLAudioElement;
  achievement: HTMLAudioElement;
  ambience: HTMLAudioElement;
  boing: HTMLAudioElement;
  land: HTMLAudioElement;
  enemyDeath: HTMLAudioElement;
  start: HTMLAudioElement;
}

/**
 * Renderer + audio + input layer wrapped around the deterministic HopperSim.
 *
 * All gameplay logic lives in HopperSim; this class only draws sim state,
 * plays sound, records the input log, and orchestrates the death animation.
 * The score is whatever the sim computed — never reported by this layer.
 */
export class HopperEngine {
  // Updated by the React wrapper between frames.
  agent: Agent | null = null;
  viewerDid: string | null = null;
  leaderboard: { did: string; score: number }[] = [];

  onDeath?: (info: HopperDeathInfo) => void;
  onScore?: (score: number, difficulty: HopperDifficulty) => void;
  /** Fired once per run when NOT in practice mode — host submits to server. */
  onSubmitRun?: (run: HopperRun) => void;
  /** Each change to the input log as it's recorded (a run can be watched live from these). */
  onInput?: (ev: HopperInputEvent) => void;
  onClose?: () => void;

  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private difficulty: HopperDifficulty;
  private practiceMode: boolean;
  private readonly watching: boolean;

  private sim: HopperSim;
  private inputLog: HopperInputLog = [];
  private prevInput = { left: false, right: false };

  private phase: Phase = 'start';
  private suckTimer = 0;
  private suckBhX = 0;
  private suckBhY = 0;
  private deadDelay = 0;
  private deadFrames = 0;
  private deathCause: 'fall' | 'alien' | 'blackhole' = 'fall';
  private deathResult: 'leaderboard' | 'best' | 'lose' = 'lose';
  private deathReported = false;

  private hi = 0;
  private prevHi = 0;

  // Sprite
  private sprite: SpriteRecord | null = null;
  private img: HTMLImageElement | null = null;
  private jetpackImg: HTMLImageElement | null = null;
  private alienImg: HTMLImageElement | null = null;
  private springImg: HTMLImageElement | null = null;
  private FW = 16;
  private FH = 16;
  private COLS = 3;

  // Audio (none when watching).
  private sfx: HopperSfx | null = null;

  private keys = { left: false, right: false };
  private touchLeft = false;
  private touchRight = false;
  private raf = 0;
  private lastFrameTime = 0;
  private accumulator = 0;
  private readonly FRAME_MS = 1000 / 60;
  private animFrame = 0;
  private animTick = 0;
  private alienEndedHandler: (() => void) | null = null;
  private stars: { x: number; y: number; size: number; brightness: number }[];

  constructor(
    canvas: HTMLCanvasElement,
    config: { difficulty: HopperDifficulty; practiceMode?: boolean; seed: number; watch?: boolean },
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    this.ctx = ctx;
    this.difficulty = config.difficulty;
    this.practiceMode = config.practiceMode ?? false;
    this.sim = new HopperSim(config.seed, config.difficulty);

    this.stars = Array.from({ length: 60 }, () => ({
      x: Math.random() * CW,
      y: Math.random() * CH,
      size: Math.random() > 0.85 ? 2 : 1,
      brightness: 0.3 + Math.random() * 0.7,
    }));

    const loadImg = (src: string, cb: (img: HTMLImageElement) => void) => {
      const img = new Image();
      img.src = src;
      img.onload = () => {
        cb(img);
      };
    };
    loadImg('/assets/games/kenney-alien-ufo/PNG/shipGreen_manned.png', (img) => {
      this.alienImg = img;
    });
    loadImg('/assets/games/spring.png', (img) => {
      this.springImg = img;
    });

    // Watching someone else's run (an arcade wall screen): drawn only, and
    // driven by the watcher — no sound, no keys, no loop of its own, no scores.
    this.watching = config.watch ?? false;
    if (this.watching) return;

    const muted = localStorage.getItem('protoimsg:sfx-muted') === 'true';
    const a = (src: string, opts?: { loop?: boolean; vol?: number }) => {
      const el = new Audio(src);
      el.preload = 'auto';
      if (opts?.loop) el.loop = true;
      if (opts?.vol !== undefined) el.volume = opts.vol;
      if (muted) el.muted = true;
      return el;
    };
    const sfx: HopperSfx = {
      jetpack: a('/assets/games/sfx/WarpDrive_01.mp3'),
      alien: a('/assets/games/sfx/Robot_Talk_02.mp3'),
      alienProximity: a('/assets/games/sfx/SpaceShip_Engine_Small_Loop_00.mp3', {
        loop: true,
        vol: 0,
      }),
      blackHole: a('/assets/games/sfx/Ambience_BlackHole_00.mp3', { loop: true, vol: 0 }),
      lose: a('/assets/games/sfx/Jingle_Lose_00.mp3'),
      win: a('/assets/games/sfx/Jingle_Win_00.mp3'),
      achievement: a('/assets/games/sfx/Jingle_Achievement_00.mp3'),
      ambience: a('/assets/games/sfx/Ambience_Space_00.mp3', { loop: true, vol: 0.35 }),
      boing: a('/assets/games/sfx/boing.mp3'),
      land: a('/assets/games/sfx/SoundBlowDull.mp3'),
      enemyDeath: a('/assets/games/sfx/SoundEnemyDeath.mp3'),
      start: a('/assets/games/sfx/SoundStartLevel.mp3'),
    };
    this.sfx = sfx;
    if (!muted) void sfx.ambience.play().catch(() => {});

    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    canvas.addEventListener('touchstart', this.onTouch, { passive: false });
    canvas.addEventListener('touchmove', this.onTouch, { passive: false });
    canvas.addEventListener('touchend', this.onTouchEnd);

    this.fetchHiScore();
    this.raf = requestAnimationFrame(this.loop);
  }

  private fetchHiScore(): void {
    if (!this.practiceMode && this.agent && this.viewerDid) {
      this.agent.com.atproto.repo
        .getRecord({ repo: this.viewerDid, collection: 'actor.rpg.stats', rkey: 'self' })
        .then((res) => {
          const gd = (res.data.value as Record<string, unknown> | undefined)?.hopper as
            | Record<string, unknown>
            | undefined;
          const dd = gd?.[this.difficulty] as { best?: number } | undefined;
          this.hi = dd?.best ?? 0;
          this.prevHi = this.hi;
        })
        .catch(() => {});
    } else {
      const v = parseInt(
        localStorage.getItem(`protoimsg:practice:hopper_${this.difficulty}:best`) ?? '0',
        10,
      );
      this.hi = v;
      this.prevHi = v;
    }
  }

  updateActor(sprite: SpriteRecord | null, img: HTMLImageElement | null): void {
    this.sprite = sprite;
    this.img = img;
    this.FW = Math.round(sprite?.frameWidth ?? 16);
    this.FH = Math.round(sprite?.frameHeight ?? 16);
    this.COLS = sprite?.columns ?? 3;
  }

  updateJetpackImg(img: HTMLImageElement | null): void {
    this.jetpackImg = img;
  }

  updateLeaderboard(entries: { did: string; score: number }[]): void {
    this.leaderboard = entries;
  }

  updateAuth(agent: Agent | null, viewerDid: string | null): void {
    this.agent = agent;
    this.viewerDid = viewerDid;
  }

  setSfxMuted(muted: boolean): void {
    const sfx = this.sfx;
    if (!sfx) return;
    localStorage.setItem('protoimsg:sfx-muted', String(muted));
    const all = [
      sfx.jetpack,
      sfx.alien,
      sfx.alienProximity,
      sfx.blackHole,
      sfx.lose,
      sfx.win,
      sfx.achievement,
      sfx.boing,
      sfx.land,
      sfx.enemyDeath,
      sfx.start,
      sfx.ambience,
    ];
    for (const el of all) el.muted = muted;
    if (muted) sfx.ambience.pause();
    else void sfx.ambience.play().catch(() => {});
  }

  startGame(): void {
    this.phase = 'playing';
    if (!this.sfx) return;
    this.sfx.start.currentTime = 0;
    void this.sfx.start.play().catch(() => {});
  }

  /** Begin a fresh run with a new seed. Host supplies the seed. */
  restart(seed: number): void {
    this.sim = new HopperSim(seed, this.difficulty);
    this.inputLog = [];
    this.prevInput = { left: false, right: false };
    // Belt-and-suspenders: clear held-input state so a key still down (or a
    // keyup the engine missed) can't bleed into the new run.
    this.keys = { left: false, right: false };
    this.touchLeft = false;
    this.touchRight = false;
    this.deathReported = false;
    this.deathResult = 'lose';
    this.deathCause = 'fall';
    this.deadFrames = 0;
    this.deadDelay = 0;
    this.suckTimer = 0;
    this.animFrame = 0;
    this.animTick = 0;
    this.prevHi = this.hi;
    const sfx = this.sfx;
    if (sfx) {
      sfx.blackHole.volume = 0;
      sfx.blackHole.pause();
      sfx.alienProximity.volume = 0;
      sfx.alienProximity.pause();
      for (const el of [sfx.lose, sfx.win, sfx.achievement]) {
        el.pause();
        el.currentTime = 0;
      }
    }
    this.startGame();
  }

  // ── Input ──────────────────────────────────────────────────────────────

  private onKey = (e: KeyboardEvent) => {
    const down = e.type === 'keydown';
    const isLeft = e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A';
    const isRight = e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D';
    // keyup MUST update state regardless of phase. Otherwise an arrow held at
    // the moment of death (phase != 'playing') stays "pressed" into the next
    // run, and the player drifts on respawn until they tap the key again.
    if (isLeft) {
      if (!down) this.keys.left = false;
      else if (this.phase === 'playing') {
        this.keys.left = true;
        e.preventDefault();
      }
    }
    if (isRight) {
      if (!down) this.keys.right = false;
      else if (this.phase === 'playing') {
        this.keys.right = true;
        e.preventDefault();
      }
    }
    // Unless a window around the game (the town's cabinet) is closing it already.
    if (e.key === 'Escape' && !e.defaultPrevented) this.onClose?.();
  };

  private onTouch = (e: TouchEvent) => {
    e.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    this.touchLeft = false;
    this.touchRight = false;
    for (let i = 0; i < e.touches.length; i++) {
      const tx = (e.touches[i]?.clientX ?? 0) - rect.left;
      if (tx < CW / 2) this.touchLeft = true;
      else this.touchRight = true;
    }
  };

  private onTouchEnd = () => {
    this.touchLeft = false;
    this.touchRight = false;
  };

  // ── Main loop ──────────────────────────────────────────────────────────

  // Fixed-timestep loop. The sim is frame-locked — one step() == one tick — so
  // it must advance exactly 60 ticks/sec for the game to play at the right
  // speed. A snap-to-`now` throttle under-ticks on non-60/120 Hz displays
  // (e.g. 144 Hz → 48 ticks/sec), so instead we accumulate real elapsed time
  // and run however many fixed 1/60 s ticks have actually passed.
  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    if (this.lastFrameTime === 0) this.lastFrameTime = now;
    let elapsed = now - this.lastFrameTime;
    this.lastFrameTime = now;
    if (elapsed > MAX_FRAME_GAP_MS) elapsed = MAX_FRAME_GAP_MS;
    this.accumulator += elapsed;
    let steps = 0;
    while (this.accumulator >= this.FRAME_MS && steps < MAX_CATCHUP_STEPS) {
      this.frame();
      this.accumulator -= this.FRAME_MS;
      steps++;
    }
    // Hit the catch-up cap (a very long frame) — drop the backlog, don't spiral.
    if (steps === MAX_CATCHUP_STEPS) this.accumulator = 0;
  };

  private frame(): void {
    this.drawBg();
    switch (this.phase) {
      case 'start':
        this.renderStart();
        return;
      case 'playing':
        this.tickPlaying();
        return;
      case 'suck':
        this.renderSuck();
        return;
      case 'deadDelay':
        this.renderDeadDelay();
        return;
      case 'dead':
        this.renderDead();
        return;
    }
  }

  private tickPlaying(): void {
    const input = {
      left: this.keys.left || this.touchLeft,
      right: this.keys.right || this.touchRight,
    };
    if (input.left !== this.prevInput.left || input.right !== this.prevInput.right) {
      const ev = { t: this.sim.state.tick, l: input.left, r: input.right };
      this.inputLog.push(ev);
      this.prevInput = { ...input };
      this.onInput?.(ev);
    }

    this.sim.step(input);
    this.playStepSfx();
    this.updateProximityAudio();

    if (this.sim.state.dead) {
      this.onDied();
      return;
    }

    this.animTick++;
    if (this.animTick >= 8) {
      this.animFrame = (this.animFrame + 1) % this.COLS;
      this.animTick = 0;
    }
    this.renderWorld();
  }

  private playStepSfx(): void {
    const sfx = this.sfx;
    if (!sfx) return;
    for (const ev of this.sim.events) {
      const el =
        ev === 'land' || ev === 'crumble'
          ? sfx.land
          : ev === 'spring'
            ? sfx.boing
            : ev === 'stomp'
              ? sfx.enemyDeath
              : sfx.jetpack;
      el.currentTime = 0;
      void el.play().catch(() => {});
    }
  }

  private updateProximityAudio(): void {
    const sfx = this.sfx;
    if (!sfx) return;
    const st = this.sim.state;
    const cy = st.py + PLAYER_H / 2;
    const ALIEN_WARN = 340;
    const BH_WARN = 380;
    let closestAlienDist = Infinity;
    for (const al of st.aliens) {
      if (al.dyingTimer !== 0) continue;
      const d = Math.sqrt((al.x + 24 - st.px) ** 2 + (al.y + 24 - cy) ** 2);
      if (d < closestAlienDist) closestAlienDist = d;
    }
    if (closestAlienDist < ALIEN_WARN) {
      const vol = Math.max(0, Math.min(0.7, 1 - closestAlienDist / ALIEN_WARN));
      if (sfx.alienProximity.paused) void sfx.alienProximity.play().catch(() => {});
      sfx.alienProximity.volume = vol;
    } else {
      sfx.alienProximity.volume = 0;
    }

    let closestBhDist = Infinity;
    for (const bh of st.blackHoles) {
      const d = Math.sqrt((bh.x - st.px) ** 2 + (bh.y - cy) ** 2);
      if (d < closestBhDist) closestBhDist = d;
    }
    if (closestBhDist < BH_WARN) {
      const vol = Math.max(0, Math.min(1, 1 - (closestBhDist - BH_RADIUS) / (BH_WARN - BH_RADIUS)));
      if (sfx.blackHole.paused) void sfx.blackHole.play().catch(() => {});
      sfx.blackHole.volume = vol;
    } else {
      sfx.blackHole.volume = 0;
    }
  }

  private onDied(): void {
    const st = this.sim.state;
    this.deathCause = st.deathCause;
    const isNewBest = st.score > 0 && st.score > this.prevHi;
    const canPost = !this.practiceMode && !!(this.agent && this.viewerDid);
    const entries = this.leaderboard;
    const wouldQualify = entries.length < 5 || st.score > (entries.at(-1)?.score ?? 0);
    const onBoard = canPost && isNewBest && wouldQualify;
    this.deathResult = onBoard ? 'leaderboard' : isNewBest ? 'best' : 'lose';
    if (st.score > this.hi) this.hi = st.score;

    this.onScore?.(st.score, this.difficulty);
    if (this.practiceMode) {
      if (isNewBest) {
        localStorage.setItem(`protoimsg:practice:hopper_${this.difficulty}:best`, String(st.score));
      }
    } else {
      this.onSubmitRun?.({ score: st.score, ticks: st.tick, inputLog: this.inputLog });
    }

    if (this.deathCause === 'fall') {
      this.playDeathJingle();
      this.phase = 'dead';
      return;
    }

    // Black hole / alien — run the spaghettification animation toward the killer.
    if (this.deathCause === 'blackhole') {
      let nearest: BlackHole | null = null;
      let best = Infinity;
      for (const bh of st.blackHoles) {
        const d = (bh.x - st.px) ** 2 + (bh.y - st.py) ** 2;
        if (d < best) {
          best = d;
          nearest = bh;
        }
      }
      this.suckBhX = nearest ? nearest.x : st.px;
      this.suckBhY = nearest ? nearest.y : st.py;
      if (this.sfx) {
        this.sfx.blackHole.volume = 0;
        this.sfx.blackHole.pause();
      }
    } else {
      let killer: Alien | null = null;
      let best = Infinity;
      for (const al of st.aliens) {
        const d = (al.x + 24 - st.px) ** 2 + (al.y + 24 - st.py) ** 2;
        if (d < best) {
          best = d;
          killer = al;
        }
      }
      this.suckBhX = killer ? killer.x + 24 : st.px;
      this.suckBhY = killer ? killer.y + 24 : st.py;
      const sfx = this.sfx;
      if (sfx) {
        for (const el of [
          sfx.alienProximity,
          sfx.blackHole,
          sfx.ambience,
          sfx.land,
          sfx.boing,
          sfx.enemyDeath,
          sfx.start,
          sfx.jetpack,
        ]) {
          el.pause();
          el.currentTime = 0;
        }
        sfx.alien.currentTime = 0;
        void sfx.alien.play().catch(() => {});
      }
    }
    this.suckTimer = 70;
    this.phase = 'suck';
  }

  private playDeathJingle(): void {
    const sfx = this.sfx;
    if (!sfx) return;
    const el =
      this.deathResult === 'leaderboard'
        ? sfx.win
        : this.deathResult === 'best'
          ? sfx.achievement
          : sfx.lose;
    el.currentTime = 0;
    void el.play().catch(() => {});
  }

  // ── Render ─────────────────────────────────────────────────────────────

  private renderStart(): void {
    const st = this.sim.state;
    for (const p of st.plats) this.drawPlat(p);
    this.drawPlayer(st.px, st.py, st.facing);
  }

  private renderWorld(): void {
    this.renderWorldScene();
    this.drawHud();
  }

  /** The world as it stands, without the score box. */
  private renderWorldScene(): void {
    const st = this.sim.state;
    for (const bh of st.blackHoles) this.drawBlackHole(bh);
    for (const p of st.plats) this.drawPlat(p);
    if (st.jetpackPickup) this.drawJetpackPickup(st.jetpackPickup.x, st.jetpackPickup.y);
    for (const al of st.aliens) this.drawAlien(al);
    this.drawPlayer(st.px, st.py, st.facing);

    if (st.jetpackFrames > 0) {
      const ctx = this.ctx;
      const flicker = Math.random() > 0.4;
      ctx.fillStyle = flicker ? '#f97316' : '#fbbf24';
      ctx.globalAlpha = 0.85;
      ctx.fillRect(
        Math.round(st.px - this.FW * 0.2),
        Math.round(st.py + PLAYER_H),
        Math.round(this.FW * 0.4),
        5 + Math.floor(Math.random() * 4),
      );
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#f97316';
      ctx.fillRect(4, CH - 8, Math.floor((st.jetpackFrames / JETPACK_DURATION) * (CW - 8)), 4);
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(4, CH - 8, Math.floor((st.jetpackFrames / JETPACK_DURATION) * (CW - 8)) - 2, 2);
    }
  }

  private renderSuck(): void {
    const st = this.sim.state;
    const ctx = this.ctx;
    const { FW, FH } = this;
    for (const p of st.plats) this.drawPlat(p);
    if (this.deathCause === 'blackhole') for (const bh of st.blackHoles) this.drawBlackHole(bh);
    if (this.deathCause === 'alien') for (const al of st.aliens) this.drawAlien(al);

    const t = 1 - this.suckTimer / 70;
    const ease = t * t;
    const px = st.px - FW / 2;
    const py = st.py + PLAYER_H - FH;
    const cx = px + FW / 2 + (this.suckBhX - (px + FW / 2)) * ease;
    const cy = py + FH / 2 + (this.suckBhY - (py + FH / 2)) * ease;
    ctx.save();
    ctx.translate(Math.round(cx), Math.round(cy));
    ctx.rotate(t * Math.PI * 8);
    ctx.scale(Math.max(0, 1 - ease), Math.max(0, 1 - ease));
    const { img, sprite } = this;
    if (img && sprite) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(
        img,
        this.animFrame * sprite.frameWidth,
        2 * sprite.frameHeight,
        sprite.frameWidth,
        sprite.frameHeight,
        -FW / 2,
        -FH / 2,
        FW,
        FH,
      );
    } else {
      ctx.fillStyle = '#7c3aed';
      ctx.fillRect(-FW / 2 + 4, Math.round(-FH * 0.05), FW - 8, Math.round(FH * 0.55));
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(-FW / 2 + 4, -FH / 2, FW - 8, Math.round(FH * 0.45));
    }
    ctx.restore();

    this.suckTimer--;
    if (this.suckTimer <= 0) {
      this.phase = 'deadDelay';
      this.deadDelay = 50;
      const alien = this.sfx?.alien;
      if (this.deathCause === 'alien' && alien && !alien.paused) {
        this.alienEndedHandler = () => {
          this.alienEndedHandler = null;
          this.playDeathJingle();
        };
        alien.addEventListener('ended', this.alienEndedHandler, { once: true });
      } else {
        this.playDeathJingle();
      }
    }
  }

  private renderDeadDelay(): void {
    const st = this.sim.state;
    this.deadDelay--;
    if (this.deadDelay <= 0) this.phase = 'dead';
    for (const p of st.plats) this.drawPlat(p);
    if (this.deathCause === 'blackhole') for (const bh of st.blackHoles) this.drawBlackHole(bh);
    if (this.deathCause === 'alien') for (const al of st.aliens) this.drawAlien(al);
  }

  private renderDead(): void {
    const st = this.sim.state;
    this.deadFrames++;
    for (const p of st.plats) this.drawPlat(p);
    if (!this.deathReported) {
      this.deathReported = true;
      const board = this.leaderboard;
      const rank = board.length > 0 ? board.filter((e) => e.score > st.score).length + 1 : null;
      this.onDeath?.({
        score: st.score,
        hi: this.hi,
        rank,
        cause: this.deathCause,
        result: this.deathResult,
      });
    }
  }

  private drawBg(): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#06000f';
    ctx.fillRect(0, 0, CW, CH);
    for (const s of this.stars) {
      ctx.globalAlpha = s.brightness;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(s.x, s.y, s.size, s.size);
    }
    ctx.globalAlpha = 1;
  }

  private drawPlat(p: Plat): void {
    const ctx = this.ctx;
    const { x, y, w } = p;
    if (p.crumbleTimer < -1) {
      const nearReturn = p.crumbleTimer > -35;
      ctx.globalAlpha = nearReturn && Math.floor(-p.crumbleTimer / 4) % 2 === 0 ? 0.65 : 0.18;
      ctx.fillStyle = '#f97316';
      ctx.fillRect(x, y, w, PLAT_H);
      ctx.globalAlpha = 1;
      return;
    }
    let top: string, mid: string, bot: string;
    if (p.type === 'crumble') {
      const flash = p.crumbleTimer > 0 && Math.floor(p.crumbleTimer / 4) % 2 === 0;
      top = flash ? '#fbbf24' : '#f97316';
      mid = flash ? '#d97706' : '#c2410c';
      bot = '#7c2d12';
    } else if (p.type === 'moving') {
      top = '#67e8f9';
      mid = '#0891b2';
      bot = '#164e63';
    } else {
      top = '#4ade80';
      mid = '#16a34a';
      bot = '#14532d';
    }
    ctx.fillStyle = mid;
    ctx.fillRect(x, y, w, PLAT_H);
    ctx.fillStyle = top;
    ctx.fillRect(x, y, w, 3);
    ctx.fillStyle = bot;
    ctx.fillRect(x, y + PLAT_H - 2, w, 2);
    ctx.fillStyle = bot;
    ctx.fillRect(x, y, 2, 2);
    ctx.fillRect(x + w - 2, y, 2, 2);
    if (p.type === 'moving') {
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = 0.5;
      ctx.fillRect(p.dx > 0 ? x + w - 8 : x + 4, y + 3, 4, 4);
      ctx.globalAlpha = 1;
    }
    if (p.type === 'crumble' && p.crumbleTimer < 0) {
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.fillRect(x + Math.floor(w * 0.3), y + 2, 1, 5);
      ctx.fillRect(x + Math.floor(w * 0.65), y + 1, 1, 4);
    }
    if (p.hasSpring) {
      const sImg = this.springImg;
      const sw = 18,
        sh = 22;
      const sx = Math.floor(x + w / 2 - sw / 2);
      if (sImg) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(sImg, 0, 0, 276, 324, sx, y - sh, sw, sh);
      } else {
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(sx, y - sh, sw, sh);
      }
    }
  }

  /**
   * Draws the character. The sim hitbox is a fixed PLAYER_W x PLAYER_H box;
   * the sprite art may be larger and is anchored bottom-centre on that box,
   * so collisions stay fair while the avatar keeps its natural size.
   */
  private drawPlayer(centerX: number, bodyTop: number, facing: 1 | -1): void {
    const ctx = this.ctx;
    const { img, sprite, FW, FH } = this;
    const px = centerX - FW / 2;
    const py = bodyTop + PLAYER_H - FH;
    if (img && sprite) {
      ctx.imageSmoothingEnabled = false;
      ctx.save();
      if (facing === -1) {
        ctx.translate(px + FW, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(
          img,
          this.animFrame * sprite.frameWidth,
          2 * sprite.frameHeight,
          sprite.frameWidth,
          sprite.frameHeight,
          0,
          py,
          FW,
          FH,
        );
      } else {
        ctx.drawImage(
          img,
          this.animFrame * sprite.frameWidth,
          2 * sprite.frameHeight,
          sprite.frameWidth,
          sprite.frameHeight,
          px,
          py,
          FW,
          FH,
        );
      }
      ctx.restore();
    } else {
      ctx.fillStyle = '#7c3aed';
      ctx.fillRect(px + 4, py + Math.round(FH * 0.45), FW - 8, Math.round(FH * 0.55));
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(px + 4, py, FW - 8, Math.round(FH * 0.45));
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(px + 6, py + 5, 3, 3);
      ctx.fillRect(px + FW - 10, py + 5, 3, 3);
    }
  }

  private drawAlien(al: Alien): void {
    const ctx = this.ctx;
    const img = this.alienImg;
    const AW = 48,
      AH = 48;
    const ax = Math.round(al.x),
      ay = Math.round(al.y);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.save();
    if (al.dyingTimer > 0) {
      const t = al.dyingTimer / 22;
      ctx.globalAlpha = t;
      if (img)
        ctx.drawImage(img, ax, ay + AH - Math.round(AH * t * 0.5), AW, Math.round(AH * t * 0.5));
    } else if (img) {
      if (al.dx < 0) {
        ctx.translate(ax + AW, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(img, 0, ay, AW, AH);
      } else ctx.drawImage(img, ax, ay, AW, AH);
    } else {
      ctx.fillStyle = '#c084fc';
      ctx.fillRect(ax + 2, ay + 5, 16, 10);
      ctx.fillRect(ax + 5, ay + 1, 10, 6);
    }
    ctx.restore();
  }

  private drawJetpackPickup(x: number, y: number): void {
    const ctx = this.ctx;
    const pulse = 0.25 + Math.sin(Date.now() / 250) * 0.15;
    ctx.globalAlpha = pulse;
    ctx.fillStyle = '#f97316';
    ctx.fillRect(x - 4, y - 4, 36, 36);
    ctx.globalAlpha = 1;
    const img = this.jetpackImg;
    if (img) {
      ctx.imageSmoothingEnabled = false;
      // jetpackImg is the full 3×4 / 48px layer sprite sheet (no separate icon
      // blob). Draw cell (col 0, row 3 = DIR_BACK) — the back-facing view shows
      // the jetpack best since it's a back-worn item.
      ctx.drawImage(img, 0, 144, 48, 48, x, y, 28, 28);
    } else {
      ctx.fillStyle = '#ec4899';
      ctx.fillRect(x + 4, y + 2, 20, 24);
      ctx.fillStyle = '#f97316';
      ctx.fillRect(x + 8, y + 22, 4, 6);
      ctx.fillRect(x + 16, y + 22, 4, 6);
    }
  }

  private drawBlackHole(bh: BlackHole): void {
    const ctx = this.ctx;
    const { x, y } = bh;
    const og = ctx.createRadialGradient(x, y, BH_RADIUS, x, y, BH_PULL_RADIUS * 0.7);
    og.addColorStop(0, 'rgba(139,92,246,0.35)');
    og.addColorStop(0.5, 'rgba(59,7,100,0.15)');
    og.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = og;
    ctx.beginPath();
    ctx.arc(x, y, BH_PULL_RADIUS * 0.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(bh.angle);
    ctx.scale(1, 0.28);
    ctx.beginPath();
    ctx.arc(0, 0, BH_RADIUS + 14, 0, Math.PI * 2);
    const dg = ctx.createRadialGradient(0, 0, BH_RADIUS, 0, 0, BH_RADIUS + 14);
    dg.addColorStop(0, '#f97316');
    dg.addColorStop(0.4, '#c084fc');
    dg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.strokeStyle = dg;
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.restore();
    const cg = ctx.createRadialGradient(x - 4, y - 4, 2, x, y, BH_RADIUS);
    cg.addColorStop(0, '#1e1b4b');
    cg.addColorStop(1, '#000000');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(x, y, BH_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#a78bfa';
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 0.8;
    ctx.beginPath();
    ctx.arc(x, y, BH_RADIUS, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  private drawHud(): void {
    const ctx = this.ctx;
    const st = this.sim.state;
    const hi = Math.max(this.hi, st.score);
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(CW - 80, 6, 76, 30);
    ctx.fillStyle = '#4ade80';
    ctx.fillText(`${st.score}`, CW - 8, 20);
    ctx.fillStyle = '#64748b';
    ctx.font = '10px monospace';
    ctx.fillText(`BEST ${hi}`, CW - 8, 32);
  }

  // ── Watching ───────────────────────────────────────────────────────────
  // An arcade wall screen replays someone else's run from its seed and their
  // inputs, drawn with the game's own look. Only for an engine built with
  // `watch: true`: the watcher steps and draws it, nothing else does.

  /** Watch a run from its start. */
  watchReset(seed: number, difficulty: HopperDifficulty): void {
    this.difficulty = difficulty;
    this.sim = new HopperSim(seed, difficulty);
    this.phase = 'playing';
    this.animFrame = 0;
    this.animTick = 0;
  }

  /** Ticks the current run has played. */
  get ticks(): number {
    return this.sim.state.tick;
  }

  /** The watched run's sim state (its tick, score, whether it's over). */
  get watchState(): Readonly<HopperState> {
    return this.sim.state;
  }

  /** One tick of the watched run, with what the player was holding. */
  watchStep(input: HopperInput): void {
    if (this.sim.state.dead) return;
    this.sim.step(input);
    this.animTick++;
    if (this.animTick >= 8) {
      this.animFrame = (this.animFrame + 1) % this.COLS;
      this.animTick = 0;
    }
  }

  /** Draw the watched run as it stands (once over, what got them stays on the screen). */
  watchDraw(): void {
    this.drawBg();
    if (!this.sim.state.dead) {
      this.renderWorldScene();
      return;
    }
    this.deathCause = this.sim.state.deathCause;
    const st = this.sim.state;
    for (const p of st.plats) this.drawPlat(p);
    if (this.deathCause === 'blackhole') for (const bh of st.blackHoles) this.drawBlackHole(bh);
    if (this.deathCause === 'alien') for (const al of st.aliens) this.drawAlien(al);
  }

  destroy(): void {
    if (this.watching) return;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKey);
    this.canvas.removeEventListener('touchstart', this.onTouch);
    this.canvas.removeEventListener('touchmove', this.onTouch);
    this.canvas.removeEventListener('touchend', this.onTouchEnd);
    const sfx = this.sfx;
    if (!sfx) return;
    if (this.alienEndedHandler) {
      sfx.alien.removeEventListener('ended', this.alienEndedHandler);
      this.alienEndedHandler = null;
    }
    sfx.ambience.pause();
    sfx.alienProximity.pause();
    sfx.blackHole.pause();
  }
}
