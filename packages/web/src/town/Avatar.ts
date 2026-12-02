import { Container, Graphics, Rectangle, Sprite, Text, Texture } from 'pixi.js';

export const FRAME = 48; // rpg.actor sprite sheet cell size
// Characters draw so one of their pixels is one screen pixel, whatever the
// world's zoom (2× in most of town, 1.5× in homes and yards).
const DEFAULT_ZOOM = 2;
const SPRITE_SCALE = 1 / DEFAULT_ZOOM;
/** On-world sprite height at the default zoom (see Avatar.spriteHeight for the current one). */
export const SPRITE_H = FRAME * SPRITE_SCALE;
const COLS = 3; // walk-cycle columns
const WALK_CYCLE = [1, 0, 2, 0] as const;
const WALK_FRAME_MS = 150;
const BUBBLE_MS = 6000;
const NEUTRAL_COL = 0; // idle pose
/**
 * Text renders at the world zoom (WorldEngine's SCALE): drawn at 1× and then
 * scaled up with the world, names and bubbles come out blurry.
 */
const TEXT_RESOLUTION = 2;
/** A bubble's bottom sits this far above the avatar's head (in screen pixels, before the zoom). */
const BUBBLE_GAP = 6;

export const DIR_FORWARD = 0;
export const DIR_LEFT = 1;
export const DIR_RIGHT = 2;
export const DIR_BACK = 3;

/** Slice a 3x4 rpg.actor sheet (one shared base texture) into [dir][frame]. */
export function buildFrames(base: Texture): Texture[][] {
  const frames: Texture[][] = [];
  for (let row = 0; row < 4; row++) {
    const rowFrames: Texture[] = [];
    for (let col = 0; col < COLS; col++) {
      rowFrames.push(
        new Texture({
          source: base.source,
          frame: new Rectangle(col * FRAME, row * FRAME, FRAME, FRAME),
        }),
      );
    }
    frames.push(rowFrames);
  }
  return frames;
}

function makeBubble(text: string, wrap: number): Container {
  const c = new Container();
  const label = new Text({
    text,
    style: {
      fontFamily: 'sans-serif',
      fontSize: 11,
      fill: 0x1a1726,
      align: 'center',
      wordWrap: true,
      wordWrapWidth: wrap,
    },
    resolution: TEXT_RESOLUTION,
  });
  label.anchor.set(0.5, 0.5);
  const w = Math.ceil(label.width) + 12;
  const h = Math.ceil(label.height) + 8;
  const bg = new Graphics()
    .roundRect(-w / 2, -h, w, h, 5)
    .fill(0xffffff)
    .moveTo(-4, 0)
    .lineTo(4, 0)
    .lineTo(0, 5)
    .fill(0xffffff);
  label.position.set(0, -h / 2);
  c.addChild(bg, label);
  return c;
}

/**
 * A walking character in the town — the local player or a remote peer.
 * Owns a Pixi container holding the sprite, a name label, and an optional
 * transient chat bubble.
 */
export class Avatar {
  readonly container = new Container();
  private sprite = new Sprite();
  private fallbackSprite: Sprite | null = null;
  private label: Text;
  private frames: Texture[][] = [];
  private bubble: Container | null = null;
  /** Where bubbles are drawn: a layer over the whole world, if given. */
  private bubbleLayer: Container | null = null;
  private bubbleExpiry = 0;
  private animStep = 0;
  private animMs = 0;
  private moving = false;
  private destroyed = false;
  dir = DIR_FORWARD;
  /** The world's zoom: sprites keep one art pixel to one screen pixel, text keeps its size. */
  private zoom = DEFAULT_ZOOM;

  constructor(name: string) {
    this.sprite.anchor.set(0.5, 1);
    this.sprite.scale.set(SPRITE_SCALE);
    this.container.addChild(this.sprite);
    this.label = new Text({
      text: name,
      style: {
        fontFamily: 'monospace',
        fontSize: 9,
        fill: 0xffffff,
        align: 'center',
        stroke: { color: 0x1a1726, width: 3 },
      },
      resolution: TEXT_RESOLUTION,
    });
    this.label.anchor.set(0.5, 0);
    this.label.y = 3;
    this.container.addChild(this.label);
  }

  /**
   * Draw speech bubbles on `layer` (above the world), not inside this
   * avatar: otherwise whatever stands in front of them — a tree, the well —
   * covers what they say.
   */
  setBubbleLayer(layer: Container): void {
    this.bubbleLayer = layer;
  }

  /**
   * Follow the world's zoom. The sprite stays pixel for pixel on screen and
   * the name and bubbles stay the same size to read; only the world scales.
   */
  setZoom(zoom: number): void {
    if (this.destroyed || zoom === this.zoom) return;
    this.zoom = zoom;
    this.sprite.scale.set(1 / zoom);
    const text = DEFAULT_ZOOM / zoom;
    this.label.scale.set(text);
    this.label.y = 3 * text;
    if (this.bubble) this.bubble.scale.set(text);
    if (this.fallbackSprite) {
      this.fallbackSprite.scale.set(text);
      this.fallbackSprite.position.set(0, -this.spriteHeight / 2);
    }
    this.placeBubble();
  }

  /** How tall the sprite stands in world pixels, at the current zoom. */
  get spriteHeight(): number {
    return FRAME / this.zoom;
  }

  setName(name: string): void {
    if (this.destroyed) return;
    this.label.text = name;
  }

  setFrames(frames: Texture[][]): void {
    if (this.destroyed) return;
    this.frames = frames;
    // Don't call setSize — the 48×48 frame textures render via the fixed
    // SPRITE_SCALE set in the constructor. Calling setSize before applyFrame
    // would compute a huge scale against the empty default texture and the
    // sprite would explode in size.
    this.applyFrame();
    // Real sprite is in — retire the portal placeholder.
    if (this.fallbackSprite) {
      this.container.removeChild(this.fallbackSprite);
      this.fallbackSprite.destroy();
      this.fallbackSprite = null;
    }
  }

  /** Show a procedural spinning portal while the real rpg.actor sprite loads. */
  setFallbackTexture(tex: Texture): void {
    if (this.destroyed || this.frames.length > 0) return;
    if (this.fallbackSprite) {
      this.fallbackSprite.texture = tex;
      return;
    }
    const s = new Sprite(tex);
    s.anchor.set(0.5, 0.5);
    s.position.set(0, -this.spriteHeight / 2);
    s.scale.set(DEFAULT_ZOOM / this.zoom); // 16-px source, nearest-neighbor — matches the sprite
    this.fallbackSprite = s;
    this.container.addChild(s);
  }

  private applyFrame(): void {
    const row = this.frames[this.dir];
    if (!row) return;
    const col = this.moving ? (WALK_CYCLE[this.animStep] ?? NEUTRAL_COL) : NEUTRAL_COL;
    const tex = row[col];
    if (tex) this.sprite.texture = tex;
  }

  /** Advance walk animation and expire the chat bubble. */
  /** `pace` speeds the walk cycle up (sprinting legs move faster). */
  tick(dtMs: number, moving: boolean, pace = 1): void {
    if (this.destroyed) return;
    if (this.fallbackSprite) this.fallbackSprite.rotation += dtMs * 0.002;
    this.moving = moving;
    if (moving) {
      this.animMs += dtMs * pace;
      if (this.animMs >= WALK_FRAME_MS) {
        this.animMs = 0;
        this.animStep = (this.animStep + 1) % WALK_CYCLE.length;
      }
    } else {
      this.animStep = 0;
      this.animMs = 0;
    }
    this.applyFrame();

    if (this.bubble && performance.now() > this.bubbleExpiry) this.clearBubble();
  }

  setPosition(x: number, y: number): void {
    if (this.destroyed) return;
    this.container.position.set(x, y);
    this.container.zIndex = y;
    this.placeBubble();
  }

  /** On the bubble layer, the bubble follows the avatar by hand. */
  private placeBubble(): void {
    if (!this.bubble) return;
    const y = -this.spriteHeight - BUBBLE_GAP * (DEFAULT_ZOOM / this.zoom);
    if (this.bubbleLayer) {
      this.bubble.position.set(this.container.x, this.container.y + y);
    } else this.bubble.position.set(0, y);
  }

  private clearBubble(): void {
    if (!this.bubble) return;
    this.bubble.removeFromParent();
    this.bubble.destroy({ children: true });
    this.bubble = null;
  }

  /** Say something: `ms` how long it stays up, `wrap` how wide it gets. */
  showBubble(text: string, ms = BUBBLE_MS, wrap = 150): void {
    if (this.destroyed) return;
    this.clearBubble();
    const bubble = makeBubble(text, wrap);
    bubble.scale.set(DEFAULT_ZOOM / this.zoom);
    // A layer that's gone (the scene was rebuilt) falls back to the avatar.
    if (this.bubbleLayer?.destroyed) this.bubbleLayer = null;
    (this.bubbleLayer ?? this.container).addChild(bubble);
    this.bubble = bubble;
    this.placeBubble();
    this.bubbleExpiry = performance.now() + ms;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearBubble();
    this.container.destroy({ children: true });
  }
}
