// The arcade's race machines on the wire: skee-ball (three lanes side by
// side) and basketball (three hoops side by side). Up to three people play a
// round at once, one lane or hoop each, and the best score wins. The physics
// live in @protoimsg/game-sim; these are only the shapes that travel.

import { POOL_MAX_QUEUE, POOL_RECONNECT_MS } from './pool.js';

/** The two race machines. */
export type ArcadeRaceGame = 'skeeBall' | 'basketball';

/** Lanes (or hoops) at each machine: one player each. */
export const ARCADE_RACE_LANES = 3;
/** The longest the waitlist runs (the same as the pool table's). */
export const ARCADE_RACE_MAX_QUEUE = POOL_MAX_QUEUE;
/** Someone presses Start: this long for anyone else to step up before the round begins. */
export const ARCADE_RACE_COUNTDOWN_MS = 5_000;
/** Everyone's done before the clock: this long for the last ball to land before the round ends. */
export const ARCADE_RACE_SETTLE_MS = 2_000;
/** A player whose connection drops mid-round keeps their lane this long (the pool table's grace). */
export const ARCADE_RACE_RECONNECT_MS = POOL_RECONNECT_MS;

/** Skee-ball: nine balls each, and the round's clock. */
export const SKEE_BALL_BALLS = 9;
export const SKEE_BALL_ROUND_MS = 90_000;
/** Skee-ball: the shortest gap between one player's rolls. */
export const SKEE_BALL_ROLL_GAP_MS = 800;

/** Basketball: a shootout against the clock. */
export const BASKETBALL_ROUND_MS = 45_000;
/** Basketball: the shortest gap between one player's shots. */
export const BASKETBALL_SHOT_GAP_MS = 700;
/** Basketball: shots in the last this-long of a round are worth three. */
export const BASKETBALL_HOT_MS = 10_000;

/** A skee-ball roll, all integers (see SkeeRoll in @protoimsg/game-sim). */
export interface SkeeBallRollWire {
  aim: number;
  power: number;
}

/** A basketball shot, all integers (see BasketballShot in @protoimsg/game-sim). */
export interface BasketballShotWire {
  angle: number;
  power: number;
}

/**
 * A throw as it was played: what was sent, the seed the server rolled for
 * it (every screen replays it from these to watch it go), and what it scored.
 */
export interface ArcadeThrowWire<I> {
  /** Throws played at this machine so far: a newer one has a bigger number. */
  seq: number;
  input: I;
  seed: number;
  points: number;
}

/** One lane (or hoop) and whoever's at it. */
export interface ArcadeLaneWire<I> {
  /** Who's here (null: "someone" the viewer can't see). */
  did: string | null;
  /** In the round (or the last one); someone who stepped up mid-round waits for the next. */
  inRound: boolean;
  /** This round's score (or the last round's, until the next starts). */
  score: number;
  /** Balls rolled, or shots taken, this round. */
  thrown: number;
  /** Their latest throw, to animate. */
  last: ArcadeThrowWire<I> | null;
}

/**
 * A race machine as one person in the arcade sees it. A DID they can't see
 * (the friends-of-friends mode, or a block) arrives as null: "someone".
 */
export interface ArcadeRaceView<I> {
  game: ArcadeRaceGame;
  /** Always ARCADE_RACE_LANES long: null is an empty lane. */
  lanes: (ArcadeLaneWire<I> | null)[];
  /** The waitlist chalkboard, first up first. */
  queue: (string | null)[];
  /** Where you are: your lane, or your place on the waitlist. */
  you: { lane: number | null; queued: number | null };
  /** Between rounds, counting down to one, or in one. */
  phase: 'idle' | 'countdown' | 'playing';
  /** Rounds started at this machine (a roll names the round it's for). */
  round: number;
  /** Until the countdown ends or the round's buzzer, ms, as of sending (count down from arrival). */
  msLeft: number | null;
  /** The last round's winners (ties share it), shown until the next round starts. */
  lastWinners: (string | null)[] | null;
}

export type SkeeBallView = ArcadeRaceView<SkeeBallRollWire>;
export type BasketballView = ArcadeRaceView<BasketballShotWire>;
