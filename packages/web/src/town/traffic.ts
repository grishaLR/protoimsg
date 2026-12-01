import type { Sprite } from 'pixi.js';
import { TOWN_TILE } from '@protoimsg/shared';
import type { CarArt, TownCars } from './cars';

// Cars driving laps of the square's roads. Purely for show — each client
// runs its own (nothing is sent), cars never block anyone, and a car stops
// for anyone standing in the road ahead of it rather than driving through.

/** A closed lap of one lane: the tiles it turns at, in driving order. */
export interface TrafficLoop {
  corners: readonly (readonly [x: number, y: number])[];
  cars: readonly CarArt[];
}

/** Cruising speed, world px a second (a brisk walk's worth: town, not a highway). */
const SPEED = 70;
/** Pick-up after a stop, px/s². */
const ACCEL = 90;
/** How far ahead of its bumper a car looks for people, and how wide. */
const LOOK_AHEAD = TOWN_TILE * 1.25;
const LOOK_WIDE = TOWN_TILE * 0.6;
/** Bumper to bumper, the closest a car follows the one ahead. */
const FOLLOW_GAP = TOWN_TILE * 2.6;
/** Half a car's length, from its centre to its bumper. */
const HALF_LENGTH = TOWN_TILE * 0.9;
/** Half a car's width. */
const HALF_WIDTH = TOWN_TILE * 0.45;
/** How fast a car swings round a corner, rad/s. */
const TURN_RATE = 9;

interface Segment {
  x: number;
  y: number;
  /** Unit heading. */
  dx: number;
  dy: number;
  start: number;
  length: number;
}

interface Car {
  sprite: Sprite;
  /** Distance along the lap, px. */
  s: number;
  speed: number;
  rotation: number;
}

class Lap {
  readonly segments: Segment[] = [];
  readonly length: number;
  readonly cars: Car[] = [];

  constructor(loop: TrafficLoop, cars: TownCars) {
    const pts = loop.corners.map(
      ([x, y]) => [(x + 0.5) * TOWN_TILE, (y + 0.5) * TOWN_TILE] as const,
    );
    let start = 0;
    pts.forEach(([x, y], i) => {
      const [nx, ny] = pts[(i + 1) % pts.length] ?? [x, y];
      const length = Math.hypot(nx - x, ny - y);
      if (length === 0) return;
      this.segments.push({ x, y, dx: (nx - x) / length, dy: (ny - y) / length, start, length });
      start += length;
    });
    this.length = start;
    // Spread evenly round the lap.
    loop.cars.forEach((art, i) => {
      const sprite = cars.sprite({ art, x: 0, y: 0, facing: 'up' });
      const s = (this.length * i) / loop.cars.length;
      const car: Car = { sprite, s, speed: SPEED, rotation: 0 };
      car.rotation = headingRotation(this.at(s));
      this.cars.push(car);
      this.place(car);
    });
  }

  /** The segment at a distance along the lap. */
  at(s: number): Segment {
    const d = ((s % this.length) + this.length) % this.length;
    return this.segments.find((g) => d < g.start + g.length) ?? (this.segments[0] as Segment);
  }

  position(s: number): { x: number; y: number; seg: Segment } {
    const d = ((s % this.length) + this.length) % this.length;
    const seg = this.at(d);
    const t = d - seg.start;
    return { x: seg.x + seg.dx * t, y: seg.y + seg.dy * t, seg };
  }

  place(car: Car): void {
    const { x, y } = this.position(car.s);
    car.sprite.position.set(Math.round(x), Math.round(y));
    car.sprite.rotation = car.rotation;
    // Sorted by its lower end, like everything else in town: half its length
    // below the centre driving up or down, half its width driving across.
    const down = Math.abs(Math.cos(car.rotation));
    car.sprite.zIndex = y + down * HALF_LENGTH + (1 - down) * HALF_WIDTH;
  }
}

/** Nose-up art turned to face along a heading. */
function headingRotation(seg: Segment): number {
  return Math.atan2(seg.dx, -seg.dy);
}

export class Traffic {
  private laps: Lap[];

  constructor(cars: TownCars, loops: readonly TrafficLoop[]) {
    this.laps = loops.map((l) => new Lap(l, cars));
  }

  /** Every car's sprite, to add to the world. */
  sprites(): Sprite[] {
    return this.laps.flatMap((l) => l.cars.map((c) => c.sprite));
  }

  /** Drive on: `people` are everyone standing in town (feet, world px). */
  update(dtMs: number, people: readonly { x: number; y: number }[]): void {
    const dt = dtMs / 1000;
    for (const lap of this.laps) {
      const n = lap.cars.length;
      // Where everyone was at the start of the frame: each car follows the
      // one ahead of it (cars are spread in lap order, so that's the next).
      const was = lap.cars.map((c) => c.s);
      lap.cars.forEach((car, i) => {
        const ahead = was[(i + 1) % n] ?? car.s;
        const gap = n > 1 ? (((ahead - car.s) % lap.length) + lap.length) % lap.length : Infinity;
        const { x, y, seg } = lap.position(car.s);
        const fx = x + seg.dx * HALF_LENGTH;
        const fy = y + seg.dy * HALF_LENGTH;
        const someoneAhead = people.some((p) => {
          const along = (p.x - fx) * seg.dx + (p.y - fy) * seg.dy;
          const across = Math.abs((p.x - fx) * -seg.dy + (p.y - fy) * seg.dx);
          return along > -HALF_LENGTH && along < LOOK_AHEAD && across < LOOK_WIDE;
        });
        if (someoneAhead || gap < FOLLOW_GAP) {
          car.speed = 0;
        } else {
          car.speed = Math.min(SPEED, car.speed + ACCEL * dt);
          car.s = (car.s + car.speed * dt) % lap.length;
        }
        // Swing round to face the way the lane goes.
        const want = headingRotation(lap.at(car.s));
        let diff = want - car.rotation;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        const step = TURN_RATE * dt;
        car.rotation += Math.abs(diff) <= step ? diff : Math.sign(diff) * step;
        lap.place(car);
      });
    }
  }
}
