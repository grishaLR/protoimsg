import { describe, expect, it } from 'vitest';
import {
  TOWN_ARCADE_DOOR,
  TOWN_BUILDING_IDS,
  TOWN_SQUARE_LAYOUT as S,
  TOWN_TILE,
} from '@protoimsg/shared';
import { SCKR_SCALE } from './sckr';
import { SCKR_KIT, SCKR_OBJECTS } from './sckrAtlas';
import { SQUARE_FACADES, markings, unitWidth } from './sckrSquare';

describe('the square in the SCKR art', () => {
  it.each(TOWN_BUILDING_IDS)('fits %s to its rect', (id) => {
    const r = S.buildings[id];
    const f = SQUARE_FACADES[id];
    // Roof above, at least the shop floor below it.
    expect(f.roofRows).toBeGreaterThanOrEqual(1);
    expect(r.h - f.roofRows).toBeGreaterThanOrEqual(f.front ? 3 : 2);
    if (f.ground) {
      expect(f.ground.reduce((n, u) => n + unitWidth(u), 0)).toBe(r.w);
    } else {
      expect(f.front).toBeDefined();
      expect(r.w).toBeGreaterThanOrEqual(4);
    }
    for (const [obj, col] of f.rooftop ?? []) {
      expect(SCKR_OBJECTS[obj]).toBeDefined();
      expect(col).toBeLessThan(r.w);
      // Fits on the roof (taller ones would stick out past its back, so they're left off).
      expect(SCKR_OBJECTS[obj][3] * SCKR_SCALE).toBeLessThanOrEqual(f.roofRows * TOWN_TILE - 3);
    }
  });

  it('puts the arcade’s glass doors over its doorway', () => {
    const r = S.buildings.arcade;
    const ground = SQUARE_FACADES.arcade.ground ?? [];
    let col = 0;
    for (const u of ground) {
      if (u === 'sq.unit.2.6') {
        expect(r.x + col).toBe(TOWN_ARCADE_DOOR.x);
        expect(unitWidth(u)).toBe(TOWN_ARCADE_DOOR.w);
      }
      col += unitWidth(u);
    }
    expect(ground).toContain('sq.unit.2.6');
  });

  it('keeps the road markings on the square', () => {
    for (const m of markings()) {
      const [, , w, h] = SCKR_KIT[m.kit];
      expect(m.x).toBeGreaterThanOrEqual(0);
      expect(m.y).toBeGreaterThanOrEqual(0);
      expect(m.x + w).toBeLessThanOrEqual(S.w * 48);
      expect(m.y + h).toBeLessThanOrEqual(S.h * 48);
    }
  });
});
