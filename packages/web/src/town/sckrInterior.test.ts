import { describe, expect, it } from 'vitest';
import {
  TOWN_ARCADE_LAYOUT,
  TOWN_ARCADE_STATION_IDS,
  TOWN_INTERIOR_KINDS,
  TOWN_INTERIOR_LAYOUTS,
  TOWN_LAYOUTS,
  townArrival,
} from '@protoimsg/shared';
import { SCKR_OBJECTS } from './sckrAtlas';
import { interiorBlocks, interiorPlan } from './sckrInterior';
import { SCENE_MAPS } from './map';
import { POOL_CHALKBOARD } from './arcade';

const tile = (x: number, y: number) => `${String(x)},${String(y)}`;

describe('building interiors', () => {
  it.each(TOWN_INTERIOR_KINDS)('has a plan for %s that fits its room', (kind) => {
    const plan = interiorPlan(kind);
    const L = TOWN_INTERIOR_LAYOUTS[kind];
    expect(plan).not.toBeNull();
    expect(plan?.w).toBe(L.w);
    expect(plan?.h).toBe(L.h);
    for (const p of plan?.pieces ?? []) {
      expect(SCKR_OBJECTS[p.obj]).toBeDefined();
      expect(p.at[0]).toBeGreaterThanOrEqual(0);
      expect(p.at[0] + p.foot[0]).toBeLessThanOrEqual(L.w);
      expect(p.at[1] + p.foot[1]).toBeLessThanOrEqual(L.h);
    }
  });

  it.each(['theater', 'theaterHall'] as const)(
    'puts the %s’s drawn doors where the screening rooms’ doorways are',
    (kind) => {
      const drawn = interiorPlan(kind)?.doors ?? [];
      // Doors in the back wall (the lobby's opening onto the hallway is in its side wall).
      const backWall = TOWN_INTERIOR_LAYOUTS[kind].inner.filter((d) => d.y === 1);
      expect(drawn.map(({ x, y, w, to }) => ({ x, y, w, to }))).toEqual(
        backWall.map(({ x, y, w, to }) => ({ x, y, w, to })),
      );
      // A still (and its plaque) beside each one.
      const frames = interiorPlan(kind)?.frames.map((f) => f.id) ?? [];
      for (const d of backWall) expect(frames).toContain(d.to.replace('screen', 'thumb'));
    },
  );

  it('opens the lobby’s side wall onto the hallway, with room to arrive', () => {
    const d = TOWN_INTERIOR_LAYOUTS.theater.inner.find((q) => q.to === 'theaterHall');
    expect(d?.x).toBe(TOWN_INTERIOR_LAYOUTS.theater.w - 1);
    const map = SCENE_MAPS.theater;
    for (let dy = 0; dy < (d?.h ?? 0); dy++) {
      expect(map.isBlockedTile((d?.x ?? 0) - 1, (d?.y ?? 0) + dy)).toBe(false);
    }
  });

  it.each(TOWN_INTERIOR_KINDS)('keeps the way in and out of %s clear', (kind) => {
    const map = SCENE_MAPS[kind];
    const blocks = interiorBlocks(kind);
    for (const d of TOWN_LAYOUTS[kind].doorways) {
      for (let dx = 0; dx < d.w; dx++) expect(map.isBlockedTile(d.x + dx, d.y)).toBe(false);
    }
    // Wherever you arrive is open floor.
    for (const from of [null, ...TOWN_LAYOUTS[kind].doorways.map((d) => d.to)]) {
      const a = townArrival(kind, from);
      const tx = Math.floor(a.x / 32);
      const ty = Math.floor(a.y / 32);
      expect(blocks.has(tile(tx, ty)) || blocks.has(tile(tx - 1, ty))).toBe(false);
    }
  });
});

describe('the arcade in the SCKR art', () => {
  const plan = interiorPlan('arcade');
  const A = TOWN_ARCADE_LAYOUT;

  it.each(TOWN_ARCADE_STATION_IDS.filter((id) => id !== 'pool' && id !== 'darts'))(
    'stands %s on its station',
    (id) => {
      const piece = plan?.pieces.find((p) => p.id === `station.${id}`);
      const r = A.stations[id];
      expect(piece).toBeDefined();
      // Inside its station's tiles (some pieces are narrower than the station).
      expect(piece?.at[0]).toBeGreaterThanOrEqual(r.x);
      expect((piece?.at[0] ?? 0) + (piece?.foot[0] ?? 0)).toBeLessThanOrEqual(r.x + r.w);
      expect((piece?.at[1] ?? 0) + (piece?.foot[1] ?? 0)).toBe(r.y + r.h);
    },
  );

  it('leaves the pool table, its ring and the easel to the code that draws them', () => {
    const blocks = interiorBlocks('arcade');
    const pool = A.stations.pool;
    for (let x = pool.x - 1; x <= pool.x + pool.w; x++) {
      for (let y = pool.y - 1; y <= pool.y + pool.h; y++) {
        const easel =
          y === POOL_CHALKBOARD.y && x >= POOL_CHALKBOARD.x && x < POOL_CHALKBOARD.x + 2;
        if (!easel) expect(blocks.has(tile(x, y)), tile(x, y)).toBe(false);
      }
    }
    for (let dx = 0; dx < POOL_CHALKBOARD.w; dx++) {
      expect(blocks.has(tile(POOL_CHALKBOARD.x + dx, POOL_CHALKBOARD.y))).toBe(false);
    }
  });

  it('leaves the dartboard, and the floor all round it, clear too', () => {
    const blocks = interiorBlocks('arcade');
    const darts = A.stations.darts;
    expect(plan?.pieces.some((p) => p.id === 'station.darts')).toBe(false);
    for (let x = darts.x - 1; x <= darts.x + darts.w; x++) {
      for (let y = darts.y - 1; y <= darts.y + darts.h; y++) {
        expect(blocks.has(tile(x, y)), tile(x, y)).toBe(false);
      }
    }
  });
});
