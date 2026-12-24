// The rules of a darts leg, played dart by dart on top of darts.ts. Pure and
// deterministic: the server decides every outcome with these, and practice
// runs the same code on your own.
//
// 301 or 501, straight in, double out, everyone for themselves. Three darts
// a visit. You finish exactly on zero with a double (the bull is one). Go
// below zero, leave one, or reach zero any other way and you're bust: your
// score goes back to what it was when the visit began.

import type { DartHit } from './darts.js';

export type DartsStart = 301 | 501;
export const DARTS_PER_VISIT = 3;

/** A visit that's over. */
export interface DartsVisit {
  seat: number;
  hits: DartHit[];
  bust: boolean;
  /** What it took off the score (0 on a bust). */
  scored: number;
}

export interface DartsGame {
  start: DartsStart;
  /** Players (seats) in the leg: 1 (practice) to 4. */
  players: number;
  /** What each seat has left. */
  scores: number[];
  /** Seats that left mid-leg. */
  out: boolean[];
  /** Whose turn it is: a seat index. */
  turn: number;
  /** Darts thrown so far this visit. */
  visit: DartHit[];
  /** What the thrower had left when the visit began. */
  visitStart: number;
  /** Darts thrown by each seat. */
  darts: number[];
  lastVisit: DartsVisit | null;
  /** The last visit ended because time ran out. */
  timedOut: boolean;
  /** The seat that won, once the leg's over. */
  winner: number | null;
}

export function newDartsGame(players: number, start: DartsStart): DartsGame {
  if (!Number.isInteger(players) || players < 1 || players > 4) {
    throw new Error('darts: 1 to 4 players');
  }
  return {
    start,
    players,
    scores: Array.from({ length: players }, () => start),
    out: Array.from({ length: players }, () => false),
    turn: 0,
    visit: [],
    visitStart: start,
    darts: Array.from({ length: players }, () => 0),
    lastVisit: null,
    timedOut: false,
    winner: null,
  };
}

/** The visit's over: put it away, and the turn goes to the next seat still in. */
function endVisit(game: DartsGame, bust: boolean): DartsGame {
  const seat = game.turn;
  const scores = [...game.scores];
  if (bust) scores[seat] = game.visitStart;
  const left = scores[seat] ?? 0;
  let turn = seat;
  for (let i = 1; i <= game.players; i++) {
    const next = (seat + i) % game.players;
    if (!game.out[next]) {
      turn = next;
      break;
    }
  }
  return {
    ...game,
    scores,
    turn,
    visit: [],
    visitStart: scores[turn] ?? game.start,
    lastVisit: { seat, hits: game.visit, bust, scored: game.visitStart - left },
  };
}

/** Settle one dart: the score, whose turn it is next, and whether that's the leg. */
export function dartsAfterThrow(game: DartsGame, hit: DartHit): DartsGame {
  if (game.winner !== null) return game;
  const seat = game.turn;
  const left = (game.scores[seat] ?? 0) - hit.points;
  const next: DartsGame = {
    ...game,
    scores: game.scores.map((s, i) => (i === seat ? left : s)),
    darts: game.darts.map((n, i) => (i === seat ? n + 1 : n)),
    visit: [...game.visit, hit],
    timedOut: false,
  };
  const double = hit.bed === 'double' || hit.bed === 'bull';
  if (left === 0 && double) return { ...endVisit(next, false), turn: seat, winner: seat };
  if (left < 2) return endVisit(next, true);
  return next.visit.length >= DARTS_PER_VISIT ? endVisit(next, false) : next;
}

/** The thrower ran out of time: what they've thrown counts, and the turn passes. */
export function dartsTimeout(game: DartsGame): DartsGame {
  if (game.winner !== null) return game;
  return { ...endVisit(game, false), timedOut: true };
}

/** A seat left mid-leg: the others play on, or the last one left wins. */
export function dartsForfeit(game: DartsGame, seat: number): DartsGame {
  if (game.winner !== null || seat < 0 || seat >= game.players || game.out[seat]) return game;
  const out = game.out.map((o, i) => o || i === seat);
  const still = out.flatMap((o, i) => (o ? [] : [i]));
  const left = { ...game, out };
  const next = seat === game.turn ? endVisit({ ...left, timedOut: false }, false) : left;
  return still.length <= 1 ? { ...next, winner: still[0] ?? null } : next;
}
