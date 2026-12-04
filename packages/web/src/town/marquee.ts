import { Container, Graphics, Text } from 'pixi.js';
import { TOWN_SQUARE_LAYOUT, TOWN_TILE } from '@protoimsg/shared';
import type { TownBuildingId } from '@protoimsg/shared';
import { BUILDING_ART } from './city';

// The name board across the top of each building's front: a shop sign, or for the arcade
// and the theater a proper marquee, ringed with bulbs that chase.

const T = TOWN_TILE;
const PAD_X = 7;
/** Bulbs ring a marquee this far apart, in px. */
const BULB_GAP = 6;

interface MarqueeStyle {
  board: number;
  border: number;
  text: number;
  /** Two colours of bulbs that take turns lighting up. */
  bulbs?: readonly [number, number];
  /** A grand marquee: spans the front, bigger letters. */
  grand?: boolean;
}

const STYLES: Record<TownBuildingId, MarqueeStyle> = {
  arcade: {
    board: 0x1a0b2e,
    border: 0xff4fd8,
    text: 0x7ef9ff,
    bulbs: [0xffe066, 0xff4fd8],
    grand: true,
  },
  theater: {
    board: 0x7a1020,
    border: 0xffd25a,
    text: 0xfff3c4,
    bulbs: [0xfff0a8, 0xffb43c],
    grand: true,
  },
  townHall: { board: 0x26324a, border: 0xd9b45a, text: 0xf1d58a, grand: true },
  gallery: { board: 0xfafafa, border: 0x222222, text: 0x222222 },
  homeGoods: { board: 0x8a5a3c, border: 0x5a3a26, text: 0xfff1d6 },
  grocery: { board: 0x2f7d3a, border: 0xf4f4f4, text: 0xffffff },
  petStore: { board: 0x2c7fb8, border: 0xf4f4f4, text: 0xffffff },
  carDealer: { board: 0xc8102e, border: 0xf4f4f4, text: 0xffffff },
  mechanic: { board: 0x2b2b2b, border: 0xf2a900, text: 0xf2a900 },
  nursery: { board: 0x4f7942, border: 0xe8f5d0, text: 0xe8f5d0 },
};

export class Marquee {
  readonly node = new Container();
  private board = new Graphics();
  private bulbs: [Graphics, Graphics] | null = null;
  private label: Text;
  private lit = 0;

  constructor(
    readonly id: TownBuildingId,
    name: string,
    /** Rows of roof above the front (the board stands on its edge). */
    private roofRows: number = BUILDING_ART[id].roofRows,
  ) {
    const style = STYLES[id];
    this.label = new Text({
      text: '',
      style: {
        fontFamily: 'monospace',
        fontSize: style.grand ? 13 : 10,
        fontWeight: 'bold',
        fill: style.text,
        letterSpacing: 1,
      },
    });
    this.label.anchor.set(0.5);
    this.node.addChild(this.board);
    if (style.bulbs) {
      this.bulbs = [new Graphics(), new Graphics()];
      this.node.addChild(...this.bulbs);
    }
    this.node.addChild(this.label);
    this.node.eventMode = 'none';
    // Over the building, under anyone standing in front of it.
    const r = TOWN_SQUARE_LAYOUT.buildings[id];
    this.node.zIndex = (r.y + r.h) * T - 1 + 0.5;
    this.setName(name);
  }

  /** Put a (new) name on the board, refitting it to the building's front. */
  setName(name: string): void {
    const style = STYLES[this.id];
    const r = TOWN_SQUARE_LAYOUT.buildings[this.id];
    this.label.text = name;
    this.label.scale.set(1);
    const max = r.w * T - 6;
    const height = style.grand ? 24 : 18;
    // A long name (some languages) shrinks to fit rather than overhang.
    const fit = Math.min(1, (max - 2 * PAD_X) / Math.max(1, this.label.width));
    this.label.scale.set(fit);
    const snug = Math.round(this.label.width + 2 * PAD_X);
    // A grand marquee runs (nearly) the width of the front, whatever its name.
    const w = Math.min(max, style.grand ? Math.max(snug, r.w * T - 20) : snug);
    // Across the top of the front, standing on the roof's edge so the
    // windows below stay clear.
    const cx = (r.x + r.w / 2) * T;
    const eave = (r.y + this.roofRows) * T;
    const x = Math.round(cx - w / 2);
    const y = eave - height - 1;

    this.board.clear();
    this.board.rect(x - 1, y - 1, w + 2, height + 2).fill(style.border);
    this.board.rect(x + 1, y + 1, w - 2, height - 2).fill(style.board);
    this.label.position.set(cx, y + height / 2);

    if (this.bulbs && style.bulbs) {
      const [a, b] = this.bulbs;
      a.clear();
      b.clear();
      let i = 0;
      for (let bx = x + 2; bx <= x + w - 2; bx += BULB_GAP) {
        for (const by of [y, y + height]) {
          const g = i % 2 === 0 ? a : b;
          g.circle(bx, by, 1.5).fill(i % 2 === 0 ? style.bulbs[0] : style.bulbs[1]);
        }
        i++;
      }
      this.showBulbs();
    }
  }

  /** Step the chase: the other set of bulbs lights up. */
  chase(): void {
    this.lit = 1 - this.lit;
    this.showBulbs();
  }

  private showBulbs(): void {
    if (!this.bulbs) return;
    this.bulbs[0].alpha = this.lit === 0 ? 1 : 0.35;
    this.bulbs[1].alpha = this.lit === 1 ? 1 : 0.35;
  }
}
