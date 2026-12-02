import { describe, expect, it } from 'vitest';
import {
  TOWN_ARCADE_DOOR,
  TOWN_BUILDING_IDS,
  TOWN_LAYOUTS,
  TOWN_SHOP_DOORS,
  TOWN_SHOP_KINDS,
  TOWN_SQUARE_LAYOUT,
  townArrival,
  townGateArrival,
} from '@protoimsg/shared';
import {
  BUILDING_ART,
  GREENHOUSE,
  LOT_LAMPS,
  SQUARE_CARS,
  SQUARE_PROPS,
  SQUARE_TRAFFIC,
  buildingFront,
  isPaved,
} from './city';
import { carRect } from './cars';
import { SCENE_MAPS } from './map';

const S = TOWN_SQUARE_LAYOUT;
const square = SCENE_MAPS.square;
const tile = (px: number) => Math.floor(px / 32);

describe('the square', () => {
  it('drives its traffic on the roads, each lap in its own lane, clear of parked cars', () => {
    const key = (x: number, y: number) => `${String(x)},${String(y)}`;
    const road = (x: number, y: number) =>
      [...S.streets, ...S.avenues].some(
        (r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h,
      );
    const parked = new Set(
      SQUARE_CARS.flatMap((c) => {
        const r = carRect(c);
        return Array.from({ length: r.w * r.h }, (_, i) =>
          key(r.x + (i % r.w), r.y + Math.floor(i / r.w)),
        );
      }),
    );
    const lanes = new Set<string>();
    for (const loop of SQUARE_TRAFFIC) {
      const mine = new Set<string>();
      loop.corners.forEach(([x, y], i) => {
        const [nx, ny] = loop.corners[(i + 1) % loop.corners.length] ?? [x, y];
        // Straight runs only: corners share a row or a column.
        expect(x === nx || y === ny).toBe(true);
        const steps = Math.max(Math.abs(nx - x), Math.abs(ny - y));
        for (let k = 0; k <= steps; k++) {
          const tx = x + Math.sign(nx - x) * k;
          const ty = y + Math.sign(ny - y) * k;
          expect(road(tx, ty), key(tx, ty)).toBe(true);
          expect(parked.has(key(tx, ty)), key(tx, ty)).toBe(false);
          mine.add(key(tx, ty));
        }
      });
      for (const t of mine) {
        expect(lanes.has(t), `two laps share ${t}`).toBe(false);
        lanes.add(t);
      }
    }
  });

  it('parks every car clear of buildings, props, doorways, crosswalks and other cars', () => {
    const key = (x: number, y: number) => `${String(x)},${String(y)}`;
    const cells = (r: { x: number; y: number; w: number; h: number }) =>
      Array.from({ length: r.w * r.h }, (_, i) => key(r.x + (i % r.w), r.y + Math.floor(i / r.w)));
    const taken = new Set<string>();
    for (const r of Object.values(S.buildings)) for (const c of cells(r)) taken.add(c);
    for (const p of SQUARE_PROPS) for (const c of cells(p)) taken.add(c);
    for (const l of LOT_LAMPS) for (const c of cells(l)) taken.add(c);
    for (const d of TOWN_LAYOUTS.square.doorways) for (const c of cells(d)) taken.add(c);
    // Zebra crossings: beside each junction, where the gate paths cross Main Street, and just inside each avenue.
    for (const st of S.streets) {
      for (let y = st.y; y < st.y + st.h; y++) {
        for (const a of S.avenues) {
          taken.add(key(a.x - 1, y));
          taken.add(key(a.x + a.w, y));
        }
        if (st === S.streets[0])
          for (const p of S.paths) for (let x = p.x; x < p.x + p.w; x++) taken.add(key(x, y));
      }
    }
    for (const a of S.avenues) {
      for (let x = a.x; x < a.x + a.w; x++) {
        taken.add(key(x, a.y + 1));
        taken.add(key(x, a.y + a.h - 2));
      }
    }
    for (const car of SQUARE_CARS) {
      for (const c of cells(carRect(car))) {
        expect(taken.has(c), `${car.art} at ${c}`).toBe(false);
        taken.add(c);
      }
    }
  });

  it('draws every building exactly over its tiles', () => {
    for (const id of TOWN_BUILDING_IDS) {
      const r = S.buildings[id];
      const { rows } = BUILDING_ART[id];
      expect(rows.length, id).toBe(r.h);
      for (const row of rows) expect(row.length, id).toBe(r.w);
    }
  });

  it('opens every building but town hall onto the sidewalk', () => {
    const doors = [
      TOWN_ARCADE_DOOR,
      ...TOWN_SHOP_KINDS.filter((k) => k !== 'station').map((k) => TOWN_SHOP_DOORS[k]),
    ];
    for (const d of doors) {
      for (let dx = 0; dx < d.w; dx++) {
        expect(square.isBlockedTile(d.x + dx, d.y)).toBe(false);
        expect(square.isBlockedTile(d.x + dx, d.y + 1)).toBe(false);
        expect(isPaved(d.x + dx, d.y + 1)).toBe(true);
      }
    }
    // Town hall isn't open yet: its front is wall.
    const hall = buildingFront('townHall');
    expect(square.isBlockedTile(hall.x, hall.y)).toBe(true);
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

  it('goes down to Downtown Station from the sidewalk above its stairs', () => {
    const d = TOWN_SHOP_DOORS.station;
    for (let dx = 0; dx < d.w; dx++) {
      // The top step is the way in, the sidewalk above it is open, the stairs below aren't.
      expect(square.isBlockedTile(d.x + dx, d.y)).toBe(false);
      expect(square.isBlockedTile(d.x + dx, d.y - 1)).toBe(false);
      expect(isPaved(d.x + dx, d.y - 1)).toBe(true);
      expect(square.isBlockedTile(d.x + dx, d.y + 1)).toBe(true);
    }
    // Coming back up, you're on the sidewalk, not on the stairs.
    const up = townArrival('square', 'station');
    expect(tile(up.y)).toBe(d.y - 1);
  });

  it('puts the greenhouse’s doorway under its glass doors', () => {
    const d = TOWN_SHOP_DOORS.greenhouse;
    // The doors are the middle two of its four columns, on its bottom row.
    expect(d.x).toBe(GREENHOUSE.x + 1);
    expect(d.w).toBe(2);
    expect(d.y).toBe(GREENHOUSE.y + GREENHOUSE.h - 1);
  });
});
