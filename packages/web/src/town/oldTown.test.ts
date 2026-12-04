import { describe, expect, it } from 'vitest';
import {
  TOWN_OLD_TOWN_LAYOUT as O,
  TOWN_TILE,
  townArrival,
  townBoardingAt,
} from '@protoimsg/shared';
import { SCENE_MAPS } from './map';
import { OLD_TOWN_CATS, OLD_TOWN_PROPS } from './oldTown';

const map = SCENE_MAPS.oldTown;
const key = (x: number, y: number) => `${String(x)},${String(y)}`;

/** Every tile you can walk to from where the train lets you off. */
function reachable(): Set<string> {
  const off = townArrival('oldTown', 'station');
  const start: [number, number] = [Math.floor(off.x / TOWN_TILE), Math.floor(off.y / TOWN_TILE)];
  const seen = new Set<string>();
  const queue: [number, number][] = [start];
  while (queue.length > 0) {
    const next = queue.shift();
    if (!next) break;
    const [x, y] = next;
    if (seen.has(key(x, y)) || map.isBlockedTile(x, y)) continue;
    seen.add(key(x, y));
    queue.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  return seen;
}

describe('Old Town', () => {
  it('lets you off the train onto the open platform, by the yellow line', () => {
    const off = townArrival('oldTown', 'station');
    const tx = Math.floor(off.x / TOWN_TILE);
    const ty = Math.floor(off.y / TOWN_TILE);
    expect(map.isBlockedTile(tx, ty)).toBe(false);
    expect(townBoardingAt('oldTown', tx, ty - 1)).toBe(true);
  });

  it('can walk from the platform down the stairs, along the street, into the Green and out the far side', () => {
    const r = reachable();
    // Somewhere along the yellow line, the street, both gates, the paths, the south street.
    expect(r.has(key(O.boarding.x + 1, O.boarding.y))).toBe(true);
    expect(r.has(key(O.stairs.x, O.stairs.y))).toBe(true);
    expect(r.has(key(10, O.street.y))).toBe(true);
    for (const g of O.gates) expect(r.has(key(g.x, g.y))).toBe(true);
    expect(r.has(key(8, 20))).toBe(true);
    expect(r.has(key(40, 21))).toBe(true);
    expect(r.has(key(30, O.southStreet.y))).toBe(true);
  });

  it('keeps everyone off the track, out of the houses, and the stairs and gates open', () => {
    expect(map.isBlockedTile(20, 1)).toBe(true);
    for (const t of O.terraces) expect(map.isBlockedTile(t.x + 1, t.y + 1)).toBe(true);
    for (let dx = 0; dx < O.stairs.w; dx++)
      expect(map.isBlockedTile(O.stairs.x + dx, O.stairs.y)).toBe(false);
  });

  it('stands everything inside the map, and no two solid things on the same tile', () => {
    const solid = new Set<string>();
    for (const p of OLD_TOWN_PROPS) {
      expect(p.x >= 0 && p.y >= 0 && p.x + p.w <= O.w && p.y + p.h <= O.h, p.art).toBe(true);
      if (p.flat || p.through || p.art.startsWith('ot.house')) continue;
      for (let dx = 0; dx < p.w; dx++) {
        for (let dy = 0; dy < p.h; dy++) {
          const k = key(p.x + dx, p.y + dy);
          expect(solid.has(k), `${p.art} at ${k}`).toBe(false);
          solid.add(k);
        }
      }
    }
  });

  it('gives every cat somewhere open to wander', () => {
    for (const c of OLD_TOWN_CATS) {
      if ('lounger' in c) {
        // A sleeping cat lies on open ground.
        expect(map.isBlockedTile(c.at.x, c.at.y), c.lounger).toBe(false);
        continue;
      }
      let open = 0;
      for (let x = c.zone.x; x < c.zone.x + c.zone.w; x++) {
        for (let y = c.zone.y; y < c.zone.y + c.zone.h; y++) if (!map.isBlockedTile(x, y)) open++;
      }
      expect(open).toBeGreaterThan(10);
    }
  });
});
