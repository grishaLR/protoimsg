// The arcade's dartboard on the wire: what the server tells everyone in the
// arcade about it, and what players ask of it. Where a dart lands and the
// rules live in @protoimsg/game-sim; these are only the shapes that travel.

import { POOL_MAX_QUEUE, POOL_OPEN_START_MS, POOL_RECONNECT_MS } from './pool.js';

/** What a leg counts down from. */
export type DartsStartScore = 301 | 501;
export const DARTS_START_SCORES: readonly DartsStartScore[] = [301, 501];

/** Seats at the board: games are 2–4 players, each for themselves. */
export const DARTS_MAX_SEATS = 4;
export const DARTS_MIN_PLAYERS = 2;
/** The longest the waitlist runs (the same as the pool table's). */
export const DARTS_MAX_QUEUE = POOL_MAX_QUEUE;
/** How long a player has to throw each dart before their turn passes. */
export const DARTS_TURN_MS = 30_000;
/** How long a dart is in the air on screen (the next dart's clock starts after it). */
export const DARTS_FLIGHT_MS = 350;
/** Between games, after this long without a start, anyone seated may start (not just seat 0). */
export const DARTS_OPEN_START_MS = POOL_OPEN_START_MS;
/** A player whose connection drops mid-game keeps their seat this long (the pool table's grace). */
export const DARTS_RECONNECT_MS = POOL_RECONNECT_MS;

/** A throw, all integers (see DartThrow in @protoimsg/game-sim). */
export interface DartThrowWire {
  aimX: number;
  aimY: number;
  power: number;
}

/** Where a dart landed and what it scored (see DartHit in @protoimsg/game-sim). */
export interface DartHitWire {
  x: number;
  y: number;
  bed: 'miss' | 'single' | 'double' | 'treble' | 'outerBull' | 'bull';
  /** 1–20, 25 for either bull, 0 for a miss. */
  number: number;
  points: number;
}

/** A visit to the board that's over: up to three darts. */
export interface DartsVisitWire {
  seat: number;
  hits: DartHitWire[];
  bust: boolean;
  /** What it took off the score (0 on a bust). */
  scored: number;
}

/** A leg in progress (see DartsGame in @protoimsg/game-sim). */
export interface DartsGameWire {
  start: DartsStartScore;
  players: number;
  /** What each seat has left. */
  scores: number[];
  /** Seats that left mid-game. */
  out: boolean[];
  /** The seat whose turn it is. */
  turn: number;
  /** Darts thrown so far this visit. */
  visit: DartHitWire[];
  /** What the thrower had left when the visit began. */
  visitStart: number;
  /** Darts thrown by each seat. */
  darts: number[];
  lastVisit: DartsVisitWire | null;
  /** The last visit ended because time ran out. */
  timedOut: boolean;
  winner: number | null;
}

/**
 * The board as one person in the arcade sees it. A DID they can't see (the
 * friends-of-friends mode, or a block) arrives as null: "someone".
 */
export interface DartsBoardView {
  /** What the next leg counts down from (seat 0's choice). */
  startScore: DartsStartScore;
  /** Who's at the board, seat by seat (seat 0 starts the game). */
  seats: (string | null)[];
  /** The waitlist, first up first. */
  queue: (string | null)[];
  /** Where you are: your seat, or your place on the waitlist. */
  you: { seat: number | null; queued: number | null };
  game: DartsGameWire | null;
  /** Darts thrown on this board (each throw names the one it follows). */
  seq: number;
  /**
   * The last dart — so everyone can watch it fly. It outlives the game, so
   * the winning dart is seen too. Null once a new game starts.
   */
  lastThrow: { seq: number; seat: number; throw: DartThrowWire; hit: DartHitWire } | null;
  /** How long the thrower has left, ms, as of sending (clocks differ: count down from arrival). */
  turnMsLeft: number | null;
  /** The last game's winner, shown until the next game (one entry; null: someone you can't see). */
  lastWinner: { did: string | null } | null;
  /** Seat 0 has waited too long to start: anyone seated may. */
  openStart: boolean;
}
