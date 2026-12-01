// The rules of a pool game, played shot by shot on top of the physics in
// pool.ts. Pure and deterministic: the server decides every outcome with
// these, and clients use the same code to show it.
//
// Always 8-ball, always two sides. Two players: one against one. Three:
// two against one. Four: two against two. Sides alternate shots, and a
// side's players take their side's shots in turn — so in two against one
// the solo player shoots every other turn. Simplified where a full rulebook
// would need more UI than we have yet: a foul passes the turn (no ball in
// hand — the next player shoots from where the cue ball lies, or the head
// spot after a scratch), and an eight sunk on the break is spotted again.

/** Solids are 1–7, stripes 9–15; the eight is its own. */
export type PoolGroup = 'solids' | 'stripes';

/** One against one, or teams (two against one, or two against two). */
export type PoolMode = 'eightBall' | 'teams';

export type PoolFoul = 'scratch' | 'noHit' | 'wrongBall' | 'time';

export interface PoolGame {
  mode: PoolMode;
  /** Players (seats) in the game, 2–4. */
  players: number;
  /** Whose shot it is: a seat index. */
  turn: number;
  /** For each side, which of its players shoots next when the turn comes to it. */
  rotation: [number, number];
  /** Each side's group once the table's no longer open. */
  groups: [PoolGroup | null, PoolGroup | null];
  /** Shots taken (the first is the break). */
  shots: number;
  /** The last shot's foul, if it was one. */
  foul: PoolFoul | null;
  /** Seats that won, once the game's over. */
  winners: number[] | null;
}

/** What a shot did, from the physics (see playPoolShot). */
export interface PoolShotFacts {
  /** The first object ball the cue ball touched, or null. */
  firstHit: number | null;
  /** Balls that dropped this shot, cue ball included (0). */
  pocketed: readonly number[];
  /** Object balls still on the table after the shot (the eight included). */
  onTable: ReadonlySet<number>;
}

export function poolModeFor(players: number): PoolMode {
  return players > 2 ? 'teams' : 'eightBall';
}

/** Which side a seat plays for: seats alternate, 0 1 0 1. */
export function poolSide(seat: number): 0 | 1 {
  return seat % 2 === 0 ? 0 : 1;
}

/** The seats on a side, in the order they take its shots. */
export function poolSideSeats(players: number, side: 0 | 1): number[] {
  return Array.from({ length: players }, (_, s) => s).filter((s) => poolSide(s) === side);
}

export function newPoolGame(players: number): PoolGame {
  if (players < 2 || players > 4) throw new Error('pool: 2 to 4 players');
  // Seat 0 breaks; side 0's next shot goes to its next player.
  const side0 = poolSideSeats(players, 0).length;
  return {
    mode: poolModeFor(players),
    players,
    turn: 0,
    rotation: [1 % side0, 0],
    groups: [null, null],
    shots: 0,
    foul: null,
    winners: null,
  };
}

const SOLIDS = [1, 2, 3, 4, 5, 6, 7];
const STRIPES = [9, 10, 11, 12, 13, 14, 15];

export function poolGroupBalls(group: PoolGroup): number[] {
  return group === 'solids' ? SOLIDS : STRIPES;
}

function groupOf(n: number): PoolGroup | null {
  return n >= 1 && n <= 7 ? 'solids' : n >= 9 && n <= 15 ? 'stripes' : null;
}

/** The turn passes to the other side's next player. */
function passTurn(game: PoolGame): PoolGame {
  const other = poolSide(game.turn) === 0 ? 1 : 0;
  const seats = poolSideSeats(game.players, other);
  const i = game.rotation[other] % seats.length;
  const rotation: [number, number] = [...game.rotation];
  rotation[other] = (i + 1) % seats.length;
  return { ...game, turn: seats[i] ?? 0, rotation };
}

/** Settle one shot: whose turn it is next, and whether anyone has won. */
export function poolAfterShot(game: PoolGame, facts: PoolShotFacts): PoolGame {
  if (game.winners) return game;
  const shooter = game.turn;
  const side = poolSide(shooter);
  const other = side === 0 ? 1 : 0;
  const mine = game.groups[side];
  const isBreak = game.shots === 0;
  const objects = facts.pocketed.filter((n) => n !== 0);
  const eightDown = objects.includes(8);
  // My group was all down before this shot: the eight is mine to play.
  const clearedBefore =
    mine !== null &&
    poolGroupBalls(mine).every((n) => !facts.onTable.has(n) && !objects.includes(n));

  // Fouls.
  let foul: PoolFoul | null = null;
  if (facts.pocketed.includes(0)) foul = 'scratch';
  else if (facts.firstHit === null) foul = 'noHit';
  else if (!isBreak) {
    const hit = facts.firstHit;
    if (mine === null) {
      if (hit === 8) foul = 'wrongBall';
    } else if (clearedBefore) {
      if (hit !== 8) foul = 'wrongBall';
    } else if (groupOf(hit) !== mine) {
      foul = 'wrongBall';
    }
  }
  const next: PoolGame = { ...game, groups: [...game.groups], shots: game.shots + 1, foul };

  // The eight decides the game — except on the break, where it's spotted again.
  if (eightDown && !isBreak) {
    const won = clearedBefore && foul === null;
    next.winners = poolSideSeats(game.players, won ? side : other);
    return next;
  }

  // An open table is claimed by the first ball of a group sunk cleanly after the break.
  if (mine === null && !isBreak && foul === null) {
    const first = objects.map(groupOf).find((g): g is PoolGroup => g !== null);
    if (first) {
      next.groups[side] = first;
      next.groups[other] = first === 'solids' ? 'stripes' : 'solids';
    }
  }

  // Shoot again after sinking one of your own (anything, on an open table or the break).
  const own = next.groups[side];
  const keep =
    foul === null &&
    objects.some((n) => n !== 8 && (isBreak || own === null || groupOf(n) === own));
  return keep ? next : passTurn(next);
}

/** The shooter ran out of time: a foul, and the turn passes. */
export function poolTimeout(game: PoolGame): PoolGame {
  if (game.winners) return game;
  return passTurn({ ...game, foul: 'time' });
}

/** A seat left mid-game: their side forfeits, and the other side wins. */
export function poolForfeit(game: PoolGame, seat: number): PoolGame {
  if (game.winners) return game;
  const winning = poolSide(seat) === 0 ? 1 : 0;
  return { ...game, winners: poolSideSeats(game.players, winning) };
}
