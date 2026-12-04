// Old Town, the first district out along the train line: a Georgian quarter
// in pastel and brick. Its platform runs along the top; stairs lead down
// between two terraces of townhouses to a cobbled street; across it is the
// Green, a railed garden square with a wishing well where its paths cross,
// a pond, flower beds and benches. Cats wander about. The shapes the server
// needs (size, the yellow line) are in @protoimsg/shared; what stands where
// is here.

import { TOWN_OLD_TOWN_LAYOUT } from '@protoimsg/shared';
import type { TownRect } from '@protoimsg/shared';
import type { CatSpec } from './cats';
import type { SckrObject } from './sckr';

const O = TOWN_OLD_TOWN_LAYOUT;

function inRect(r: TownRect, x: number, y: number): boolean {
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

/** Something standing in Old Town: on its tiles, centred, its feet on their bottom row. */
export interface OldTownProp {
  art: SckrObject;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Colour multiplied in (a pastel house). */
  tint?: number;
  /** Lies flat (walk over it): track, the yellow line, a posy. */
  flat?: boolean;
  /** Stands like the rest (in line with its neighbours) but you walk through it: an open gate. */
  through?: boolean;
  /** Mirrored left to right. */
  flip?: boolean;
}

// ── The ground ──────────────────────────────────────────────────────────

export type OldTownGround = 'grass' | 'track' | 'pave' | 'cobble' | 'crazy' | 'brick';

const TRACK_BED: TownRect = { x: 0, y: 1, w: O.w, h: 2 };
/** The lanes either side of the Green. */
const LANES: readonly TownRect[] = [
  { x: 0, y: 15, w: O.green.x, h: 12 },
  { x: O.green.x + O.green.w, y: 15, w: O.w - O.green.x - O.green.w, h: 12 },
];

/** What's underfoot on a tile. */
export function oldTownGround(x: number, y: number): OldTownGround {
  if (inRect(TRACK_BED, x, y)) return 'track';
  if (inRect(O.platformArea, x, y)) return 'pave';
  if (inRect(O.stairs, x, y) || inRect(O.walk, x, y)) return 'brick';
  if (O.sidewalks.some((r) => inRect(r, x, y))) return 'pave';
  if (inRect(O.street, x, y) || inRect(O.southStreet, x, y)) return 'cobble';
  if (LANES.some((r) => inRect(r, x, y))) return 'cobble';
  if (O.gates.some((r) => inRect(r, x, y))) return 'crazy';
  if (O.paths.some((r) => inRect(r, x, y))) return 'crazy';
  return 'grass';
}

// ── The terraces: pastel, brick and stone, no two neighbours alike ──────

/** Pastels for the stucco and stone houses (brick stays brick: tinted, it goes muddy). */
const PINK = 0xffd4dc;
const MINT = 0xd2f5dc;
const LAVENDER = 0xe2d8ff;
const BUTTER = 0xfff0b8;
const SKY = 0xd4e8ff;

type House = readonly [SckrObject, number, number?];
/** Left of the walk down, then right: each house's art, width in tiles, tint. */
const TERRACES: readonly (readonly House[])[] = [
  [
    ['ot.houseRed', 4],
    ['ot.houseTan', 2, PINK],
    ['ot.houseBrown', 4],
    ['ot.houseGrey', 2, MINT],
    ['ot.houseSlate', 2],
    ['ot.houseRed', 4],
    ['ot.houseTan', 2, BUTTER],
  ],
  [
    ['ot.houseBrown', 4],
    ['ot.houseGrey', 2, LAVENDER],
    ['ot.houseRed', 4],
    ['ot.houseTan', 2, SKY],
    ['ot.houseGrey', 2, PINK],
    ['ot.houseRed', 4],
    ['ot.houseTan', 2, MINT],
  ],
];

function houses(): OldTownProp[] {
  return TERRACES.flatMap((row, i) => {
    const t = O.terraces[i] ?? O.terraces[0];
    let x = t.x;
    return row.map(([art, w, tint]) => {
      const p: OldTownProp = { art, x, y: t.y, w, h: t.h, ...(tint ? { tint } : {}) };
      x += w;
      return p;
    });
  });
}

// ── Everything else ─────────────────────────────────────────────────────

const LAMPS: readonly SckrObject[] = ['ot.lampA', 'ot.lampB', 'ot.lampC', 'ot.lampD'];
const one = (art: SckrObject, x: number, y: number, extra: Partial<OldTownProp> = {}) => ({
  art,
  x,
  y,
  w: 1,
  h: 1,
  ...extra,
});
const two = (art: SckrObject, x: number, y: number, extra: Partial<OldTownProp> = {}) => ({
  art,
  x,
  y,
  w: 2,
  h: 1,
  ...extra,
});

function platform(): OldTownProp[] {
  const P = O.platformArea;
  const out: OldTownProp[] = [];
  // The track end to end, and a two-car train waiting (the one you came on).
  for (let x = 0; x < O.w; x += 2) out.push(two('ot.track', x, 2, { flat: true }));
  out.push({ art: 'ot.car', x: 12, y: 1, w: 6, h: 2 }, { art: 'ot.car', x: 18, y: 1, w: 6, h: 2 });
  // The yellow line along the platform's edge.
  for (let x = P.x; x < P.x + P.w; x += 6) {
    out.push({ art: 'ot.edge', x, y: O.boarding.y, w: 6, h: 1, flat: true });
  }
  // Benches facing the track, the departures, the station's sign, lamps at each end.
  out.push(
    two('ot.benchIron', P.x + 3, 5),
    two('ot.benchIron', P.x + 9, 5),
    two('ot.benchIron', P.x + P.w - 11, 5),
    two('ot.benchIron', P.x + P.w - 5, 5),
    two('ot.board', 14, 4),
    one('ot.sign', 31, 4),
    one('ot.lampA', P.x, 5),
    one('ot.lampA', P.x + P.w - 1, 5),
  );
  // Railings along its front, the stairs down the gap in the middle.
  for (let x = P.x; x < P.x + P.w; x += 2) {
    if (x + 1 < O.stairs.x || x >= O.stairs.x + O.stairs.w) out.push(two('ot.railing', x, 6));
  }
  return out;
}

/** Trees and hedges filling the corners round the platform and the terraces. */
function edges(): OldTownProp[] {
  const out: OldTownProp[] = [];
  const trees: SckrObject[] = ['ot.round1', 'ot.bush', 'ot.round2', 'ot.bushRose', 'ot.bush4'];
  // Along the very top, behind the track.
  for (let x = 0; x < O.w; x += 2) out.push(two(trees[(x / 2) % trees.length] ?? 'ot.bush', x, 0));
  // Beside the platform and the terraces.
  for (const x of [0, 2, 4, O.w - 6, O.w - 4, O.w - 2]) {
    out.push(two(x % 4 === 0 ? 'ot.round1' : 'ot.bush3', x, 3));
    out.push(two(x % 4 === 0 ? 'ot.bush' : 'ot.round2', x, 5));
  }
  out.push(two('ot.tree2', 0, 10), two('ot.tree4', O.w - 2, 10));
  // Along the bottom, below the south street.
  for (let x = 0; x < O.w; x += 2) {
    out.push(two(trees[(x / 2 + 2) % trees.length] ?? 'ot.bush', x, O.h - 1));
  }
  return out;
}

/** The street: lamps of every kind, urns and topiary by the walk down, a bench or two. */
function street(): OldTownProp[] {
  const out: OldTownProp[] = [
    one('ot.urn', O.walk.x, O.walk.y),
    one('ot.urn2', O.walk.x + O.walk.w - 1, O.walk.y),
    one('ot.topiary', O.walk.x, O.walk.y + 3),
    one('ot.topiary2', O.walk.x + O.walk.w - 1, O.walk.y + 3),
  ];
  const sidewalk = O.sidewalks[0].y;
  // Never in front of a shop's door (antiques 8–11, the garden centre 32–35).
  [3, 7, 15, 20, 27, 31, 38, 44].forEach((x, i) => {
    out.push(one(LAMPS[i % LAMPS.length] ?? 'ot.lampA', x, sidewalk));
  });
  // Across the street, along the Green's railings.
  const across = O.sidewalks[1].y;
  [2, 45].forEach((x, i) => out.push(one(LAMPS[(i + 2) % LAMPS.length] ?? 'ot.lampB', x, across)));
  // The lanes beside the Green: a lamp at each end, a tree, a bench.
  for (const lane of LANES) {
    out.push(
      one('ot.lampD', lane.x + 1, lane.y),
      one('ot.lampC', lane.x + 1, lane.y + lane.h - 1),
      two('ot.tree3', lane.x + 1, lane.y + 4),
      two('ot.benchA', lane.x + 1, lane.y + 8),
    );
  }
  // Along the south street's sidewalk.
  const south = O.sidewalks[2].y;
  [6, 16, 31, 41].forEach((x, i) =>
    out.push(one(LAMPS[(i + 1) % LAMPS.length] ?? 'ot.lampA', x, south)),
  );
  return out;
}

/** The Green: railed all round (open at its gates), and every corner of it different. */
function green(): OldTownProp[] {
  const G = O.green;
  const out: OldTownProp[] = [];
  const gate = (x: number, y: number) => O.gates.some((g) => inRect(g, x, y));
  for (const y of [G.y, G.y + G.h - 1]) {
    for (let x = G.x; x < G.x + G.w; x += 2) {
      out.push(gate(x, y) ? two('ot.gate', x, y, { through: true }) : two('ot.railing', x, y));
    }
  }
  // Hedges down its sides.
  for (let y = G.y + 1; y < G.y + G.h - 1; y++) {
    out.push(
      one(y % 2 ? 'ot.bush' : 'ot.bush3', G.x, y),
      one(y % 2 ? 'ot.bush3' : 'ot.bush', G.x + G.w - 1, y),
    );
  }
  out.push(two('ot.well', O.well.x, O.well.y + 1));
  // North-west: a tall tree, flower beds in a row, topiary, posies.
  out.push(
    two('ot.tree1', 7, 18),
    two('ot.bed1', 10, 17),
    two('ot.bed2', 13, 17),
    two('ot.bed3', 16, 17),
    one('ot.topiary', 20, 17),
    two('ot.benchB', 11, 19),
    one('ot.posy', 6, 16, { flat: true }),
    one('ot.posy2', 19, 19, { flat: true }),
  );
  // North-east: the pond, round trees, a rose bush, a bench by the water.
  out.push(
    two('ot.pond', 28, 17),
    two('ot.round1', 34, 17),
    two('ot.round2', 38, 18),
    one('ot.bushRose', 41, 16),
    two('ot.benchA', 31, 19),
    one('ot.posy', 26, 16, { flat: true }),
    one('ot.posy2', 36, 19, { flat: true }),
  );
  // South-west: more beds, a tall tree, an iron bench facing the well.
  out.push(
    two('ot.bed4', 7, 23),
    two('ot.bed1', 10, 23),
    two('ot.tree3', 15, 24),
    two('ot.benchIron', 19, 22),
    one('ot.topiary2', 6, 25),
    one('ot.posy2', 13, 25, { flat: true }),
  );
  // South-east: a big tree, a round one, beds and a bench.
  out.push(
    two('ot.tree4', 28, 24),
    two('ot.round2', 33, 23),
    two('ot.bed2', 37, 23),
    one('ot.bush4', 41, 24),
    two('ot.benchB', 26, 22),
    one('ot.topiary', 40, 22),
    one('ot.posy', 32, 25, { flat: true }),
  );
  return out;
}

export const OLD_TOWN_PROPS: readonly OldTownProp[] = [
  ...platform(),
  ...edges(),
  ...houses(),
  ...street(),
  ...green(),
];

/** Tiles you can't walk on: the track, the houses, everything standing. Never the stairs or a gate. */
export function oldTownBlocks(): Set<string> {
  const out = new Set<string>();
  const block = (r: TownRect) => {
    for (let dx = 0; dx < r.w; dx++) {
      for (let dy = 0; dy < r.h; dy++) out.add(`${String(r.x + dx)},${String(r.y + dy)}`);
    }
  };
  block(TRACK_BED);
  // Past either end of the platform (behind its trees): not a way off it.
  block({ x: 0, y: 3, w: O.platformArea.x, h: 4 });
  const end = O.platformArea.x + O.platformArea.w;
  block({ x: end, y: 3, w: O.w - end, h: 4 });
  for (const t of O.terraces) block(t);
  for (const p of OLD_TOWN_PROPS) if (!p.flat && !p.through) block(p);
  // The shops' front doors: you walk in through them.
  for (const d of Object.values(O.shopDoors)) {
    for (let dx = 0; dx < d.w; dx++) out.delete(`${String(d.x + dx)},${String(d.y)}`);
  }
  return out;
}

const GREEN_INSIDE: TownRect = {
  x: O.green.x + 1,
  y: O.green.y + 1,
  w: O.green.w - 2,
  h: O.green.h - 2,
};

/** Old Town's cats: two wander the Green, one the street, one the platform; three sleep in their spots. */
export const OLD_TOWN_CATS: readonly CatSpec[] = [
  { coat: 'ginger', zone: GREEN_INSIDE },
  { coat: 'tabby', zone: GREEN_INSIDE },
  { coat: 'smoky', zone: { x: 0, y: 11, w: O.w, h: 4 } },
  { coat: 'cream', zone: O.platformArea },
  // And three who've found their spot: a doorstep, beside the well, by the pond.
  { lounger: 'ragdoll', at: { x: 6, y: 11 } },
  { lounger: 'siamese', at: { x: O.well.x + O.well.w, y: O.well.y + 1 }, flip: true },
  { lounger: 'ragdoll', at: { x: 28, y: 18 }, flip: true },
];
