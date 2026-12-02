import { Container, Graphics } from 'pixi.js';
import { TOWN_ARCADE_LAYOUT, TOWN_INTERIOR_LAYOUTS, TOWN_TILE } from '@protoimsg/shared';
import type { TownArcadeStationId, TownInteriorKind, TownRect } from '@protoimsg/shared';
import type { SckrArt } from './sckr';
import { SCKR_OBJECTS } from './sckrAtlas';
import { SCKR_INTERIORS, type SckrInteriorPlan } from './sckrInteriors';

// Inside town's buildings, drawn from each one's plan (sckrInteriors.ts,
// generated from the plans in the private art repo): the floor and any
// second floors over it, the walls, then the furniture standing on its
// tiles. Each of the theater's screening rooms has its own. The arcade
// is drawn the same way, around its stations (see TOWN_ARCADE_LAYOUT).

/** A room drawn from a plan: town's buildings, and the arcade. */
export type PlannedRoom = TownInteriorKind | 'arcade';

const T = TOWN_TILE;
const GROUND_Z = -10000;
const rowZ = (ty: number): number => (ty + 1) * T - 1;

/** A frame's container is labelled this plus the frame's id (e.g. 'frame:screen'). */
export const FRAME_LABEL = 'frame:';

const PLANS: Partial<Record<string, SckrInteriorPlan>> = SCKR_INTERIORS;

/** A room's plan, if the art has one. */
export function interiorPlan(kind: PlannedRoom): SckrInteriorPlan | null {
  return PLANS[kind] ?? null;
}

/** Where a room's frame is, in world px (null if its plan has no such frame). */
export function frameRect(
  kind: PlannedRoom,
  id: string,
): { x: number; y: number; w: number; h: number } | null {
  const f = interiorPlan(kind)?.frames.find((q) => q.id === id);
  if (!f) return null;
  const [x, y, w, h] = f.rect;
  return { x: x * T, y: y * T, w: w * T, h: h * T };
}

/** Tiles a room's furniture stands on (not walkable). */
export function interiorBlocks(kind: PlannedRoom): Set<string> {
  const out = new Set<string>();
  for (const p of interiorPlan(kind)?.pieces ?? []) {
    if (!p.solid) continue;
    for (let dx = 0; dx < p.foot[0]; dx++) {
      for (let dy = 0; dy < p.foot[1]; dy++) {
        out.add(`${String(p.at[0] + dx)},${String(p.at[1] + dy)}`);
      }
    }
  }
  return out;
}

/**
 * A room: its floor (and second floors), a back wall two tiles tall, the
 * walls' tops down the sides and along the front (open at the door), and
 * its furniture. Frames — where live pictures go (the theater's streams)
 * — are dark panels the engine fills.
 */
/** A standing piece's label: this, then its id in the room's plan. */
export const PIECE_LABEL = 'piece:';

export function buildSckrInterior(
  art: SckrArt,
  kind: PlannedRoom,
  /** Openings in the side walls (the theater lobby's onto its hallway, when open). */
  openings: readonly TownRect[] = [],
): Container[] {
  const plan = interiorPlan(kind);
  const L = kind === 'arcade' ? TOWN_ARCADE_LAYOUT : TOWN_INTERIOR_LAYOUTS[kind];
  if (!plan) return [];
  const inRect = (r: TownRect, x: number, y: number) =>
    x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
  const isDoor = (x: number, y: number) =>
    inRect(L.door, x, y) || openings.some((r) => inRect(r, x, y));
  // What lies flat (floor tiles, rugs, wall panels) is baked into the room;
  // what stands up is a sprite of its own, sorted by its feet.
  const flat = plan.pieces.filter((p) => !p.solid);
  const room = art.bake(
    `interior:${kind}${openings.map((r) => `:${String(r.x)},${String(r.y)}`).join('')}`,
    L.w,
    L.h,
    [
      { tile: plan.floor, covers: () => true },
      ...plan.zones.map((z) => ({
        tile: z.tile,
        covers: (x: number, y: number) =>
          x >= z.rect[0] &&
          x < z.rect[0] + z.rect[2] &&
          y >= z.rect[1] &&
          y < z.rect[1] + z.rect[3],
      })),
      { tile: plan.wall, covers: (x: number, y: number) => y < 2 && x > 0 && x < L.w - 1 },
      {
        tile: plan.ceiling,
        covers: (x: number, y: number) =>
          (x === 0 || x === L.w - 1 || y === L.h - 1) && !isDoor(x, y),
      },
    ],
    flat.map((p) => {
      const [, , w, h] = SCKR_OBJECTS[p.obj];
      return {
        obj: p.obj,
        x: Math.round((p.at[0] + p.foot[0] / 2) * 48 - w / 2),
        y: (p.at[1] + p.foot[1]) * 48 - h,
      };
    }),
  );
  room.zIndex = GROUND_Z;
  const out: Container[] = [room];
  for (const p of plan.pieces) {
    if (!p.solid) continue;
    const s = art.object(p.obj);
    s.position.set((p.at[0] + p.foot[0] / 2) * T, (p.at[1] + p.foot[1]) * T);
    s.zIndex = rowZ(p.at[1] + p.foot[1] - 1);
    // Named by its plan id, so the engine can find it (the station's train cars).
    s.label = `${PIECE_LABEL}${p.id}`;
    out.push(s);
  }
  for (const f of plan.frames) {
    const [x, y, w, h] = f.rect;
    // A frame: a dark panel the engine can put a picture in (see FRAME_LABEL).
    const frame = new Container({ label: `${FRAME_LABEL}${f.id}` });
    const g = new Graphics();
    g.rect(x * T, y * T, w * T, h * T).fill(0x10121c);
    g.rect(x * T + 1, y * T + 1, w * T - 2, h * T - 2).stroke({ width: 1, color: 0x3a4a66 });
    frame.addChild(g);
    // In front of whatever stands in its rows (the stage under the screen).
    frame.zIndex = rowZ(y + h - 1) + 0.5;
    out.push(frame);
  }
  return out;
}

/** How tall an arcade station's art stands, in world px (its sign floats above it). */
export function stationHeight(art: SckrArt | null, id: TownArcadeStationId): number | null {
  const piece = interiorPlan('arcade')?.pieces.find((p) => p.id === `station.${id}`);
  return art && piece ? art.objectHeight(piece.obj) : null;
}
