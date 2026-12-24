import { describe, expect, it } from 'vitest';
import {
  TOWN_ARCADE_DOOR,
  TOWN_ARCADE_LAYOUT,
  TOWN_ARCADE_RESTROOM_DOOR,
  TOWN_ARCADE_STATION_IDS,
  TOWN_TILE,
  parseTownSceneId,
  townArrival,
  townDoorwayAtTile,
  townDoorwayTarget,
  townSceneId,
  townScenePublic,
} from '@protoimsg/shared';
import { ARCADE_DECOR, ARCADE_PLAYABLE, STATION_PACK, arcadeStationLabelled } from './arcade';
import { STATION_ART } from './arcadeArt';
import { PACK, PACK_SCALE } from './arcadePack';
import { SCENE_MAPS } from './map';
import { sceneSigns } from './structures';

const A = TOWN_ARCADE_LAYOUT;
const arcade = SCENE_MAPS.arcade;
const tile = (px: number) => Math.floor(px / 32);

describe('the arcade', () => {
  it('is a public scene with a plain id', () => {
    expect(townSceneId({ kind: 'arcade' })).toBe('arcade');
    expect(parseTownSceneId('arcade')).toEqual({ kind: 'arcade' });
    expect(parseTownSceneId('arcade:did:plc:abc')).toBeNull();
    expect(townScenePublic('arcade')).toBe(true);
    expect(townScenePublic('home')).toBe(false);
  });

  it('opens off the square and back out to it', () => {
    const inDoor = townDoorwayAtTile('square', TOWN_ARCADE_DOOR.x, TOWN_ARCADE_DOOR.y);
    expect(inDoor?.to).toBe('arcade');
    expect(inDoor && townDoorwayTarget({ kind: 'square' }, inDoor, [])).toEqual({
      kind: 'arcade',
    });
    const outDoor = townDoorwayAtTile('arcade', A.door.x, A.door.y);
    expect(outDoor && townDoorwayTarget({ kind: 'arcade' }, outDoor, [])).toEqual({
      kind: 'square',
    });
    // You come out on the sidewalk below its doors, not inside the building.
    const out = townArrival('square', 'arcade');
    expect(tile(out.y)).toBe(TOWN_ARCADE_DOOR.y + 1);
    expect(SCENE_MAPS.square.isBlockedTile(tile(out.x), tile(out.y))).toBe(false);
  });

  it('keeps every station and piece of furniture inside its walls', () => {
    for (const r of [...Object.values(A.stations), ...ARCADE_DECOR]) {
      expect(r.x).toBeGreaterThanOrEqual(1);
      expect(r.x + r.w).toBeLessThanOrEqual(A.w - 1);
      expect(r.y + r.h).toBeLessThanOrEqual(A.h - 1);
    }
  });

  it('draws each station no wider than its tiles, from the pack or by hand', () => {
    for (const id of TOWN_ARCADE_STATION_IDS) {
      const max = A.stations[id].w * 32;
      const p = STATION_ART[id];
      if (p) expect(p.w, id).toBeLessThanOrEqual(max);
      const pieces = STATION_PACK[id];
      if (pieces) {
        const w = pieces.reduce(
          (sum, piece) => sum + (piece ? PACK[piece][2] * PACK_SCALE : 32),
          0,
        );
        expect(w, id).toBeLessThanOrEqual(max);
      }
    }
  });

  it('stands no furniture on a station', () => {
    for (const id of TOWN_ARCADE_STATION_IDS) {
      const s = A.stations[id];
      for (const d of ARCADE_DECOR.filter((q) => !q.open)) {
        const apart = d.x + d.w <= s.x || s.x + s.w <= d.x || d.y + d.h <= s.y || s.y + s.h <= d.y;
        expect(apart, `${d.art} on ${id}`).toBe(true);
      }
    }
  });

  it('can walk from the door up to every station', () => {
    const start = townArrival('arcade', 'square');
    expect(arcade.isBlockedTile(tile(start.x), tile(start.y))).toBe(false);
    const reached = new Set<string>();
    const queue: Array<[number, number]> = [[tile(start.x), tile(start.y)]];
    while (queue.length > 0) {
      const next = queue.shift();
      if (!next) break;
      const [x, y] = next;
      const k = `${String(x)},${String(y)}`;
      if (reached.has(k) || arcade.isBlockedTile(x, y) || y >= A.h - 1) continue;
      reached.add(k);
      queue.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    for (const id of TOWN_ARCADE_STATION_IDS) {
      const r = A.stations[id];
      // Somewhere right beside it (in front, or either side) is open floor you can get to.
      const beside: Array<[number, number]> = [];
      for (let x = r.x - 1; x <= r.x + r.w; x++) beside.push([x, r.y + r.h]);
      for (let y = r.y; y < r.y + r.h; y++) beside.push([r.x - 1, y], [r.x + r.w, y]);
      expect(
        beside.some(([x, y]) => reached.has(`${String(x)},${String(y)}`)),
        id,
      ).toBe(true);
    }
    // And all the way round the dartboard, which stands out on the floor.
    const darts = A.stations.darts;
    for (let x = darts.x - 1; x <= darts.x + darts.w; x++) {
      for (let y = darts.y - 1; y <= darts.y + darts.h; y++) {
        const board = x >= darts.x && x < darts.x + darts.w && y === darts.y;
        const k = `${String(x)},${String(y)}`;
        if (!board) expect(reached.has(k), k).toBe(true);
      }
    }
  });
});

describe('the restrooms', () => {
  it('open off the arcade’s back wall: walk up to their door and in you go', () => {
    const d = TOWN_ARCADE_RESTROOM_DOOR;
    const arcade = SCENE_MAPS.arcade;
    expect(arcade.isBlockedTile(d.x, d.y)).toBe(false);
    expect(arcade.isBlockedTile(d.x, d.y + 1)).toBe(false);
    expect(townDoorwayAtTile('arcade', d.x, d.y)?.to).toBe('arcadeRestroom');
    // Back out: just below their door, facing the arcade.
    const back = townArrival('arcade', 'arcadeRestroom');
    expect(Math.floor(back.x / TOWN_TILE)).toBe(d.x);
    expect(Math.floor(back.y / TOWN_TILE)).toBe(d.y + 1);
  });
});

describe('the arcade’s labels', () => {
  it('label only what you can play or use (games not playable yet stay unlabelled)', () => {
    const ids = sceneSigns('arcade', [], false).map((s) => s.id);
    for (const id of ['pool', 'darts', 'hopper', 'restrooms', 'concessions', 'prizes']) {
      expect(ids).toContain(`station:${id}`);
    }
    // Hurdles where it's switched on (labelled exactly when it's playable).
    const hurdles = ARCADE_PLAYABLE.has('hurdles');
    expect(ids.includes('station:hurdles')).toBe(hurdles);
    for (const id of ['racer', 'claw', 'jukebox', 'airHockey']) {
      expect(ids).not.toContain(`station:${id}`);
    }
    expect(ids).not.toContain('station:skeeBall');
    expect(ids).not.toContain('station:basketball');
    // Every label is for something you can play or use.
    for (const id of TOWN_ARCADE_STATION_IDS) {
      expect(ids.includes(`station:${id}`)).toBe(arcadeStationLabelled(id));
    }
    expect([...ARCADE_PLAYABLE]).toEqual([
      'pool',
      'darts',
      'hopper',
      ...(hurdles ? ['hurdles'] : []),
    ]);
  });
});
