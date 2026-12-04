import type { WebSocket } from 'ws';
import { MAX_TICKS, simulate, simulateHurdles } from '@protoimsg/game-sim';
import {
  ARCADE_CABINET_BROADCAST_MS,
  ARCADE_CABINET_FINISH_MS,
  ARCADE_CABINET_IDLE_MS,
  POOL_RECONNECT_MS,
  type ArcadeCabinetDifficulty,
  type ArcadeCabinetId,
  type ArcadeCabinetInputs,
  type ArcadeCabinetResult,
  type ArcadeCabinetView,
  type HopperInputWire,
} from '@protoimsg/shared';
import { createLogger } from '../logger.js';
import type { PoolHost } from './pool-table.js';

const log = createLogger('arcade-cabinet');

/** What a cabinet needs from the arcade it stands in: the same as the pool table. */
export type ArcadeCabinetHost = PoolHost;

/** The run tickets `/api/games/start` hands out, read without spending them. */
export interface CabinetRuns {
  peek(runId: string): Promise<{ seed: number; did: string; system: string } | null>;
}

/** The most inputs a run can have: the same as a score submission (`games/router.ts`). */
export const CABINET_MAX_INPUTS = 20_000;
/** More input batches than this in a second isn't a game being played: the run's off the screen. */
export const CABINET_MAX_BATCHES_PER_SECOND = 20;
/** A player whose connection drops mid-run keeps the screen this long (the pool table's grace). */
export const CABINET_RECONNECT_MS = POOL_RECONNECT_MS;

const FRAME_MS = 1000 / 60;
/** As at score submission: a real run can't have played much faster than 60 ticks a second. */
const MIN_TIME_FACTOR = 0.8;
/** The player's tick 0 is before their `start` reaches us: this much slack for the trip. */
const START_SLACK_MS = 2_000;
/** Ticks past the last batch's that the end of a run may replay to (its last frame). */
const END_SLACK_TICKS = 2;

/**
 * A batch can't hold many more inputs than the ticks it covers: about two
 * changes a tick (both keys), and a little slack for presses while the game
 * wasn't stepping. Keeps a run's log growing at a player's pace, not a flood's.
 */
const INPUTS_PER_TICK = 2;
const INPUT_SLACK = 8;

/** A run on the screen. */
interface Run {
  did: string;
  /** The socket playing it (a second tab of theirs can't feed it). */
  ws: WebSocket;
  /** How much of the log everyone in the arcade has been sent. */
  sent: number;
  difficulty: ArcadeCabinetDifficulty;
  seed: number;
  /** When `start` arrived (ms). */
  startedAt: number;
  inputs: ArcadeCabinetInputs;
  /** How far the player has played: the inputs are complete up to here. */
  ticks: number;
  /** Still being played (false: it's over, and stays up a few seconds). */
  live: boolean;
  /** Input batches in the current second, to tell a player from a flood. */
  batchWindow: number;
  batches: number;
}

/**
 * One of the arcade's scored cabinets (Hopper or Hurdles), watched live on
 * its wall screen. Nothing the player sees travels — no pictures, no video:
 * the player's client sends only its inputs, and every screen in the arcade
 * runs the same deterministic sim from the run's seed to draw it.
 *
 * A run goes up when its player sends the run ticket `/api/games/start` gave
 * them: the ticket is peeked here, not spent (the score is still theirs to
 * submit), and the seed and speed come from it, never from the message.
 * Inputs only ever add to what's there, in order and within what the clock
 * allows; anything else takes the run off the screen. The score shown when it
 * ends is this server's own replay of those inputs.
 *
 * One player at a time: someone else's `start` while a run is on is refused.
 * The run comes off if its player goes quiet, or leaves the arcade (after the
 * pool table's grace, in case it was the connection).
 *
 * Safety, as at the arcade's other machines: each viewer sees anyone they
 * couldn't see in the arcade as "someone" (null).
 */
export class ArcadeCabinet {
  private run: Run | null = null;
  private last: { did: string; score: number } | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private finishTimer: ReturnType<typeof setTimeout> | null = null;
  private parkTimer: ReturnType<typeof setTimeout> | null = null;
  private broadcastTimer: ReturnType<typeof setTimeout> | null = null;
  private lastBroadcast = 0;

  constructor(
    private host: ArcadeCabinetHost,
    readonly station: ArcadeCabinetId,
  ) {}

  /** Someone walked into the arcade (or asked): show them the cabinet. */
  greet(ws: WebSocket, did: string): void {
    // Back after a dropped connection: the run's still theirs, played from here.
    if (this.parkTimer && this.run?.did === did) {
      clearTimeout(this.parkTimer);
      this.parkTimer = null;
      this.run.ws = ws;
      this.heard();
    }
    // The whole log so far: they've had none of it.
    this.host.send(ws, { type: 'arcade_cabinet_state', data: this.view(ws, did, 0) });
  }

  /**
   * Put `did`'s run on the screen. False when it isn't theirs to put there:
   * not their ticket, not this game's, spent or expired, or someone else is
   * playing. `stillHere` is checked again once the ticket has been read.
   */
  async start(
    ws: WebSocket,
    did: string,
    runId: string,
    runs: CabinetRuns,
    stillHere: () => boolean,
  ): Promise<boolean> {
    if (this.busyFor(did)) return false;
    const ticket = await runs.peek(runId);
    if (!ticket || ticket.did !== did) return false;
    const match = /^(hopper|hurdles)_(fast|faster)$/.exec(ticket.system);
    if (match?.[1] !== this.station) return false;
    // Reading the ticket took a moment: someone may have stepped up, or they may have left.
    if (this.busyFor(did) || !stillHere()) return false;
    this.clearRunTimers();
    this.run = {
      did,
      ws,
      sent: 0,
      difficulty: match[2] as ArcadeCabinetDifficulty,
      seed: ticket.seed >>> 0,
      startedAt: Date.now(),
      inputs: this.noInputs(),
      ticks: 0,
      live: true,
      batchWindow: 0,
      batches: 0,
    };
    this.heard();
    this.changed();
    return true;
  }

  /**
   * More of `did`'s run: what they've pressed since the last batch, and how
   * far they've played. False (and nothing changes) when there's no run of
   * theirs on; a batch that doesn't follow on from the last, or that the
   * clock says couldn't have been played yet, takes the run off the screen.
   */
  input(
    ws: WebSocket,
    did: string,
    ticks: number,
    from: number,
    batch: ArcadeCabinetInputs,
  ): boolean {
    const run = this.run;
    if (!run?.live || run.did !== did || run.ws !== ws) return false;
    const now = Date.now();
    if (now - run.batchWindow >= 1000) {
      run.batchWindow = now;
      run.batches = 0;
    }
    run.batches++;
    const moved = ticks !== run.ticks || batch.inputs.length > 0;
    if (
      run.batches > CABINET_MAX_BATCHES_PER_SECOND ||
      // A batch lost on the way (a dropped connection): what's here isn't the run played.
      from !== run.inputs.inputs.length ||
      !this.append(run, ticks, batch, now)
    ) {
      log.debug({ did, station: this.station }, 'cabinet run dropped: inputs out of order');
      this.drop();
      return true;
    }
    this.heard();
    // Nothing new (a heartbeat): nothing to tell anyone.
    if (moved) this.changed();
    return true;
  }

  /**
   * `did`'s run is over. The last result is what the inputs score on this
   * server's sim (the `score` they sent is only compared, never shown), and
   * only for a run that ends within the time it's been played.
   */
  end(ws: WebSocket, did: string, claimed: number): boolean {
    const run = this.run;
    if (!run?.live || run.did !== did || run.ws !== ws) return false;
    const elapsed = Date.now() - run.startedAt + START_SLACK_MS;
    // Only as far as was played (and sent): past that, nobody's inputs are
    // known, and a run left alone would "die" in time nobody played (at the
    // cost of up to an hour's replay). A tick's slack for the last frame.
    const cap = Math.min(
      MAX_TICKS,
      Math.ceil(elapsed / (FRAME_MS * MIN_TIME_FACTOR)),
      run.ticks + END_SLACK_TICKS,
    );
    const result =
      run.inputs.station === 'hopper'
        ? simulate(run.seed, run.difficulty, run.inputs.inputs, cap)
        : simulateHurdles(run.seed, run.difficulty, run.inputs.inputs, cap);
    this.clearRunTimers();
    if (!result.died) {
      // Still alive at the cap: not a run that was played to its end.
      this.drop();
      return true;
    }
    if (result.score !== claimed) {
      // An honest run always agrees: this log isn't the run played (or isn't honest).
      log.debug(
        { did, station: this.station, claimed, score: result.score },
        'cabinet run dropped: claimed score differs from the replay',
      );
      this.drop();
      return true;
    }
    this.last = { did, score: result.score };
    // Stays up a few seconds, through to the tick it ended on, so screens can play it out.
    run.live = false;
    run.ticks = result.ticks;
    this.finishTimer = setTimeout(() => {
      this.finishTimer = null;
      if (this.run === run) this.run = null;
      this.changed();
    }, ARCADE_CABINET_FINISH_MS);
    this.changed();
    return true;
  }

  /** Someone left the arcade (their last socket there): their run comes off, after a grace. */
  leaveArcade(did: string): void {
    if (this.run?.did !== did) return;
    if (!this.run.live) {
      // Over anyway: just not "who's playing" any more.
      this.run = null;
      this.clearRunTimers();
      this.changed();
      return;
    }
    if (this.parkTimer) return;
    // Gone quiet because they're gone: the grace below decides, not the idle timer.
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.parkTimer = setTimeout(() => {
      this.parkTimer = null;
      if (this.run?.did === did) this.drop();
    }, CABINET_RECONNECT_MS);
  }

  /** Blocks or visibility changed: who's "someone" may have too. */
  recheck(): void {
    this.changed();
  }

  /** Tell everyone in the arcade how the cabinet stands, now (each as they may see it). */
  broadcast(): void {
    if (this.broadcastTimer) clearTimeout(this.broadcastTimer);
    this.broadcastTimer = null;
    this.lastBroadcast = Date.now();
    // Only what's new since the last one (a late arrival was greeted with the lot).
    const run = this.run;
    const from = run?.sent ?? 0;
    for (const { ws, did } of this.host.watchers()) {
      this.host.send(ws, { type: 'arcade_cabinet_state', data: this.view(ws, did, from) });
    }
    if (run) run.sent = run.inputs.inputs.length;
  }

  dispose(): void {
    this.clearRunTimers();
    if (this.broadcastTimer) clearTimeout(this.broadcastTimer);
    this.broadcastTimer = null;
  }

  // ── The run ───────────────────────────────────────────────────────────

  /** Someone other than `did` has a run on. */
  private busyFor(did: string): boolean {
    return this.run?.live === true && this.run.did !== did;
  }

  /** Add a batch if it follows on from what's there. False if it doesn't (nothing's added). */
  private append(run: Run, ticks: number, batch: ArcadeCabinetInputs, now: number): boolean {
    if (batch.station !== run.inputs.station) return false;
    if (!Number.isInteger(ticks) || ticks < run.ticks || ticks > MAX_TICKS) return false;
    // No further than the time since `start` could have played.
    const allowed = Math.ceil(
      (now - run.startedAt + START_SLACK_MS) / (FRAME_MS * MIN_TIME_FACTOR),
    );
    if (ticks > allowed) return false;
    if (run.inputs.inputs.length + batch.inputs.length > CABINET_MAX_INPUTS) return false;
    if (batch.inputs.length > (ticks - run.ticks) * INPUTS_PER_TICK + INPUT_SLACK) return false;
    if (batch.station === 'hopper' && run.inputs.station === 'hopper') {
      let lastT = run.inputs.inputs.at(-1)?.t ?? -1;
      const fresh: HopperInputWire[] = [];
      for (const e of batch.inputs) {
        // Ascending (a change per tick at most is the game's, but equal is the log format's).
        if (!Number.isInteger(e.t) || e.t < lastT || e.t > ticks) return false;
        fresh.push({ t: e.t, l: e.l, r: e.r });
        lastT = e.t;
      }
      run.inputs.inputs.push(...fresh);
    } else if (batch.station === 'hurdles' && run.inputs.station === 'hurdles') {
      // Jump ticks, strictly ascending: at most one press a tick.
      let lastT = run.inputs.inputs.at(-1) ?? -1;
      for (const t of batch.inputs) {
        if (!Number.isInteger(t) || t <= lastT || t > ticks) return false;
        lastT = t;
      }
      run.inputs.inputs.push(...batch.inputs);
    }
    run.ticks = ticks;
    return true;
  }

  /** An empty log in this game's format. */
  private noInputs(): ArcadeCabinetInputs {
    return this.station === 'hopper'
      ? { station: 'hopper', inputs: [] }
      : { station: 'hurdles', inputs: [] };
  }

  /** Take the run off the screen with no result. */
  private drop(): void {
    this.run = null;
    this.clearRunTimers();
    this.changed();
  }

  /** The player was heard from: the run's not idle. */
  private heard(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    const run = this.run;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.run === run && run?.live) this.drop();
    }, ARCADE_CABINET_IDLE_MS);
  }

  private clearRunTimers(): void {
    for (const t of [this.idleTimer, this.finishTimer, this.parkTimer]) if (t) clearTimeout(t);
    this.idleTimer = null;
    this.finishTimer = null;
    this.parkTimer = null;
  }

  /** Something changed: tell the arcade, no more than about four times a second. */
  private changed(): void {
    if (this.broadcastTimer) return;
    const wait = this.lastBroadcast + ARCADE_CABINET_BROADCAST_MS - Date.now();
    if (wait <= 0) {
      this.broadcast();
      return;
    }
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = null;
      this.broadcast();
    }, wait);
  }

  // ── Views ─────────────────────────────────────────────────────────────

  /** The run's inputs from `from` on. */
  private inputsFrom(run: Run, from: number): ArcadeCabinetInputs {
    return run.inputs.station === 'hopper'
      ? { station: 'hopper', inputs: run.inputs.inputs.slice(from) }
      : { station: 'hurdles', inputs: run.inputs.inputs.slice(from) };
  }

  /** The cabinet as the person on `ws` may see it, with the run's inputs from `from` on. */
  private view(ws: WebSocket, viewer: string, from: number): ArcadeCabinetView {
    const shown = (did: string): string | null =>
      did === viewer || this.host.canSee(ws, did) ? did : null;
    const run = this.run;
    const last: ArcadeCabinetResult | null = this.last
      ? { player: shown(this.last.did), score: this.last.score }
      : null;
    const serverNow = Date.now();
    if (!run) {
      return {
        ...this.noInputs(),
        from: 0,
        player: null,
        playing: false,
        difficulty: null,
        seed: null,
        ticks: 0,
        startedAt: null,
        serverNow,
        last,
      };
    }
    return {
      ...this.inputsFrom(run, from),
      from,
      player: shown(run.did),
      playing: run.live,
      difficulty: run.difficulty,
      seed: run.seed,
      ticks: run.ticks,
      startedAt: run.startedAt,
      serverNow,
      last,
    };
  }
}
