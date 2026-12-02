// Cats about town: each wanders its patch, walking (a six-frame walk cycle,
// stepping in time with how far it goes), and now and then sits down to
// look around (its tail swishing) or curls up for a nap (breathing slowly).
// Scenery only: they don't block anyone, and each visitor's cats wander
// their own way.

import { Sprite, type Texture } from 'pixi.js';
import { TOWN_TILE, type TownRect } from '@protoimsg/shared';
import type { SckrArt, SckrObject } from './sckr';

const T = TOWN_TILE;
/**
 * How big a cat is next to its art's scale: the sheets draw cats nearly as
 * tall as a person, and a cat should come up to their knee. Loungers' art
 * is bigger still.
 */
const CAT_SCALE = 0.6;
const LOUNGER_SCALE = 0.48;
/** Walking speed, world px a second (a small cat's pace). */
const SPEED = 26;
/** World px walked per frame of the walk cycle (so its feet don't slide). */
const STRIDE_PX = 2.6;
/** How long each frame of sitting (tail swish) and napping (breathing) shows. */
const SIT_FRAME_MS = 260;
const NAP_FRAME_MS = 900;
/** Tries at finding somewhere to wander to with a clear way there. */
const TRIES = 12;

/** Coats: one tabby sheet, tinted. */
export type CatCoat = 'tabby' | 'ginger' | 'smoky' | 'cream';
const COAT_TINT: Record<CatCoat, number> = {
  tabby: 0xffffff,
  ginger: 0xffc68a,
  smoky: 0xb4bfd4,
  cream: 0xfff0d6,
};

/** The walk cycle (the sheet's first frame faces the other way: left out). */
const WALK: readonly SckrObject[] = [
  'cat.walk1',
  'cat.walk2',
  'cat.walk3',
  'cat.walk4',
  'cat.walk5',
];
const SIT: readonly SckrObject[] = [
  'cat.sit0',
  'cat.sit1',
  'cat.sit2',
  'cat.sit3',
  'cat.sit2',
  'cat.sit1',
];
/** Two ways to nap: loafed, head up; or curled tight. Each breathes between two frames. */
const NAPS: readonly (readonly SckrObject[])[] = [
  ['cat.nap0', 'cat.nap1'],
  ['cat.nap2', 'cat.nap3'],
];

type Pose = 'walk' | 'sit' | 'nap';

interface Cat {
  sprite: Sprite;
  zone: TownRect;
  x: number;
  y: number;
  target: { x: number; y: number } | null;
  pose: Pose;
  nap: readonly Texture[];
  /** Sitting, napping or pausing: how much longer (ms). */
  restMs: number;
  /** Which way it last walked (1 right, -1 left). */
  dir: 1 | -1;
  /** Distance walked (for the walk cycle), or time posed (for the others). */
  clock: number;
}

/** A cat that wanders its patch. */
export interface WanderingCat {
  coat: CatCoat;
  /** The patch it wanders. */
  zone: TownRect;
}

/** A cat that stays in its favourite spot, asleep, shifting now and then. */
export interface LoungingCat {
  lounger: 'ragdoll' | 'siamese';
  /** The tile it sleeps on. */
  at: { x: number; y: number };
  /** Facing left. */
  flip?: boolean;
}

export type CatSpec = WanderingCat | LoungingCat;

/** Each lounger's sleeping poses: the first is how it mostly lies. */
const LOUNGERS: Record<LoungingCat['lounger'], readonly SckrObject[]> = {
  ragdoll: ['cat.ragNap0', 'cat.ragNap1', 'cat.ragNap2'],
  siamese: ['cat.siamNap0', 'cat.siamNap1', 'cat.siamNap2'],
};

interface Lounger {
  sprite: Sprite;
  poses: readonly Texture[];
  /** How long until it shifts (ms). */
  waitMs: number;
}

export class TownCats {
  private cats: Cat[] = [];
  private loungers: Lounger[] = [];
  private walk: Texture[];
  private sit: Texture[];
  private naps: Texture[][];

  constructor(
    private readonly art: SckrArt,
    specs: readonly CatSpec[],
    private readonly blocked: (tx: number, ty: number) => boolean,
    private readonly random: () => number = Math.random,
  ) {
    const tex = (id: SckrObject) => art.object(id).texture;
    this.walk = WALK.map(tex);
    this.sit = SIT.map(tex);
    this.naps = NAPS.map((n) => n.map(tex));
    for (const spec of specs) {
      if ('lounger' in spec) {
        const poses = LOUNGERS[spec.lounger].map(tex);
        const sprite = art.object(LOUNGERS[spec.lounger][0] ?? 'cat.ragNap0');
        sprite.scale.set(sprite.scale.x * LOUNGER_SCALE);
        sprite.position.set((spec.at.x + 0.5) * T, (spec.at.y + 1) * T - 2);
        if (spec.flip) sprite.scale.x = -sprite.scale.x;
        sprite.zIndex = (spec.at.y + 1) * T - 3;
        this.loungers.push({ sprite, poses, waitMs: this.random() * 8000 });
        continue;
      }
      const sprite = art.object(WALK[0] ?? 'cat.walk1');
      sprite.scale.set(sprite.scale.x * CAT_SCALE);
      sprite.tint = COAT_TINT[spec.coat];
      const start = this.spot(spec.zone) ?? {
        x: (spec.zone.x + 0.5) * T,
        y: (spec.zone.y + 0.5) * T,
      };
      const cat: Cat = {
        sprite,
        zone: spec.zone,
        ...start,
        target: null,
        pose: 'sit',
        nap: this.pickNap(),
        restMs: this.random() * 5000,
        dir: this.random() < 0.5 ? 1 : -1,
        clock: 0,
      };
      this.pose(cat, this.random() < 0.5 ? 'sit' : 'nap');
      this.place(cat);
      this.cats.push(cat);
    }
  }

  /** The cats, to add to the scene. */
  nodes(): Sprite[] {
    return [...this.cats.map((c) => c.sprite), ...this.loungers.map((l) => l.sprite)];
  }

  update(dtMs: number): void {
    for (const l of this.loungers) {
      l.waitMs -= dtMs;
      if (l.waitMs > 0) continue;
      // Shift in its sleep: to another way of lying for a while, then usually back.
      const now = l.sprite.texture;
      const home = l.poses[0];
      const next =
        now !== home && this.random() < 0.7
          ? home
          : l.poses[1 + Math.floor(this.random() * (l.poses.length - 1))];
      if (next) l.sprite.texture = next;
      l.waitMs = next === home ? 6000 + this.random() * 10000 : 1200 + this.random() * 2500;
    }
    for (const cat of this.cats) {
      if (cat.target) {
        const dx = cat.target.x - cat.x;
        const dy = cat.target.y - cat.y;
        const dist = Math.hypot(dx, dy);
        const step = Math.min(dist, (SPEED * dtMs) / 1000);
        cat.x += dist > 0 ? (dx / dist) * step : 0;
        cat.y += dist > 0 ? (dy / dist) * step : 0;
        cat.clock += step;
        if (step >= dist) {
          cat.target = null;
          this.settle(cat);
        }
      } else {
        // Sitting and napping play by time; standing mid-wander holds its step.
        if (cat.pose !== 'walk') cat.clock += dtMs;
        cat.restMs -= dtMs;
        if (cat.restMs <= 0) {
          const to = this.wayTo(cat);
          if (to) {
            cat.target = to;
            // Faces its way once, setting off (not step by step, or it'd wobble
            // walking nearly straight up or down).
            const dx = to.x - cat.x;
            if (Math.abs(dx) > T / 4) cat.dir = dx > 0 ? 1 : -1;
            this.pose(cat, 'walk');
          } else {
            cat.restMs = 1500;
          }
        }
      }
      this.frame(cat);
      this.place(cat);
    }
  }

  /** Arrived: sit and look about, curl up for a nap, or stand a moment and wander on. */
  private settle(cat: Cat): void {
    const r = this.random();
    if (r < 0.4) {
      this.pose(cat, 'sit');
      cat.restMs = 3000 + this.random() * 5000;
    } else if (r < 0.6) {
      cat.nap = this.pickNap();
      this.pose(cat, 'nap');
      cat.restMs = 8000 + this.random() * 12000;
    } else {
      // A pause mid-wander: standing on the walk's first frame.
      cat.restMs = 400 + this.random() * 1200;
      cat.clock = 0;
    }
  }

  private pickNap(): readonly Texture[] {
    return this.naps[Math.floor(this.random() * this.naps.length)] ?? this.walk;
  }

  private pose(cat: Cat, pose: Pose): void {
    cat.pose = pose;
    cat.clock = 0;
  }

  /** The frame for now: the walk by distance; sitting and napping by time. */
  private frame(cat: Cat): void {
    const pick = (frames: readonly Texture[], i: number) => frames[i % frames.length];
    const t =
      cat.pose === 'walk'
        ? pick(this.walk, Math.floor(cat.clock / STRIDE_PX))
        : cat.pose === 'sit'
          ? pick(this.sit, Math.floor(cat.clock / SIT_FRAME_MS))
          : pick(cat.nap, Math.floor(cat.clock / NAP_FRAME_MS));
    if (t && cat.sprite.texture !== t) cat.sprite.texture = t;
  }

  private place(cat: Cat): void {
    // The sheet's cats face right: mirrored, they walk left.
    cat.sprite.scale.x = Math.abs(cat.sprite.scale.x) * cat.dir;
    cat.sprite.position.set(Math.round(cat.x), Math.round(cat.y));
    // Sorted with everyone else by its feet.
    cat.sprite.zIndex = Math.round(cat.y);
  }

  /** Somewhere open in a patch (a tile's middle, its feet there). */
  private spot(zone: TownRect): { x: number; y: number } | null {
    for (let i = 0; i < TRIES; i++) {
      const tx = zone.x + Math.floor(this.random() * zone.w);
      const ty = zone.y + Math.floor(this.random() * zone.h);
      if (!this.blocked(tx, ty)) return { x: (tx + 0.5) * T, y: (ty + 0.85) * T };
    }
    return null;
  }

  /** Somewhere to wander to with nothing in the way. */
  private wayTo(cat: Cat): { x: number; y: number } | null {
    for (let i = 0; i < TRIES; i++) {
      const to = this.spot(cat.zone);
      if (to && this.clear(cat.x, cat.y, to.x, to.y)) return to;
    }
    return null;
  }

  private clear(x0: number, y0: number, x1: number, y1: number): boolean {
    const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (T / 4));
    for (let i = 1; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n;
      const y = y0 + ((y1 - y0) * i) / n;
      if (this.blocked(Math.floor(x / T), Math.floor(y / T))) return false;
    }
    return true;
  }
}
