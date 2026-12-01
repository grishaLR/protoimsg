// The arcade's pool table on the wire: what the server tells everyone in the
// arcade about it, and what players ask of it. The physics and rules live in
// @protoimsg/game-sim; these are only the shapes that travel.

/** The cloths the table comes in. */
export type PoolCloth = 'green' | 'blue' | 'red';
export const POOL_CLOTHS: readonly PoolCloth[] = ['green', 'blue', 'red'];

/** Seats at the table: games are 2–4 players. */
export const POOL_MAX_SEATS = 4;
export const POOL_MIN_PLAYERS = 2;
/** The longest the waitlist runs. */
export const POOL_MAX_QUEUE = 20;
/** A team name's longest: it has to fit beside the sunk balls on the table's top bar. */
export const POOL_TEAM_NAME_MAX = 10;
/** How long a player has to take their shot before the turn passes. */
export const POOL_TURN_MS = 45_000;
/** Between games, after this long without a rack, anyone seated may rack (not just seat 0). */
export const POOL_OPEN_START_MS = 20_000;
/** A player whose connection drops mid-game keeps their seat this long, to come back. */
export const POOL_RECONNECT_MS = 20_000;

/** A ball at rest: where it is, or which pocket it's in. */
export interface PoolBallWire {
  n: number;
  x: number;
  y: number;
  pocket: number | null;
}

/** A shot, all integers (see PoolShot in @protoimsg/game-sim). */
export interface PoolShotWire {
  aimX: number;
  aimY: number;
  power: number;
  tipX: number;
  tipY: number;
}

/** A game in progress (see PoolGame in @protoimsg/game-sim). */
export interface PoolGameWire {
  /** One against one, or teams (two against one, two against two). */
  mode: 'eightBall' | 'teams';
  players: number;
  /** The seat whose shot it is. */
  turn: number;
  /** Which of each side's players shoots next. */
  rotation: [number, number];
  groups: ['solids' | 'stripes' | null, 'solids' | 'stripes' | null];
  shots: number;
  foul: 'scratch' | 'noHit' | 'wrongBall' | 'time' | null;
  winners: number[] | null;
}

/**
 * The table as one person in the arcade sees it. A DID they can't see (the
 * friends-of-friends mode, or a block) arrives as null: "someone".
 */
export interface PoolTableView {
  cloth: PoolCloth;
  /** Who's at the table, seat by seat (seat 0 racks and picks the cloth). */
  seats: (string | null)[];
  /** The waitlist chalkboard, first up first. */
  queue: (string | null)[];
  /**
   * Where you are: your seat, or your place on the waitlist. `nameRejected`
   * answers a team name you just tried that wasn't allowed.
   */
  you: { seat: number | null; queued: number | null; nameRejected?: boolean };
  /** Teams (three or four seated): each side's name, chosen by its players. */
  teamNames: [string | null, string | null];
  game: PoolGameWire | null;
  /** The balls at rest, after the last shot. */
  balls: PoolBallWire[];
  /** Shots taken on this table (each player's next shot names the one it follows). */
  seq: number;
  /** The last shot, and the balls it was played from — so everyone can watch it roll. */
  lastShot: { seq: number; seat: number; shot: PoolShotWire; from: PoolBallWire[] } | null;
  /** How long the shooter has left, ms, as of sending (clocks differ: count down from arrival). */
  turnMsLeft: number | null;
  /** The last game's winners, shown until the next rack. */
  lastWinners: (string | null)[] | null;
  /** Seat 0 has waited too long to rack: anyone seated may start the game. */
  openStart: boolean;
}
