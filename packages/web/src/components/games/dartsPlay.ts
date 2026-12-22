import {
  dartsScoreAt,
  DARTS_AIM_MAX,
  DARTS_MAX_POWER,
  DARTS_NUMBERS,
  DARTS_R_DOUBLE_OUT,
  type DartHit,
  type DartThrow,
} from '@protoimsg/game-sim';
import type { DartsBoardView } from '@protoimsg/shared';

// The dartboard's decisions, apart from its canvas (DartsEngine): the gauge,
// the aim, what colour a point on the board is, and what to do when the
// server says the board changed. Pure, so they can be tested on their own.

/** The gauge sweeps empty → full → empty in this long (the pool table's). */
export const DARTS_GAUGE_PERIOD_MS = 1800;

/** The gauge's power `elapsed` ms after it started: a triangle wave, empty → full → empty. */
export function dartsGaugePower(elapsed: number): number {
  const t = (Math.max(0, elapsed) % DARTS_GAUGE_PERIOD_MS) / DARTS_GAUGE_PERIOD_MS;
  const level = t < 0.5 ? t * 2 : 2 - t * 2;
  return Math.max(1, Math.round(level * DARTS_MAX_POWER));
}

/** Where the crosshair is: the target and the sway on top, in whole units, never past the limit. */
export function dartsCrosshair(
  target: { x: number; y: number },
  sway: { x: number; y: number },
): { x: number; y: number } {
  const c = (v: number) => Math.max(-DARTS_AIM_MAX, Math.min(DARTS_AIM_MAX, Math.round(v)));
  return { x: c(target.x + sway.x), y: c(target.y + sway.y) };
}

export type DartboardPaint = 'black' | 'cream' | 'red' | 'green' | 'wire' | 'surround' | null;

/** How far the black surround (with the numbers on it) goes past the doubles. */
export const DARTS_R_SURROUND = 1900;

/**
 * What colour the board is at a point (null: off it). It asks the sim what
 * the point scores, so what you see is exactly what counts. `step` is how
 * far off the next pixel is: a bed's edge is drawn as wire.
 */
export function dartboardPaint(x: number, y: number, step: number): DartboardPaint {
  if (x * x + y * y > DARTS_R_SURROUND * DARTS_R_SURROUND) return null;
  const here = dartsScoreAt(x, y);
  for (const [nx, ny] of [
    [x + step, y],
    [x, y + step],
  ] as const) {
    const next = dartsScoreAt(nx, ny);
    if (next.bed !== here.bed || next.number !== here.number) return 'wire';
  }
  if (here.bed === 'miss') return 'surround';
  if (here.bed === 'bull') return 'red';
  if (here.bed === 'outerBull') return 'green';
  // 20 and every other number round from it: black, with red rings.
  const dark = DARTS_NUMBERS.indexOf(here.number) % 2 === 0;
  if (here.bed === 'single') return dark ? 'black' : 'cream';
  return dark ? 'red' : 'green';
}

/** Whether a dart that lands here sticks in the board (the surround counts: it just scores nothing). */
export function dartSticks(hit: { x: number; y: number }): boolean {
  return hit.x * hit.x + hit.y * hit.y <= DARTS_R_SURROUND * DARTS_R_SURROUND;
}

/** The same throw? */
export function sameThrow(a: DartThrow, b: DartThrow): boolean {
  return a.aimX === b.aimX && a.aimY === b.aimY && a.power === b.power;
}

/** What to do about a board from the server. */
export type DartsStep =
  /** Straight to it: the first we've seen, or we'd fallen behind. */
  | 'snap'
  /** No new dart (someone joined, a turn ran out, a new game): match it. */
  | 'match'
  /** No new dart, and ours is still on its way to the server: keep waiting. */
  | 'wait'
  /** No new dart, and it isn't our turn any more: ours was too late. */
  | 'refused'
  /** Our own dart, already thrown on screen. */
  | 'confirm'
  /** One new dart: play it out. */
  | 'play';

export function dartsStep(
  /** The last dart number we've caught up to (null: nothing yet), and our throw not yet confirmed. */
  at: { seq: number | null; pending: DartThrow | null },
  board: Pick<DartsBoardView, 'seq' | 'lastThrow'>,
  myTurn: boolean,
): DartsStep {
  if (at.seq === null) return 'snap';
  if (board.seq === at.seq) {
    if (!at.pending) return 'match';
    return myTurn ? 'wait' : 'refused';
  }
  if (board.seq === at.seq + 1 && board.lastThrow?.seq === board.seq) {
    return at.pending && sameThrow(at.pending, board.lastThrow.throw) ? 'confirm' : 'play';
  }
  return 'snap';
}

/**
 * The darts standing in the board: this visit's or, until the next one is
 * thrown, the last visit's. The winning dart comes with no game to look in:
 * `otherwise` is what to show then.
 */
export function dartsStanding(
  game: { visit: DartHit[]; lastVisit: { hits: DartHit[] } | null } | null,
  otherwise: DartHit[],
): DartHit[] {
  if (!game) return otherwise;
  return game.visit.length > 0 ? game.visit : (game.lastVisit?.hits ?? []);
}

/** What these darts come to: a visit's total, as the caller would shout it. */
export function dartsTotal(hits: readonly DartHit[]): number {
  return hits.reduce((sum, h) => sum + h.points, 0);
}

/** What the dart that led to this board did, beyond scoring: ended the visit bust, or won the leg. */
export function dartsOutcome(
  board: Pick<DartsBoardView, 'game' | 'lastWinner'>,
): 'bust' | 'win' | null {
  if (!board.game) return board.lastWinner ? 'win' : null;
  const { visit, lastVisit, timedOut } = board.game;
  return visit.length === 0 && !timedOut && lastVisit?.bust ? 'bust' : null;
}

/** The furthest up or down you can point: just inside the canvas, so the target stays in sight. */
export const DARTS_TARGET_MAX_Y = DARTS_R_DOUBLE_OUT + 150;
