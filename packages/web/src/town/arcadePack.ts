import { Rectangle, Sprite, Texture, TilingSprite } from 'pixi.js';
import { TOWN_TILE } from '@protoimsg/shared';

// The arcade's own art: "Arcade Game room" (16×16 top-down pixel art, bought
// by the project). One sheet, drawn at 2× so a pack tile is one town tile.

export const ARCADE_PACK_SHEET = '/assets/paid/arcade-room/arcade_room.png';

/** Pack px → world px. */
export const PACK_SCALE = TOWN_TILE / 16;

type Rect = readonly [x: number, y: number, w: number, h: number];

/** Where each piece is on the sheet, in its own (16-px) pixels. */
export const PACK = {
  // Standup cabinets: lit, idle, from behind — blue, black, orange.
  cabinetBlue: [16, 16, 16, 24],
  cabinetBlueIdle: [48, 16, 16, 24],
  cabinetBlack: [112, 16, 16, 24],
  cabinetBlackIdle: [144, 16, 16, 24],
  cabinetOrange: [208, 16, 16, 24],
  cabinetOrangeIdle: [240, 16, 16, 24],
  // Side-on cabinets, facing left / right.
  sideBlueL: [48, 55, 16, 25],
  sideBlueR: [80, 55, 16, 25],
  sideBlackL: [145, 56, 15, 24],
  sideBlackR: [176, 56, 15, 24],
  sideOrangeL: [241, 56, 14, 24],
  sideOrangeR: [273, 56, 14, 24],
  vending: [16, 96, 16, 24],
  gumball: [113, 103, 14, 25],
  trash: [146, 104, 12, 15],
  mat: [176, 96, 48, 16],
  door: [272, 120, 16, 24],
  // Counter, from the front: left end, middle, right end.
  counterL: [112, 184, 16, 16],
  counterM: [144, 184, 16, 16],
  counterR: [176, 184, 16, 16],
  // Posters.
  posterMushroom: [18, 138, 12, 12],
  posterChomper: [51, 139, 11, 11],
  posterPlumber: [83, 137, 11, 14],
  posterFighter: [16, 169, 16, 14],
  posterBomber: [50, 169, 11, 14],
  // Walls and floor: the back wall's top edge and face; the sides and front
  // with their trim on the room side; the corners; the floor tile.
  wallTop: [336, 16, 16, 16],
  wallFace: [336, 48, 16, 16],
  cornerTL: [304, 16, 16, 16],
  cornerTR: [368, 16, 16, 16],
  wallL: [304, 48, 16, 16],
  wallR: [368, 48, 16, 16],
  cornerBL: [304, 80, 16, 16],
  wallBottom: [336, 80, 16, 16],
  cornerBR: [368, 80, 16, 16],
  floor: [368, 112, 16, 16],
} as const satisfies Record<string, Rect>;

export type PackId = keyof typeof PACK;

/** The loaded pack: pieces as textures, made once and shared. */
export class ArcadePack {
  private frames = new Map<PackId, Texture>();
  private repeats = new Map<PackId, Texture>();

  constructor(
    private base: Texture,
    private image: HTMLImageElement,
  ) {}

  frame(id: PackId): Texture {
    let tex = this.frames.get(id);
    if (!tex) {
      const [x, y, w, h] = PACK[id];
      tex = new Texture({ source: this.base.source, frame: new Rectangle(x, y, w, h) });
      this.frames.set(id, tex);
    }
    return tex;
  }

  /** A piece at 2×, its top-left at (x, y) in world px. */
  sprite(id: PackId, x = 0, y = 0, flip = false): Sprite {
    const s = new Sprite(this.frame(id));
    s.scale.set(flip ? -PACK_SCALE : PACK_SCALE, PACK_SCALE);
    s.position.set(flip ? x + s.width : x, y);
    return s;
  }

  /** A piece repeated over a rectangle of tiles (the floor). */
  tiled(id: PackId, tx: number, ty: number, tw: number, th: number): TilingSprite {
    let tex = this.repeats.get(id);
    if (!tex) {
      const [x, y, w, h] = PACK[id];
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')?.drawImage(this.image, x, y, w, h, 0, 0, w, h);
      tex = Texture.from(canvas);
      tex.source.scaleMode = 'nearest';
      this.repeats.set(id, tex);
    }
    const t = new TilingSprite({ texture: tex, width: tw * TOWN_TILE, height: th * TOWN_TILE });
    t.tileScale.set(PACK_SCALE);
    t.position.set(tx * TOWN_TILE, ty * TOWN_TILE);
    return t;
  }

  destroy(): void {
    for (const t of this.frames.values()) t.destroy();
    for (const t of this.repeats.values()) t.destroy(true);
    this.frames.clear();
    this.repeats.clear();
  }
}
