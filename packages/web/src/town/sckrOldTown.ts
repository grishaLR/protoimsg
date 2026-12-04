import type { Container } from 'pixi.js';
import { TOWN_OLD_TOWN_LAYOUT, TOWN_TILE } from '@protoimsg/shared';
import { OLD_TOWN_PROPS, oldTownGround, type OldTownGround } from './oldTown';
import type { SckrArt, SckrKit, SckrLayer } from './sckr';

const T = TOWN_TILE;
const O = TOWN_OLD_TOWN_LAYOUT;
/** Below everything that stands up (avatars and props sort by their feet). */
const GROUND_Z = -10000;
/** Flat things on the ground (track, the yellow line, posies): over it, under anyone walking. */
const FLAT_Z = GROUND_Z + 1;
const rowZ = (ty: number): number => (ty + 1) * T - 1;

/** A train car's label (Old Town's here; Downtown Station's are its plan's `car` pieces). */
export const TRAIN_LABEL = 'piece:car';

/** Each paving's looks, mixed tile by tile so no stretch of street repeats. */
const LOOKS: Record<Exclude<OldTownGround, 'grass' | 'track'>, readonly SckrKit[]> = {
  pave: ['ot.pave1', 'ot.pave2'],
  cobble: ['ot.cob0', 'ot.cob1', 'ot.cob2', 'ot.cob3', 'ot.cob4', 'ot.cob5', 'ot.cob6', 'ot.cob7'],
  crazy: ['ot.crazy0', 'ot.crazy1', 'ot.crazy2', 'ot.crazy4', 'ot.crazy5', 'ot.crazy6'],
  brick: ['ot.brick0', 'ot.brick1', 'ot.brick2', 'ot.brick3'],
};

/** A tile's pick of its paving's looks: scattered, but the same every time. */
function look(x: number, y: number, n: number): number {
  const h = Math.imul((x * 73856093) ^ (y * 19349663), 0x5bd1e995) >>> 0;
  return (h >>> 7) % n;
}

/**
 * Old Town: the ground (grass, the track bed, flagstones, cobbles, crazy
 * paving and brick), then everything standing on it, sorted by its feet.
 */
export function buildSckrOldTown(art: SckrArt): Container[] {
  const layers: SckrLayer[] = [
    { tile: 'grass', covers: () => true },
    { tile: 'sq.walk', covers: (x, y) => oldTownGround(x, y) === 'track' },
  ];
  for (const [kind, kits] of Object.entries(LOOKS) as [keyof typeof LOOKS, readonly SckrKit[]][]) {
    kits.forEach((kit, i) => {
      layers.push({
        kit,
        covers: (x, y) => oldTownGround(x, y) === kind && look(x, y, kits.length) === i,
      });
    });
  }
  const ground = art.bake('oldTown', O.w, O.h, layers);
  ground.zIndex = GROUND_Z;
  const out: Container[] = [ground];
  for (const p of OLD_TOWN_PROPS) {
    const s = art.object(p.art);
    s.position.set((p.x + p.w / 2) * T, (p.y + p.h) * T - (p.flat ? (p.h * T - s.height) / 2 : 2));
    if (p.tint !== undefined) s.tint = p.tint;
    if (p.flip) s.scale.x = -s.scale.x;
    s.zIndex = p.flat ? FLAT_Z : rowZ(p.y + p.h - 1);
    // The train cars, so the engine can run them in and out.
    if (p.art === 'ot.car') s.label = TRAIN_LABEL;
    out.push(s);
  }
  return out;
}
