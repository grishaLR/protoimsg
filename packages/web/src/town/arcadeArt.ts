// Pixel art for the arcade, drawn into canvases at the OpenPixels sheet's
// scale (1 art px = 1 world px): the cabinets, game tables, machines and
// carpet the sheet doesn't have. Placeholders until real art arrives — each
// piece is one function, so swapping one for a sprite is a one-line change.

import type { TownArcadeStationId } from '@protoimsg/shared';
import type { ArcadePaintedDecor } from './arcade';

type Ctx = CanvasRenderingContext2D;

export interface Painting {
  w: number;
  h: number;
  draw: (ctx: Ctx) => void;
}

const OUT = '#1d1a26';

function r(ctx: Ctx, x: number, y: number, w: number, h: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

/** A filled pixel circle (no anti-aliasing), centre and radius in px. */
function disc(ctx: Ctx, cx: number, cy: number, rad: number, color: string): void {
  ctx.fillStyle = color;
  for (let dy = -rad; dy <= rad; dy++) {
    const half = Math.floor(Math.sqrt(rad * rad - dy * dy) + 0.35);
    ctx.fillRect(Math.round(cx - half), Math.round(cy + dy), half * 2 + 1, 1);
  }
}

/** A one-pixel line, stepped. */
function line(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, color: string): void {
  ctx.fillStyle = color;
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let i = 0; i <= n; i++) {
    ctx.fillRect(Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), 1, 1);
  }
}

/** An outlined box: a dark rim, then the fill. */
function box(ctx: Ctx, x: number, y: number, w: number, h: number, fill: string): void {
  r(ctx, x, y, w, h, OUT);
  r(ctx, x + 1, y + 1, w - 2, h - 2, fill);
}

// ── Cabinets ────────────────────────────────────────────────────────────

interface CabinetColors {
  body: string;
  light: string;
  dark: string;
  marquee: string;
  marqueeInk: string;
}

/** A standup cabinet, 32×60: marquee, screen, controls, coin door. */
function cabinet(c: CabinetColors, screen: (ctx: Ctx) => void): Painting {
  return {
    w: 32,
    h: 60,
    draw: (ctx) => {
      box(ctx, 2, 7, 28, 51, c.body);
      r(ctx, 3, 8, 2, 49, c.light);
      r(ctx, 27, 8, 2, 49, c.dark);
      // Marquee, lit.
      box(ctx, 1, 0, 30, 10, c.marquee);
      r(ctx, 2, 1, 28, 1, '#ffffff88');
      for (let x = 5; x < 27; x += 3) r(ctx, x, 4, 2, 3, c.marqueeInk);
      // Screen in its bezel.
      r(ctx, 5, 11, 22, 19, '#111018');
      ctx.save();
      ctx.beginPath();
      ctx.rect(7, 13, 18, 15);
      ctx.clip();
      ctx.translate(7, 13);
      screen(ctx);
      ctx.restore();
      r(ctx, 7, 13, 18, 1, '#ffffff55');
      // Control panel: stick and two buttons.
      r(ctx, 3, 31, 26, 7, c.dark);
      r(ctx, 3, 31, 26, 1, c.light);
      r(ctx, 8, 31, 2, 4, '#222');
      disc(ctx, 9, 31, 2, '#e8413b');
      disc(ctx, 18, 35, 1, '#ffd23f');
      disc(ctx, 23, 35, 1, '#3fa9ff');
      // Kick panel and coin door.
      r(ctx, 5, 40, 22, 16, c.dark);
      r(ctx, 12, 44, 8, 9, '#2b2b33');
      r(ctx, 14, 46, 1, 3, '#ff9f1c');
      r(ctx, 17, 46, 1, 3, '#ff9f1c');
      r(ctx, 2, 57, 28, 3, OUT);
    },
  };
}

/** Hopper's attract screen: sky, platforms, the hopper mid-jump. */
function hopperScreen(ctx: Ctx): void {
  r(ctx, 0, 0, 18, 15, '#5ec8ff');
  disc(ctx, 14, 3, 2, '#ffe066');
  r(ctx, 1, 12, 7, 2, '#2fbf4f');
  r(ctx, 10, 8, 7, 2, '#2fbf4f');
  r(ctx, 0, 14, 18, 1, '#1f7a34');
  disc(ctx, 8, 7, 2, '#4cd964');
  r(ctx, 7, 6, 1, 1, '#111');
  r(ctx, 9, 6, 1, 1, '#111');
}

/** Hurdles' attract screen: a track, a hurdle, the runner. */
function hurdlesScreen(ctx: Ctx): void {
  r(ctx, 0, 0, 18, 6, '#8fd3ff');
  r(ctx, 0, 6, 18, 9, '#c0542f');
  r(ctx, 0, 9, 18, 1, '#f3e2d4');
  r(ctx, 0, 13, 18, 1, '#f3e2d4');
  r(ctx, 12, 7, 1, 4, '#ffffff');
  r(ctx, 15, 7, 1, 4, '#ffffff');
  r(ctx, 12, 7, 4, 1, '#ff3b3b');
  r(ctx, 5, 5, 3, 4, '#ffd23f');
  disc(ctx, 6, 4, 1, '#f1c27d');
  r(ctx, 4, 9, 1, 2, '#333');
  r(ctx, 8, 9, 1, 2, '#333');
}

/** Two seats side by side: the drag race cabinet, 64×56. */
const RACER: Painting = {
  w: 64,
  h: 56,
  draw: (ctx) => {
    box(ctx, 1, 6, 62, 34, '#273b8f');
    r(ctx, 2, 7, 60, 1, '#4a63c9');
    // Chequered marquee.
    box(ctx, 0, 0, 64, 8, '#f4f4f4');
    for (let x = 1; x < 63; x += 4) {
      r(ctx, x, 1, 2, 3, OUT);
      r(ctx, x + 2, 4, 2, 3, OUT);
    }
    for (const sx of [5, 35]) {
      // Screen: a road running off to the horizon.
      r(ctx, sx, 10, 24, 16, '#111018');
      r(ctx, sx + 2, 12, 20, 6, '#ff9a5c');
      r(ctx, sx + 2, 18, 20, 6, '#3b8c3b');
      for (let i = 0; i < 6; i++) r(ctx, sx + 11 - i, 18 + i, 2 + i * 2, 1, '#555');
      r(ctx, sx + 11, 19, 2, 1, '#fff');
      r(ctx, sx + 11, 22, 2, 1, '#fff');
      // Wheel.
      disc(ctx, sx + 12, 32, 5, OUT);
      disc(ctx, sx + 12, 32, 3, '#3a3a44');
      r(ctx, sx + 9, 32, 7, 1, OUT);
      // Seat back, facing you.
      box(ctx, sx + 1, 40, 22, 16, '#c8102e');
      r(ctx, sx + 4, 43, 16, 2, '#e8413b');
    }
  },
};

/** A claw machine, 32×62: prizes behind glass, the claw above them. */
const CLAW: Painting = {
  w: 32,
  h: 62,
  draw: (ctx) => {
    box(ctx, 2, 0, 28, 8, '#ffd23f');
    for (let x = 5; x < 27; x += 4) disc(ctx, x, 4, 1, '#e8413b');
    box(ctx, 3, 8, 26, 32, '#cfefff');
    r(ctx, 4, 9, 24, 30, '#bfe6fb');
    r(ctx, 5, 10, 2, 26, '#ffffffaa');
    // Plush prizes heaped at the bottom.
    const plush = ['#ff7eb6', '#7ee0ff', '#ffe066', '#a78bfa', '#7ef29a', '#ff9f5c'];
    plush.forEach((color, i) => {
      disc(ctx, 8 + (i % 3) * 8, 34 - Math.floor(i / 3) * 5, 3, color);
    });
    // The claw on its cable.
    r(ctx, 16, 9, 1, 9, '#555');
    r(ctx, 13, 18, 7, 2, '#777');
    r(ctx, 13, 20, 1, 3, '#777');
    r(ctx, 19, 20, 1, 3, '#777');
    box(ctx, 2, 40, 28, 20, '#ff5fa2');
    r(ctx, 3, 41, 26, 1, '#ff9cc6');
    r(ctx, 19, 44, 8, 8, '#2b2b33');
    disc(ctx, 9, 46, 2, '#e8413b');
    r(ctx, 2, 59, 28, 3, OUT);
  },
};

/** A jukebox, 32×52: a rainbow arch, records, a grille. */
const JUKEBOX: Painting = {
  w: 32,
  h: 52,
  draw: (ctx) => {
    disc(ctx, 16, 14, 14, OUT);
    r(ctx, 2, 14, 28, 36, OUT);
    const bands = ['#ff4fd8', '#ffd23f', '#3ff0ff'];
    bands.forEach((color, i) => {
      disc(ctx, 16, 14, 13 - i * 2, color);
    });
    disc(ctx, 16, 14, 7, '#3a2a55');
    r(ctx, 3, 14, 26, 35, '#7a3b1a');
    r(ctx, 3, 14, 2, 35, '#ff4fd8');
    r(ctx, 27, 14, 2, 35, '#3ff0ff');
    // Record window.
    r(ctx, 7, 16, 18, 10, '#cfefff');
    disc(ctx, 16, 21, 3, '#222');
    disc(ctx, 16, 21, 1, '#e8413b');
    // Grille.
    for (let y = 30; y < 44; y += 3) r(ctx, 7, y, 18, 1, '#ffd23f');
    r(ctx, 2, 49, 28, 3, OUT);
  },
};

// ── Game tables ─────────────────────────────────────────────────────────

/** Legs and a front skirt under a tabletop `w` wide, its top ending at `top`. */
function tableBase(ctx: Ctx, w: number, top: number, skirt: string, legs: string): void {
  r(ctx, 1, top, w - 2, 7, OUT);
  r(ctx, 2, top, w - 4, 6, skirt);
  r(ctx, 5, top + 7, 5, 5, legs);
  r(ctx, w - 10, top + 7, 5, 5, legs);
}

/** A pool table, 128×72: felt, rails, pockets, the rack and the cue ball. */
const POOL: Painting = {
  w: 128,
  h: 72,
  draw: (ctx) => {
    box(ctx, 0, 0, 128, 62, '#6b3f22');
    r(ctx, 2, 2, 124, 2, '#8a5530');
    r(ctx, 8, 8, 112, 46, '#1f8a4c');
    r(ctx, 8, 8, 112, 2, '#17703c');
    for (const [x, y] of [
      [8, 8],
      [64, 7],
      [120, 8],
      [8, 54],
      [64, 55],
      [120, 54],
    ] as const) {
      disc(ctx, x, y, 4, '#111');
    }
    for (let x = 22; x < 110; x += 14) {
      if (Math.abs(x - 64) > 6) {
        r(ctx, x, 3, 2, 2, '#e8d9a8');
        r(ctx, x, 57, 2, 2, '#e8d9a8');
      }
    }
    // The rack: fifteen balls in a triangle, pointing at the cue ball.
    const colors = ['#ffd23f', '#3a7bd5', '#e8413b', '#7a3bbf', '#ff8a1c', '#2fbf4f', '#8b1a1a'];
    let n = 0;
    for (let col = 0; col < 5; col++) {
      for (let row = 0; row <= col; row++) {
        const color = n === 4 ? '#111' : (colors[n % colors.length] ?? '#fff');
        disc(ctx, 84 + col * 5, 31 - col * 2.5 + row * 5, 2, color);
        n++;
      }
    }
    disc(ctx, 38, 31, 2, '#ffffff');
    line(ctx, 12, 46, 34, 33, '#d9b07a');
    line(ctx, 12, 47, 34, 34, '#a87a44');
    r(ctx, 33, 33, 2, 2, '#3a7bd5');
    tableBase(ctx, 128, 61, '#4a2a15', '#3a2010');
  },
};

/** A dartboard in its wooden cabinet, 64×56: doors open, standing on two feet. */
const DARTS: Painting = {
  w: 64,
  h: 56,
  draw: (ctx) => {
    // Feet, and the rail between them.
    r(ctx, 17, 44, 5, 12, OUT);
    r(ctx, 18, 44, 3, 11, '#4a2a15');
    r(ctx, 42, 44, 5, 12, OUT);
    r(ctx, 43, 44, 3, 11, '#4a2a15');
    r(ctx, 22, 49, 20, 2, '#3a2010');
    // The doors, folded back either side: a slate for the scores on each.
    for (const x of [0, 53]) {
      box(ctx, x, 2, 11, 42, '#6b3f22');
      r(ctx, x + 1, 3, 9, 1, '#8a5530');
      r(ctx, x + 2, 6, 7, 26, '#2f4a3a');
      for (let y = 9; y < 30; y += 5) r(ctx, x + 3, y, 4, 1, '#c9d6cc');
    }
    // Darts waiting in the left door, points down.
    for (const x of [3, 7]) {
      r(ctx, x - 1, 34, 3, 2, '#e8413b');
      r(ctx, x, 36, 1, 5, '#c9ced8');
    }
    // The backing.
    box(ctx, 10, 0, 44, 46, '#6b3f22');
    r(ctx, 11, 1, 42, 1, '#8a5530');
    r(ctx, 11, 43, 42, 2, '#4a2a15');
    // The board: the black surround, then the beds in twenty wedges.
    disc(ctx, 32, 22, 20, '#111');
    for (let dy = -17; dy <= 17; dy++) {
      for (let dx = -17; dx <= 17; dx++) {
        const d = Math.hypot(dx, dy);
        if (d > 17.4) continue;
        // Wedge 0 (the 20) is centred straight up.
        const wedge = Math.round((Math.atan2(dx, -dy) / (Math.PI * 2)) * 20 + 20) % 20;
        const ring = d > 15.4 || (d > 8.6 && d <= 10.4);
        const dark = wedge % 2 === 0;
        const bed = dark ? '#1d1a26' : '#efe2c0';
        const color = ring ? (dark ? '#e8413b' : '#2f9e44') : bed;
        r(ctx, 32 + dx, 22 + dy, 1, 1, color);
      }
    }
    disc(ctx, 32, 22, 2, '#2f9e44');
    r(ctx, 31, 21, 3, 3, '#e8413b');
    // One in the treble 20.
    r(ctx, 32, 12, 1, 2, '#c9ced8');
    r(ctx, 33, 10, 2, 2, '#3a7bd5');
  },
};

/** An air hockey table, 96×68: ice, goals, mallets and the puck. */
const AIR_HOCKEY: Painting = {
  w: 96,
  h: 68,
  draw: (ctx) => {
    box(ctx, 0, 0, 96, 58, '#c9ced8');
    r(ctx, 5, 5, 86, 48, '#e8f4ff');
    for (let y = 8; y < 52; y += 4) {
      for (let x = 8; x < 90; x += 4) r(ctx, x, y, 1, 1, '#b7d3ee');
    }
    r(ctx, 48, 5, 1, 48, '#e04848');
    for (let a = 0; a < 40; a++) {
      const t = (a / 40) * Math.PI * 2;
      r(ctx, Math.round(48 + Math.cos(t) * 8), Math.round(29 + Math.sin(t) * 8), 1, 1, '#e04848');
    }
    r(ctx, 1, 21, 4, 16, '#222');
    r(ctx, 91, 21, 4, 16, '#222');
    disc(ctx, 22, 29, 5, '#b02a2a');
    disc(ctx, 22, 29, 3, '#e8413b');
    disc(ctx, 74, 29, 5, '#25559e');
    disc(ctx, 74, 29, 3, '#3a7bd5');
    disc(ctx, 55, 25, 3, '#222');
    tableBase(ctx, 96, 57, '#203a7a', '#2b2b33');
    for (let x = 8; x < 90; x += 10) r(ctx, x, 60, 1, 1, '#ffd23f');
  },
};

/** A ping pong table, 96×68: lines, the net across the middle, two paddles. */
const PING_PONG: Painting = {
  w: 96,
  h: 68,
  draw: (ctx) => {
    box(ctx, 0, 2, 96, 56, '#1f5fa8');
    r(ctx, 3, 5, 90, 1, '#ffffff');
    r(ctx, 3, 54, 90, 1, '#ffffff');
    r(ctx, 3, 5, 1, 50, '#ffffff');
    r(ctx, 92, 5, 1, 50, '#ffffff');
    r(ctx, 3, 29, 90, 1, '#ffffffaa');
    // The net, with its posts standing proud of the table.
    r(ctx, 47, 0, 2, 60, '#f4f4f4');
    for (let y = 2; y < 58; y += 2) r(ctx, 47, y, 2, 1, '#c9ced8');
    r(ctx, 46, 0, 4, 3, '#2b2b33');
    r(ctx, 46, 57, 4, 3, '#2b2b33');
    disc(ctx, 22, 40, 4, '#e8413b');
    r(ctx, 25, 43, 5, 2, '#8a5530');
    disc(ctx, 72, 18, 4, '#2b2b33');
    r(ctx, 64, 15, 5, 2, '#8a5530');
    disc(ctx, 60, 33, 1, '#ffffff');
    tableBase(ctx, 96, 57, '#16427a', '#2b2b33');
  },
};

/** A foosball table, 96×68: the pitch, eight rods of players, handles out the sides. */
const FOOSBALL: Painting = {
  w: 96,
  h: 68,
  draw: (ctx) => {
    box(ctx, 0, 5, 96, 52, '#6b3f22');
    r(ctx, 5, 10, 86, 42, '#2f9e44');
    r(ctx, 48, 10, 1, 42, '#e8f8ec');
    for (let a = 0; a < 32; a++) {
      const t = (a / 32) * Math.PI * 2;
      r(ctx, Math.round(48 + Math.cos(t) * 6), Math.round(31 + Math.sin(t) * 6), 1, 1, '#e8f8ec');
    }
    r(ctx, 5, 22, 6, 18, '#e8f8ec');
    r(ctx, 6, 23, 5, 16, '#2f9e44');
    r(ctx, 85, 22, 6, 18, '#e8f8ec');
    r(ctx, 85, 23, 5, 16, '#2f9e44');
    r(ctx, 1, 25, 4, 12, '#111');
    r(ctx, 91, 25, 4, 12, '#111');
    // Rods: goalie, defence, midfield, attack — red and blue in turn.
    const men = [1, 2, 5, 3, 3, 5, 2, 1];
    men.forEach((count, i) => {
      const x = 12 + i * 10;
      const red = i === 0 || i === 1 || i === 3 || i === 5;
      r(ctx, x, 0, 1, 62, '#c9ced8');
      r(ctx, x - 1, 0, 3, 4, '#111');
      r(ctx, x - 1, 58, 3, 4, '#111');
      for (let k = 0; k < count; k++) {
        const y = 31 + (k - (count - 1) / 2) * (count > 3 ? 8 : 12);
        r(ctx, x - 2, Math.round(y) - 2, 5, 4, red ? '#e8413b' : '#3a7bd5');
      }
    });
    disc(ctx, 52, 34, 1, '#ffffff');
    tableBase(ctx, 96, 56, '#4a2a15', '#3a2010');
  },
};

// ── Counters and machines ───────────────────────────────────────────────

/** The concessions counter, 224×40: candy-stripe front, register and treats on top. */
const COUNTER: Painting = {
  w: 224,
  h: 40,
  draw: (ctx) => {
    box(ctx, 0, 0, 224, 14, '#efe6d8');
    r(ctx, 1, 12, 222, 1, '#c9bfae');
    box(ctx, 0, 13, 224, 27, '#f4f4f4');
    for (let x = 2; x < 222; x += 8) r(ctx, x, 14, 4, 25, '#e8413b');
    r(ctx, 1, 14, 222, 2, '#c9ced8');
    r(ctx, 1, 36, 222, 3, '#8a8f99');
    // Register.
    box(ctx, 186, -2, 26, 13, '#3a3a44');
    r(ctx, 189, 0, 12, 4, '#7ef29a');
    for (let x = 189; x < 209; x += 4) r(ctx, x, 6, 2, 2, '#c9ced8');
    // Popcorn boxes and a stack of cups.
    for (const x of [16, 28, 40]) {
      r(ctx, x, 2, 8, 9, '#f4f4f4');
      r(ctx, x + 2, 2, 2, 9, '#e8413b');
      r(ctx, x + 5, 2, 2, 9, '#e8413b');
      r(ctx, x, 0, 8, 3, '#ffe9a0');
    }
    for (let i = 0; i < 4; i++) r(ctx, 60, 8 - i * 2, 7, 2, i % 2 ? '#3fa9ff' : '#ffffff');
    box(ctx, 120, 2, 12, 9, '#c9ced8');
    r(ctx, 123, 3, 6, 2, '#ffffff');
  },
};

/** The prize counter, 96×40: plush prizes on glass shelves. */
const PRIZES: Painting = {
  w: 96,
  h: 40,
  draw: (ctx) => {
    box(ctx, 0, 0, 96, 40, '#c9ced8');
    r(ctx, 3, 3, 90, 30, '#d9f1ff');
    r(ctx, 3, 18, 90, 1, '#9fb8c8');
    const plush = ['#ff7eb6', '#7ee0ff', '#ffe066', '#a78bfa', '#7ef29a', '#ff9f5c', '#f4f4f4'];
    for (let i = 0; i < 9; i++) {
      const color = plush[i % plush.length] ?? '#fff';
      disc(ctx, 10 + i * 10, 12, 3, color);
      r(ctx, 9 + i * 10, 11, 1, 1, OUT);
      r(ctx, 11 + i * 10, 11, 1, 1, OUT);
      r(ctx, 8 + i * 10, 24, 6, 7, plush[(i + 3) % plush.length] ?? '#fff');
    }
    r(ctx, 4, 4, 2, 28, '#ffffffaa');
    r(ctx, 1, 34, 94, 5, '#8a8f99');
    // A strip of tickets hanging off the end.
    for (let y = 6; y < 34; y += 5) r(ctx, 88, y, 6, 4, '#ff5fa2');
  },
};

/** A popcorn cart, 32×56: kettle-glass full of popcorn, red roof. */
const POPCORN: Painting = {
  w: 32,
  h: 56,
  draw: (ctx) => {
    box(ctx, 3, 4, 26, 9, '#e8413b');
    r(ctx, 4, 5, 24, 2, '#ff7a70');
    box(ctx, 8, 0, 16, 5, '#ffd23f');
    box(ctx, 5, 12, 22, 24, '#dff3ff');
    for (let i = 0; i < 40; i++) {
      const x = 7 + ((i * 7) % 18);
      const y = 24 + ((i * 5) % 10);
      r(ctx, x, y, 2, 2, i % 3 ? '#fff6d8' : '#ffd23f');
    }
    r(ctx, 7, 14, 2, 18, '#ffffffaa');
    box(ctx, 4, 35, 24, 15, '#e8413b');
    r(ctx, 5, 36, 22, 2, '#ffd23f');
    disc(ctx, 9, 52, 3, OUT);
    disc(ctx, 23, 52, 3, OUT);
  },
};

/** A soda fountain, 32×44: three flavours, three taps, a drip tray. */
const SODA: Painting = {
  w: 32,
  h: 44,
  draw: (ctx) => {
    box(ctx, 3, 4, 26, 36, '#b8c0cc');
    r(ctx, 4, 5, 2, 34, '#dfe5ee');
    ['#e8413b', '#ff9f1c', '#2fbf4f'].forEach((color, i) => {
      r(ctx, 6 + i * 7, 8, 6, 9, color);
      r(ctx, 7 + i * 7, 9, 4, 2, '#ffffff99');
      r(ctx, 8 + i * 7, 19, 2, 4, '#3a3a44');
    });
    r(ctx, 5, 30, 22, 3, '#3a3a44');
    r(ctx, 3, 40, 26, 4, OUT);
  },
};

/** The high-score board, 96×30, high on the wall above the cabinets. */
const SCOREBOARD: Painting = {
  w: 96,
  h: 30,
  draw: (ctx) => {
    r(ctx, 0, 0, 96, 30, '#ff4fd8');
    r(ctx, 2, 2, 92, 26, '#120c22');
    // Rows of initials and scores (live scores come later).
    const ink = ['#ffe066', '#3ff0ff', '#7ef29a', '#ff9cc6'];
    for (let row = 0; row < 4; row++) {
      const y = 5 + row * 6;
      const color = ink[row] ?? '#fff';
      for (let k = 0; k < 3; k++) r(ctx, 8 + k * 5, y, 3, 4, color);
      for (let k = 0; k < 7; k++) r(ctx, 48 + k * 5, y, 3, 4, color);
    }
  },
};

/** The restrooms' sign between their doors: everyone welcome. */
const RESTROOM_SIGN: Painting = {
  w: 22,
  h: 22,
  draw: (ctx) => {
    box(ctx, 0, 0, 22, 22, '#2c7fb8');
    // Two figures side by side: an all-gender restroom.
    for (const x of [6, 15]) {
      disc(ctx, x, 6, 2, '#ffffff');
      r(ctx, x - 2, 9, 5, 6, '#ffffff');
      r(ctx, x - 2, 15, 2, 4, '#ffffff');
      r(ctx, x + 1, 15, 2, 4, '#ffffff');
    }
    r(ctx, 15 - 3, 12, 7, 3, '#ffffff');
  },
};

export const STATION_ART: Record<TownArcadeStationId, Painting | null> = {
  hopper: cabinet(
    {
      body: '#2e9e4f',
      light: '#55c774',
      dark: '#1f6e37',
      marquee: '#ffe066',
      marqueeInk: '#1f6e37',
    },
    hopperScreen,
  ),
  hurdles: cabinet(
    {
      body: '#e0702a',
      light: '#f39a5a',
      dark: '#a24c18',
      marquee: '#3ff0ff',
      marqueeInk: '#a24c18',
    },
    hurdlesScreen,
  ),
  racer: RACER,
  claw: CLAW,
  jukebox: JUKEBOX,
  pool: POOL,
  darts: DARTS,
  airHockey: AIR_HOCKEY,
  skeeBall: PING_PONG,
  basketball: FOOSBALL,
  concessions: COUNTER,
  prizes: PRIZES,
  // The restrooms are their doors and sign (decor), in the back wall.
  restrooms: null,
};

/** An easel with a chalkboard, 64×56: the pool table's waitlist goes on it. */
const CHALKBOARD: Painting = {
  w: 64,
  h: 56,
  draw: (ctx) => {
    // Legs, then the framed board on top.
    r(ctx, 8, 38, 3, 18, '#5a3a26');
    r(ctx, 53, 38, 3, 18, '#5a3a26');
    r(ctx, 30, 38, 4, 16, '#4a2e19');
    box(ctx, 1, 0, 62, 40, '#8a5530');
    r(ctx, 4, 3, 56, 34, '#2f4a3a');
    // Old chalk dust, and a stick of chalk on the ledge.
    r(ctx, 8, 30, 14, 1, '#4f6a5a');
    r(ctx, 40, 8, 10, 1, '#4f6a5a');
    r(ctx, 3, 38, 58, 2, '#6b3f22');
    r(ctx, 44, 37, 6, 2, '#f2f0e6');
  },
};

export const DECOR_ART: Record<ArcadePaintedDecor, Painting> = {
  chalkboard: CHALKBOARD,
  popcorn: POPCORN,
  soda: SODA,
  scoreboard: SCOREBOARD,
  restroomSign: RESTROOM_SIGN,
};
