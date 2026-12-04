// The arcade's two scored cabinets on the wire: Hopper and Hurdles, watched
// live on their wall screens while someone plays. Never a picture of the
// game — only the player's inputs travel, and every screen runs the same
// deterministic sim (@protoimsg/game-sim) from the run's seed to draw it.

import type { WsMessageBase } from './ws-types.js';

/** The two cabinets that can be watched. */
export type ArcadeCabinetId = 'hopper' | 'hurdles';

/** A run's speed (the same two the games page offers). */
export type ArcadeCabinetDifficulty = 'fast' | 'faster';

/** A cabinet's state goes out at most this often (ms): about four times a second. */
export const ARCADE_CABINET_BROADCAST_MS = 250;
/** A player sends nothing for this long (ms): the run's off the screen. */
export const ARCADE_CABINET_IDLE_MS = 10_000;
/** A finished run stays on the screen this long (ms) before the attract screen. */
export const ARCADE_CABINET_FINISH_MS = 5_000;
/** The most inputs one batch may carry (a backgrounded tab can owe a few seconds). */
export const ARCADE_CABINET_MAX_BATCH = 2_000;

/** A Hopper input change, as the game's own log has it: at tick `t`, left/right became `l`/`r`. */
export interface HopperInputWire {
  t: number;
  l: boolean;
  r: boolean;
}

/**
 * A run's inputs so far, in the exact format the game submits for scoring:
 * Hopper's left/right changes, or the ticks Hurdles' jump was pressed.
 */
export type ArcadeCabinetInputs =
  | { station: 'hopper'; inputs: HopperInputWire[] }
  | { station: 'hurdles'; inputs: number[] };

/** The last finished run at a cabinet: who (null: "someone") and what the server's replay scored. */
export interface ArcadeCabinetResult {
  player: string | null;
  score: number;
}

/**
 * A cabinet as one person in the arcade sees it. A DID they can't see (the
 * friends-of-friends mode, or a block) arrives as null: "someone". You
 * always see yourself.
 *
 * While a run is on (`playing`), and for a few seconds after it ends, the
 * view carries the run: its seed and speed, every input so far, and how far
 * the player has got (`ticks`) — a screen replays it from those and never
 * steps past `ticks`. Otherwise those are null / empty and the screen shows
 * its attract mode.
 */
export type ArcadeCabinetView = ArcadeCabinetInputs & {
  /**
   * Where `inputs` starts in the run's log. 0 is the whole log (when you walk
   * in, or ask); updates after that carry only what's new since the last one,
   * so keep what came before (`mergeCabinetView`).
   */
  from: number;
  /** Who's playing, or just played (null: nobody, or "someone"). */
  player: string | null;
  /** A run is on right now. */
  playing: boolean;
  difficulty: ArcadeCabinetDifficulty | null;
  seed: number | null;
  /** The player has played this many ticks: the inputs are complete up to here. */
  ticks: number;
  /** When the run began, in the server's clock (ms). */
  startedAt: number | null;
  /** The server's clock when this was sent (ms): with `startedAt`, how long the run's been going. */
  serverNow: number;
  last: ArcadeCabinetResult | null;
};

/**
 * Playing at a cabinet, from the player's own client (only from inside the
 * arcade). `look` asks how the cabinet stands. `start` puts your run on the
 * screen: `runId` is the ticket `/api/games/start` gave you, which the server
 * peeks (it stays yours to submit) for the seed and speed. `input` adds what
 * you've pressed since the last batch, how far you've played (`ticks`), and
 * how many inputs came before it (`from`: a batch lost on the way shows).
 * `end` says the run's over; the score shown is the server's own replay of
 * the inputs, never `score`.
 */
export type ArcadeCabinetMessage = WsMessageBase & { type: 'arcade_cabinet' } & (
    | { action: 'look'; station: ArcadeCabinetId }
    | { action: 'start'; station: ArcadeCabinetId; runId: string }
    | ({ action: 'input'; ticks: number; from: number } & ArcadeCabinetInputs)
    | { action: 'end'; station: ArcadeCabinetId; score: number }
  );

/**
 * Fold a cabinet update into what you had: the log so far, plus what's new.
 * Null when it can't follow on (a different run, or an update missed): ask
 * for the cabinet again (`look`), which sends the whole log.
 */
export function mergeCabinetView(
  had: ArcadeCabinetView | undefined,
  next: ArcadeCabinetView,
): ArcadeCabinetView | null {
  if (next.from === 0) return next;
  const same =
    had !== undefined &&
    had.station === next.station &&
    had.seed === next.seed &&
    had.startedAt === next.startedAt;
  if (!same || next.from > had.inputs.length) return null;
  const keep = had.inputs.length - next.from;
  if (had.station === 'hopper' && next.station === 'hopper') {
    return { ...next, from: 0, inputs: [...had.inputs, ...next.inputs.slice(keep)] };
  }
  if (had.station === 'hurdles' && next.station === 'hurdles') {
    return { ...next, from: 0, inputs: [...had.inputs, ...next.inputs.slice(keep)] };
  }
  return null;
}
