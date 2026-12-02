import type { WebSocket } from 'ws';
import {
  makeSeed,
  playBasketballShot,
  playSkeeRoll,
  BB_ANGLE_MAX,
  BB_ANGLE_MIN,
  BB_MAX_POWER,
  SKEE_AIM_MAX,
  SKEE_MAX_POWER,
} from '@protoimsg/game-sim';
import {
  ARCADE_RACE_COUNTDOWN_MS,
  ARCADE_RACE_LANES,
  ARCADE_RACE_MAX_QUEUE,
  ARCADE_RACE_RECONNECT_MS,
  ARCADE_RACE_SETTLE_MS,
  BASKETBALL_HOT_MS,
  BASKETBALL_ROUND_MS,
  BASKETBALL_SHOT_GAP_MS,
  SKEE_BALL_BALLS,
  SKEE_BALL_ROLL_GAP_MS,
  SKEE_BALL_ROUND_MS,
  type ArcadeRaceGame,
  type ArcadeRaceView,
  type ArcadeThrowWire,
  type BasketballShotWire,
  type ServerMessage,
  type SkeeBallRollWire,
} from '@protoimsg/shared';
import type { PoolHost } from './pool-table.js';

/** What a race machine needs from the arcade it stands in: the same as the pool table. */
export type ArcadeRaceHost = PoolHost;

/** Something asked of a race machine, once the message has been checked. */
export type ArcadeRaceCommand<I> =
  | { action: 'look' | 'join' | 'leave' | 'start' }
  | { action: 'play'; round: number; input: I };

/** What makes one machine skee-ball and another basketball. */
export interface ArcadeRaceRules<I> {
  game: ArcadeRaceGame;
  /** Throws each per round (null: as many as the clock allows). */
  balls: number | null;
  roundMs: number;
  /** The shortest gap between one player's throws. */
  gapMs: number;
  /** An input, bounded and made whole numbers — or null if it's nonsense. */
  clean(input: I): I | null;
  /** What a throw scores, played on the sim with the server's seed (`msLeft`: on the round's clock). */
  score(input: I, seed: number, msLeft: number): number;
  /** The machine as one person sees it, as the message that carries it. */
  event(view: ArcadeRaceView<I>): ServerMessage;
}

interface Lane<I> {
  did: string;
  /** When they stepped up: of two people with a block between them, the later steps back. */
  order: number;
  inRound: boolean;
  score: number;
  thrown: number;
  last: ArcadeThrowWire<I> | null;
  /** When their last throw was played (ms), for the gap between throws. */
  lastAt: number;
}

/**
 * One of the arcade's race machines: three lanes (or hoops) side by side,
 * a waitlist, and rounds everyone at a lane plays at once. The server is the
 * referee — a player sends only how they threw; the throw is played here on
 * the same deterministic sim the clients animate it with, with a seed the
 * server rolls after it arrives, and the points are the server's.
 *
 * A round: anyone at a lane presses Start, and after a short countdown (time
 * for others to step up) everyone at a lane plays. Someone who steps up
 * mid-round waits for the next. It ends at the buzzer — or, when each player
 * has only so many balls, once they've all thrown them. Best score wins
 * (ties share it). Winner stays on: when people are waiting, everyone else in
 * the round goes to the back of the list and the next come up. A player whose
 * connection drops mid-round keeps their lane for a while.
 *
 * Safety, as at the pool table: two people with a block between them are
 * never at the machine together (the later one waits on the list; a block
 * made mid-round between two players in it calls the round off with no
 * winner, so blocking can't win), and each viewer sees anyone they couldn't
 * see in the arcade as "someone" (null).
 */
export class ArcadeRace<I> {
  private lanes: (Lane<I> | null)[] = Array.from({ length: ARCADE_RACE_LANES }, () => null);
  private queue: string[] = [];
  private phase: ArcadeRaceView<I>['phase'] = 'idle';
  private round = 0;
  private seq = 0;
  private order = 0;
  /** When the countdown or the round ends (ms), and the timer that ends it. */
  private endsAt: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastWinners: string[] | null = null;
  /** Players whose connection dropped mid-round, and when their lane goes. */
  private parked = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private host: ArcadeRaceHost,
    private rules: ArcadeRaceRules<I>,
    /** Each throw's seed (fixed in tests). */
    private seed: () => number = makeSeed,
  ) {}

  /** Someone walked into the arcade: show them the machine. */
  greet(ws: WebSocket, did: string): void {
    // Back after a dropped connection: the lane's still theirs.
    const parked = this.parked.get(did);
    if (parked) {
      clearTimeout(parked);
      this.parked.delete(did);
    }
    this.host.send(ws, this.rules.event(this.view(ws, did)));
  }

  command(ws: WebSocket, did: string, cmd: ArcadeRaceCommand<I>): void {
    switch (cmd.action) {
      case 'look':
        this.greet(ws, did);
        return;
      case 'join':
        this.join(did);
        break;
      case 'leave':
        this.remove(did);
        break;
      case 'start':
        this.start(did);
        break;
      case 'play':
        // Refused throws (too soon, not yours, a round that's over) are
        // dropped without a word: shots skip the general rate limit, so a
        // refusal must cost nothing — the player's screen already has the state.
        if (!this.play(did, cmd.round, cmd.input)) return;
        break;
    }
    this.broadcast();
  }

  /** Someone left the arcade (their last socket there): off the machine and its list. */
  leaveArcade(did: string): void {
    const lane = this.laneOf(did);
    if (lane < 0 && !this.queue.includes(did)) return;
    if (this.phase === 'playing' && this.lanes[lane]?.inRound) {
      // Mid-round: hold the lane a while (the clock still runs), in case it was the connection.
      if (!this.parked.has(did)) {
        this.parked.set(
          did,
          setTimeout(() => {
            this.parked.delete(did);
            this.remove(did);
            this.broadcast();
          }, ARCADE_RACE_RECONNECT_MS),
        );
      }
      return;
    }
    this.remove(did);
    this.broadcast();
  }

  /**
   * Blocks or visibility changed: keep blocked people apart, and re-send every
   * view. A block between two players mid-round calls it off with no winner.
   */
  recheck(): void {
    for (let pair = this.clash(); pair; pair = this.clash()) {
      const [a, b] = pair;
      if (this.phase === 'playing' && a.inRound && b.inRound) this.abandonRound();
      // The one who stepped up later goes back onto the list.
      const later = a.order > b.order ? a : b;
      this.lanes[this.laneOf(later.did)] = null;
      const parked = this.parked.get(later.did);
      if (parked) {
        // Gone from the arcade anyway: not kept on the list.
        clearTimeout(parked);
        this.parked.delete(later.did);
      } else if (!this.queue.includes(later.did)) this.queue.push(later.did);
    }
    this.checkRound();
    this.settle();
    this.broadcast();
  }

  /** Tell everyone in the arcade how the machine stands (each as they may see it). */
  broadcast(): void {
    for (const { ws, did } of this.host.watchers()) {
      this.host.send(ws, this.rules.event(this.view(ws, did)));
    }
  }

  dispose(): void {
    this.clearTimer();
    for (const t of this.parked.values()) clearTimeout(t);
    this.parked.clear();
  }

  // ── Lanes and the list ────────────────────────────────────────────────

  private laneOf(did: string): number {
    return this.lanes.findIndex((l) => l?.did === did);
  }

  /** The first two at the machine with a block between them, if any. */
  private clash(): [Lane<I>, Lane<I>] | null {
    const here = this.lanes.filter((l): l is Lane<I> => l !== null);
    for (let i = 0; i < here.length; i++) {
      for (let j = i + 1; j < here.length; j++) {
        const a = here[i];
        const b = here[j];
        if (a && b && this.host.blocked(a.did, b.did)) return [a, b];
      }
    }
    return null;
  }

  private blockedHere(did: string): boolean {
    return this.lanes.some((l) => l !== null && this.host.blocked(l.did, did));
  }

  private seat(did: string, lane: number): void {
    this.lanes[lane] = {
      did,
      order: this.order++,
      inRound: false,
      score: 0,
      thrown: 0,
      last: null,
      lastAt: 0,
    };
  }

  private join(did: string): void {
    if (this.laneOf(did) >= 0 || this.queue.includes(did)) return;
    const free = this.lanes.indexOf(null);
    if (free >= 0 && this.queue.length === 0 && !this.blockedHere(did)) this.seat(did, free);
    else if (this.queue.length < ARCADE_RACE_MAX_QUEUE) this.queue.push(did);
    this.settle();
  }

  /** Off the list, or away from their lane (giving up the round they're in). */
  private remove(did: string): void {
    this.queue = this.queue.filter((d) => d !== did);
    const lane = this.laneOf(did);
    if (lane < 0) return;
    this.lanes[lane] = null;
    const parked = this.parked.get(did);
    if (parked) clearTimeout(parked);
    this.parked.delete(did);
    this.checkRound();
    this.settle();
  }

  /** Fill free lanes from the head of the list (never next to a block). */
  private settle(): void {
    for (let i = 0; i < this.queue.length; ) {
      const free = this.lanes.indexOf(null);
      const did = this.queue[i];
      if (free < 0 || !did) break;
      if (this.blockedHere(did)) {
        i++;
        continue;
      }
      this.queue.splice(i, 1);
      this.seat(did, free);
    }
  }

  // ── Rounds ────────────────────────────────────────────────────────────

  /** Anyone at a lane may start a round, between rounds: a countdown first. */
  private start(did: string): void {
    if (this.phase !== 'idle' || this.laneOf(did) < 0) return;
    this.phase = 'countdown';
    this.arm(ARCADE_RACE_COUNTDOWN_MS, () => {
      this.beginRound();
    });
  }

  private beginRound(): void {
    const players = this.lanes.filter((l): l is Lane<I> => l !== null);
    if (players.length === 0) {
      this.phase = 'idle';
      this.clearTimer();
      return;
    }
    this.round++;
    this.lastWinners = null;
    for (const l of players) {
      l.inRound = true;
      l.score = 0;
      l.thrown = 0;
      l.last = null;
      l.lastAt = 0;
    }
    this.phase = 'playing';
    this.arm(this.rules.roundMs, () => {
      this.endRound();
    });
  }

  /** Play a throw. False when it isn't theirs to make (and nothing changes). */
  private play(did: string, round: number, input: I): boolean {
    if (this.phase !== 'playing' || round !== this.round || this.endsAt === null) return false;
    const lane = this.lanes[this.laneOf(did)];
    if (!lane?.inRound) return false;
    if (this.rules.balls !== null && lane.thrown >= this.rules.balls) return false;
    const now = Date.now();
    if (lane.lastAt > 0 && now - lane.lastAt < this.rules.gapMs) return false;
    const clean = this.rules.clean(input);
    if (!clean) return false;
    const seed = this.seed() >>> 0;
    const points = this.rules.score(clean, seed, Math.max(0, this.endsAt - now));
    this.seq++;
    lane.score += points;
    lane.thrown++;
    lane.lastAt = now;
    lane.last = { seq: this.seq, input: clean, seed, points };
    this.checkRound();
    return true;
  }

  /**
   * Mid-round, after someone throws or leaves: with nobody left in it the
   * round's off; with everyone's balls thrown, it ends once the last has landed.
   */
  private checkRound(): void {
    if (this.phase !== 'playing') return;
    const players = this.lanes.filter((l): l is Lane<I> => l?.inRound === true);
    if (players.length === 0) {
      this.abandonRound();
      return;
    }
    const balls = this.rules.balls;
    if (balls === null || !players.every((l) => l.thrown >= balls)) return;
    if (this.endsAt !== null && this.endsAt - Date.now() <= ARCADE_RACE_SETTLE_MS) return;
    this.arm(ARCADE_RACE_SETTLE_MS, () => {
      this.endRound();
    });
  }

  /** The buzzer: best score wins, and winner stays on. */
  private endRound(): void {
    this.phase = 'idle';
    this.clearTimer();
    const players = this.lanes.filter((l): l is Lane<I> => l?.inRound === true);
    const top = Math.max(0, ...players.map((l) => l.score));
    // Nobody scored: nobody won.
    const winners = top > 0 ? players.filter((l) => l.score === top) : [];
    this.lastWinners = winners.length > 0 ? winners.map((l) => l.did) : null;
    if (this.queue.length > 0) {
      for (const l of players) {
        if (winners.includes(l)) continue;
        this.lanes[this.laneOf(l.did)] = null;
        if (!this.queue.includes(l.did) && this.queue.length < ARCADE_RACE_MAX_QUEUE) {
          this.queue.push(l.did);
        }
      }
    }
    this.settle();
  }

  /** Call the round off with no winner (everyone keeps their lane). */
  private abandonRound(): void {
    this.phase = 'idle';
    this.clearTimer();
    this.lastWinners = null;
    for (const l of this.lanes) if (l) l.inRound = false;
  }

  private arm(ms: number, then: () => void): void {
    this.clearTimer();
    this.endsAt = Date.now() + ms;
    this.timer = setTimeout(() => {
      this.timer = null;
      then();
      this.broadcast();
    }, ms);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.endsAt = null;
  }

  // ── Views ─────────────────────────────────────────────────────────────

  /** The machine as the person on `ws` may see it. */
  private view(ws: WebSocket, viewer: string): ArcadeRaceView<I> {
    const shown = (did: string): string | null =>
      did === viewer || this.host.canSee(ws, did) ? did : null;
    const lane = this.laneOf(viewer);
    const queued = this.queue.indexOf(viewer);
    return {
      game: this.rules.game,
      lanes: this.lanes.map((l) =>
        l
          ? {
              did: shown(l.did),
              inRound: l.inRound,
              score: l.score,
              thrown: l.thrown,
              last: l.last,
            }
          : null,
      ),
      queue: this.queue.map(shown),
      you: { lane: lane >= 0 ? lane : null, queued: queued >= 0 ? queued : null },
      phase: this.phase,
      round: this.round,
      msLeft: this.endsAt === null ? null : Math.max(0, this.endsAt - Date.now()),
      lastWinners: this.lastWinners ? this.lastWinners.map(shown) : null,
    };
  }
}

// ── The two machines ────────────────────────────────────────────────────

function boundedInt(v: number, lo: number, hi: number): number | null {
  if (!Number.isFinite(v)) return null;
  const n = Math.round(v);
  return n < lo || n > hi ? null : n;
}

/** Skee-ball: nine balls each, against a generous clock; points as the rings say. */
export const SKEE_BALL_RULES: ArcadeRaceRules<SkeeBallRollWire> = {
  game: 'skeeBall',
  balls: SKEE_BALL_BALLS,
  roundMs: SKEE_BALL_ROUND_MS,
  gapMs: SKEE_BALL_ROLL_GAP_MS,
  clean: (roll) => {
    const aim = boundedInt(roll.aim, -SKEE_AIM_MAX, SKEE_AIM_MAX);
    const power = boundedInt(roll.power, 1, SKEE_MAX_POWER);
    return aim === null || power === null ? null : { aim, power };
  },
  score: (roll, seed) => playSkeeRoll(roll, seed).points,
  event: (data) => ({ type: 'skee_ball_state', data }),
};

/** Basketball: a shootout against the clock; two a basket, three in the last few seconds. */
export const BASKETBALL_RULES: ArcadeRaceRules<BasketballShotWire> = {
  game: 'basketball',
  balls: null,
  roundMs: BASKETBALL_ROUND_MS,
  gapMs: BASKETBALL_SHOT_GAP_MS,
  clean: (shot) => {
    const angle = boundedInt(shot.angle, BB_ANGLE_MIN, BB_ANGLE_MAX);
    const power = boundedInt(shot.power, 1, BB_MAX_POWER);
    return angle === null || power === null ? null : { angle, power };
  },
  score: (shot, seed, msLeft) => {
    if (!playBasketballShot(shot, seed).made) return 0;
    return msLeft <= BASKETBALL_HOT_MS ? 3 : 2;
  },
  event: (data) => ({ type: 'basketball_state', data }),
};
