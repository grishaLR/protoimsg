import { describe, expect, it } from 'vitest';
import { TOWN_BUILTINS, TOWN_HOUSE_STYLES } from '@protoimsg/shared';
import { SCKR_AUTOTILES, SCKR_KIT, SCKR_OBJECTS } from './sckrAtlas';
import { SCKR_PIECES, SCKR_SCALE, SCKR_ZOOM, floorQuarter, wallQuarter } from './sckr';

describe('SCKR art', () => {
  it('draws one art pixel as one screen pixel', () => {
    expect(SCKR_SCALE * SCKR_ZOOM).toBe(1);
  });

  it('puts floors together from the right quarters', () => {
    // Surrounded on all sides: the middle of the 2×2 frame.
    expect(floorQuarter(0, 0, true, true, true)).toEqual([2, 4]);
    expect(floorQuarter(1, 1, true, true, true)).toEqual([1, 3]);
    // An outer corner: the frame's corner.
    expect(floorQuarter(0, 0, false, false, false)).toEqual([0, 2]);
    expect(floorQuarter(1, 1, false, false, false)).toEqual([3, 5]);
    // A straight edge along the top.
    expect(floorQuarter(0, 0, true, false, false)).toEqual([2, 2]);
    // An inside corner comes from the top-right cell.
    expect(floorQuarter(0, 0, true, true, false)).toEqual([2, 0]);
    expect(floorQuarter(1, 1, true, true, false)).toEqual([3, 1]);
  });

  it('puts wall faces together from their 4×4 quarters', () => {
    // Along the wall, each tile repeats the block's left cell (a whole panel).
    expect(wallQuarter(0, 0, true, true)).toEqual([0, 2]);
    expect(wallQuarter(1, 0, true, true)).toEqual([1, 2]);
    // The ends keep their caps.
    expect(wallQuarter(0, 0, false, false)).toEqual([0, 0]);
    expect(wallQuarter(1, 1, false, false)).toEqual([3, 3]);
  });

  it('has every style’s floor, walls and path', () => {
    for (const style of TOWN_HOUSE_STYLES) {
      for (const kind of ['floor', 'wall', 'ceiling', 'path'] as const) {
        expect(SCKR_AUTOTILES, `${kind}.${style}`).toHaveProperty(`${kind}.${style}`);
      }
    }
  });

  it('only draws pieces that exist, from art that exists', () => {
    for (const [piece, art] of Object.entries(SCKR_PIECES)) {
      expect(TOWN_BUILTINS, piece).toHaveProperty(piece);
      expect(SCKR_OBJECTS, piece).toHaveProperty(art ?? '');
    }
  });

  it('cuts whole cells for the kits (road markings are cut to their paint)', () => {
    for (const [id, [, , w, h]] of Object.entries(SCKR_KIT)) {
      if (/^sq\.(line|zebra)/.test(id)) continue;
      expect(w % 48, id).toBe(0);
      expect(h % 48, id).toBe(0);
    }
  });
});
