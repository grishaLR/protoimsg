import { Rectangle, Sprite, Texture } from 'pixi.js';
import { TOWN_TILE } from '@protoimsg/shared';

// Town's cars: top-down pixel art vehicles (one sheet, packed from the pack's
// separate files — only the ones town uses, each turned nose up). A
// parked car is turned to face along its street.

export const TOWN_CARS_SHEET = '/assets/paid/cars/cars.63502d1c.png';

/** Where each car is on the cars sheet (generated from the pack, nose up). */
export const CAR_ART = {
  redConvertible: [0, 0, 44, 85],
  silverSports: [52, 0, 50, 82],
  silverCoupe: [104, 0, 43, 82],
  whiteSports: [156, 0, 43, 86],
  blueSports: [208, 0, 39, 80],
  purpleMuscle: [260, 0, 41, 81],
  orangeMuscle: [312, 0, 41, 83],
  redRoadster: [364, 0, 43, 77],
  orangeStripes: [0, 90, 41, 84],
  yellowSports: [52, 90, 40, 79],
  rusty: [104, 90, 42, 81],
  taxi: [156, 90, 46, 85],
  iceCream: [208, 90, 44, 82],
  pizza: [260, 90, 44, 79],
  taco: [312, 90, 50, 84],
  foodTruck: [364, 90, 46, 81],
  vwVan: [0, 180, 44, 82],
  movingTruck: [52, 180, 43, 75],
  woodPickup: [104, 180, 46, 82],
  schoolBus: [156, 180, 41, 88],
  blueHatch: [208, 180, 46, 74],
  greenSuv: [260, 180, 48, 85],
  maroonSedan: [312, 180, 46, 86],
  silverSedan: [364, 180, 44, 81],
  navySedan: [0, 270, 46, 84],
  purpleWagon: [52, 270, 46, 80],
  copperHatch: [104, 270, 46, 75],
  beigeSedan: [156, 270, 39, 83],
  redSedan: [208, 270, 42, 73],
  blueBeetle: [260, 270, 42, 81],
  mini: [312, 270, 41, 78],
} as const satisfies Record<string, readonly [x: number, y: number, w: number, h: number]>;

export type CarArt = keyof typeof CAR_ART;

/** Which way a parked car points (its nose). */
export type CarFacing = 'up' | 'down' | 'left' | 'right';

/** A parked car: the tiles it covers (and blocks), and which way it faces. */
export interface ParkedCar {
  art: CarArt;
  /** Its top-left tile. Facing up or down it covers 1×2 tiles; left or right, 2×1. */
  x: number;
  y: number;
  facing: CarFacing;
}

/** The tiles a parked car covers. */
export function carRect(c: ParkedCar): { x: number; y: number; w: number; h: number } {
  const across = c.facing === 'left' || c.facing === 'right';
  return { x: c.x, y: c.y, w: across ? 2 : 1, h: across ? 1 : 2 };
}

/** Pack px → world px: a car a tile wide, about two people long. */
const CAR_SCALE = 0.7;

const TURN: Record<CarFacing, number> = {
  up: 0,
  right: Math.PI / 2,
  down: Math.PI,
  left: -Math.PI / 2,
};

/** The cars sheet, cut into one texture per car. */
export class TownCars {
  private textures = new Map<CarArt, Texture>();

  constructor(private base: Texture) {}

  texture(art: CarArt): Texture {
    let tex = this.textures.get(art);
    if (!tex) {
      const [x, y, w, h] = CAR_ART[art];
      tex = new Texture({ source: this.base.source, frame: new Rectangle(x, y, w, h) });
      this.textures.set(art, tex);
    }
    return tex;
  }

  /** A parked car, centred on its tiles and turned to face its way. */
  sprite(c: ParkedCar): Sprite {
    const r = carRect(c);
    const s = new Sprite(this.texture(c.art));
    s.anchor.set(0.5);
    s.scale.set(CAR_SCALE);
    s.rotation = TURN[c.facing];
    s.position.set((r.x + r.w / 2) * TOWN_TILE, (r.y + r.h / 2) * TOWN_TILE);
    return s;
  }
}
