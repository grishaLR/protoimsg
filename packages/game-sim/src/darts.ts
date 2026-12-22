// A dart, from where you pointed to what it scored. Pure and deterministic:
// the server decides every throw with this, and clients run the same code to
// show it. Units are tenths of a millimetre on a regulation board, from the
// middle of the bull: x to the right, y down.

export const DARTS_R_BULL = 64;
export const DARTS_R_OUTER_BULL = 159;
export const DARTS_R_TREBLE_IN = 990;
export const DARTS_R_TREBLE_OUT = 1070;
export const DARTS_R_DOUBLE_IN = 1620;
export const DARTS_R_DOUBLE_OUT = 1700;

/** The numbers round the board, clockwise from the top. */
export const DARTS_NUMBERS: readonly number[] = [
  20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5,
];

/** The furthest from the bull you can aim, each way. */
export const DARTS_AIM_MAX = 2200;
export const DARTS_MAX_POWER = 100;
/** The power that flies true, and how far either side of it still does. */
export const DARTS_SWEET_POWER = 70;
export const DARTS_SWEET_WINDOW = 3;
/** Each point of power outside the window lands the dart this much lower or higher. */
const DROP_PER_POWER = 30;

export type DartsBed = 'miss' | 'single' | 'double' | 'treble' | 'outerBull' | 'bull';

/** A throw: where the crosshair was as the dart left the hand, and how hard. */
export interface DartThrow {
  aimX: number;
  aimY: number;
  power: number;
}

export interface DartScore {
  bed: DartsBed;
  /** 1–20, 25 for either bull, 0 for a miss. */
  number: number;
  points: number;
}

export interface DartHit extends DartScore {
  x: number;
  y: number;
}

/**
 * The lines between the numbers, as directions: the first is 9° clockwise of
 * straight up, then every 18°. Rounded to whole numbers, so which side of a
 * line a dart is on is integer arithmetic — the same on every machine.
 */
const WIRES: readonly (readonly [number, number])[] = [
  [15643, -98769],
  [45399, -89101],
  [70711, -70711],
  [89101, -45399],
  [98769, -15643],
  [98769, 15643],
  [89101, 45399],
  [70711, 70711],
  [45399, 89101],
  [15643, 98769],
];

/** Which number's wedge a point is in. */
function numberAt(x: number, y: number): number {
  // The board looks the same turned half way round, so test the right-hand
  // half, from the wire left of 20 (opposite the wire left of 3) clockwise.
  const first = WIRES[9] ?? [0, 0];
  // Clockwise of the 3|17 line extended upwards: 20 round to 17.
  const right = -first[0] * y + first[1] * x >= 0;
  const px = right ? x : -x;
  const py = right ? y : -y;
  let i = 0;
  // Past (clockwise of) each wire in turn.
  while (i < 9) {
    const w = WIRES[i];
    if (!w || w[0] * py - w[1] * px < 0) break;
    i++;
  }
  return DARTS_NUMBERS[right ? i : i + 10] ?? 0;
}

/** What a point on the board scores. A dart on a ring's wire is in the bed inside it. */
export function dartsScoreAt(x: number, y: number): DartScore {
  const d2 = x * x + y * y;
  const within = (r: number) => d2 <= r * r;
  if (within(DARTS_R_BULL)) return { bed: 'bull', number: 25, points: 50 };
  if (within(DARTS_R_OUTER_BULL)) return { bed: 'outerBull', number: 25, points: 25 };
  if (!within(DARTS_R_DOUBLE_OUT)) return { bed: 'miss', number: 0, points: 0 };
  const number = numberAt(x, y);
  if (!within(DARTS_R_DOUBLE_IN)) return { bed: 'double', number, points: number * 2 };
  if (!within(DARTS_R_TREBLE_IN) && within(DARTS_R_TREBLE_OUT)) {
    return { bed: 'treble', number, points: number * 3 };
  }
  return { bed: 'single', number, points: number };
}

/** Throw a dart: true inside the sweet spot, low when it's soft, high when it's hard. */
export function throwDart(t: DartThrow): DartHit {
  const miss = t.power - DARTS_SWEET_POWER;
  const off = Math.max(0, Math.abs(miss) - DARTS_SWEET_WINDOW) * DROP_PER_POWER;
  const x = t.aimX;
  const y = miss < 0 ? t.aimY + off : t.aimY - off;
  return { x, y, ...dartsScoreAt(x, y) };
}

/**
 * How far an unsteady hand has carried the crosshair off its target after
 * `ms`: two slow waves each way that don't line up, so it wanders. Whole
 * units, never more than 130 either way. Only ever run by the thrower.
 */
export function dartsSway(ms: number): { x: number; y: number } {
  const s = ms / 1000;
  return {
    x: Math.round(85 * Math.sin(s * 1.9) + 45 * Math.sin(s * 3.1 + 1.3)),
    y: Math.round(80 * Math.sin(s * 2.3 + 0.7) + 50 * Math.sin(s * 3.7 + 2.1)),
  };
}
