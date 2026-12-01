import { describe, expect, it } from 'vitest';
import {
  TOWN_BUILDING_IDS,
  TOWN_SQUARE_LAYOUT,
  townArrival,
  townGateArrival,
} from '@protoimsg/shared';
import { BUILDING_ART, buildingFront, isPaved } from './city';
import { SCENE_MAPS } from './map';

const S = TOWN_SQUARE_LAYOUT;
const square = SCENE_MAPS.square;
const tile = (px: number) => Math.floor(px / 32);

describe('the square', () => {
  it('draws every building exactly over its tiles', () => {
    for (const id of TOWN_BUILDING_IDS) {
      const r = S.buildings[id];
      const { rows } = BUILDING_ART[id];
      expect(rows.length, id).toBe(r.h);
      for (const row of rows) expect(row.length, id).toBe(r.w);
    }
  });

  it('gives every building open sidewalk in front of its door', () => {
    for (const id of TOWN_BUILDING_IDS) {
      const front = buildingFront(id);
      expect(square.isBlockedTile(front.x, front.y), id).toBe(true);
      expect(square.isBlockedTile(front.x, front.y + 1), id).toBe(false);
      expect(isPaved(front.x, front.y + 1), id).toBe(true);
    }
  });

  it('keeps buildings off the streets and out of each other', () => {
    const seen = new Set<string>();
    for (const id of TOWN_BUILDING_IDS) {
      const r = S.buildings[id];
      for (let x = r.x; x < r.x + r.w; x++) {
        for (let y = r.y; y < r.y + r.h; y++) {
          const k = `${String(x)},${String(y)}`;
          expect(seen.has(k), `${id} overlaps at ${k}`).toBe(false);
          seen.add(k);
          for (const st of [...S.streets, ...S.avenues]) {
            const inside = x >= st.x && x < st.x + st.w && y >= st.y && y < st.y + st.h;
            expect(inside, `${id} on a road at ${k}`).toBe(false);
          }
        }
      }
    }
  });

  it('lands arrivals on open ground', () => {
    const spots = [
      townArrival('square', null),
      ...S.gateSlots.map((_, slot) => townGateArrival(slot)),
    ];
    for (const s of spots) expect(square.isBlockedTile(tile(s.x), tile(s.y))).toBe(false);
  });

  it('can walk from the gates to every building', () => {
    const start = townArrival('square', null);
    const reached = new Set<string>();
    const queue: Array<[number, number]> = [[tile(start.x), tile(start.y)]];
    while (queue.length > 0) {
      const next = queue.shift();
      if (!next) break;
      const [x, y] = next;
      const k = `${String(x)},${String(y)}`;
      if (reached.has(k) || square.isBlockedTile(x, y) || y <= S.fenceY) continue;
      reached.add(k);
      queue.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    for (const id of TOWN_BUILDING_IDS) {
      const front = buildingFront(id);
      expect(reached.has(`${String(front.x)},${String(front.y + 1)}`), id).toBe(true);
    }
  });
});
