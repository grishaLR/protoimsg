import type { WebSocket } from 'ws';
import {
  PoolSim,
  newPoolGame,
  playPoolShot,
  poolAfterShot,
  poolForfeit,
  poolSide,
  poolTimeout,
  POOL_MAX_POWER,
  POOL_TIP_MAX,
  type PoolBall,
  type PoolGame,
} from '@protoimsg/game-sim';
import {
  POOL_MAX_QUEUE,
  POOL_MAX_SEATS,
  POOL_MIN_PLAYERS,
  POOL_OPEN_START_MS,
  POOL_RECONNECT_MS,
  POOL_TEAM_NAME_MAX,
  POOL_TURN_MS,
  type PoolBallWire,
  type PoolCloth,
  type PoolMessage,
  type PoolShotWire,
  type PoolTableView,
  type ServerMessage,
} from '@protoimsg/shared';
import { nameAllowed, tidyName } from '../moderation/names.js';

/**
 * What the pool table needs from the room it stands in (the arcade):
 * who's there, who may see whom, and a way to tell them things.
 */
export interface PoolHost {
  /** Everyone in the arcade, one entry per socket. */
  watchers(): Iterable<{ ws: WebSocket; did: string }>;
  /** May the person on `viewer` see `did` here (friends-of-friends, blocks)? */
  canSee(viewer: WebSocket, did: string): boolean;
  /** Is there a block, either way, between two people? */
  blocked(a: string, b: string): boolean;
  send(ws: WebSocket, msg: ServerMessage): void;
}

/** Shots aren't trusted: every field is bounded before the sim sees it. */
const AIM_LIMIT = 100_000;
/** The sim's tick: a shot that rolls N ticks plays out over N × this on every screen. */
const TICK_MS = 1000 / 60;

/**
 * The arcade's pool table: seats, the waitlist, and the game. The server is
 * the referee — a player sends only where they aimed and how hard; the
 * shot is played here with the same deterministic physics the clients run,
 * and the rules decide what happened. Everyone in the arcade is told.
 *
 * Winner stays on: when a game ends the winners keep their seats, the rest
 * go to the back of the waitlist, and the next players come up off it.
 * A winning team keeps playing together. Seat 0 racks and picks the cloth —
 * the first person at an empty table, then each game's winner; if they
 * leave it too long, anyone seated may rack, so nobody can hold the table.
 * A player whose connection drops mid-game keeps their seat for a while.
 *
 * Safety: two people with a block between them are never seated in the same
 * game (the later one waits on the list; a block made mid-game ends it with
 * no winner, so blocking can't win a game), and each viewer sees anyone they
 * couldn't see in the arcade as "someone" (null).
 */
export class PoolTable {
  private cloth: PoolCloth = 'green';
  /** Who's seated. During a game a seat keeps its place: someone who leaves becomes null. */
  private seats: (string | null)[] = [];
  private queue: string[] = [];
  private game: PoolGame | null = null;
  private sim = new PoolSim();
  private seq = 0;
  private lastShot: PoolTableView['lastShot'] = null;
  private lastWinners: string[] | null = null;
  /** How many played the last game: the next one fills back up to it. */
  private lastSize: number | null = null;
  /** Teams: each side's name (cleared when the line-up changes). */
  private teamNames: [string | null, string | null] = [null, null];
  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  private turnEndsAt: number | null = null;
  /** The last game's winning team: seated on one side again for the next. */
  private stayTogether: string[] | null = null;
  /** Seated players whose connection dropped mid-game, and when their seat goes. */
  private parked = new Map<string, ReturnType<typeof setTimeout>>();
  /** Between games: once seat 0 has waited long enough, anyone seated may rack. */
  private openStart = false;
  private openTimer: ReturnType<typeof setTimeout> | null = null;
  /** The line-up the open-start clock is counting for. */
  private openFor: string | null = null;

  constructor(private host: PoolHost) {}

  /** Someone walked into the arcade: show them the table. */
  greet(ws: WebSocket, did: string): void {
    // Back after a dropped connection: the seat's still theirs.
    const parked = this.parked.get(did);
    if (parked) {
      clearTimeout(parked);
      this.parked.delete(did);
    }
    this.host.send(ws, { type: 'pool_state', data: this.view(ws, did) });
  }

  command(ws: WebSocket, did: string, msg: PoolMessage): void {
    switch (msg.action) {
      case 'join':
        this.join(did);
        break;
      case 'leave':
        this.remove(did);
        break;
      case 'start':
        this.start(did);
        break;
      case 'cloth':
        // Seat 0's to choose, between games.
        if (this.seats[0] !== did || this.game) return;
        this.cloth = msg.cloth;
        break;
      case 'team':
        if (!this.nameTeam(did, msg.name)) {
          // Not allowed (or not yours to name): tell just them, nobody else.
          const view = this.view(ws, did);
          this.host.send(ws, {
            type: 'pool_state',
            data: { ...view, you: { ...view.you, nameRejected: true } },
          });
          return;
        }
        break;
      case 'shot':
        if (!this.shoot(did, msg.seq, msg.shot)) {
          // Out of step (a stale shot, not your turn): resync just this socket.
          this.greet(ws, did);
          return;
        }
        break;
    }
    this.broadcast();
  }

  /** Someone left the arcade (their last socket there): off the table and the list. */
  leaveArcade(did: string): void {
    if (!this.seats.includes(did) && !this.queue.includes(did)) return;
    const seat = this.seats.indexOf(did);
    const game = this.game;
    if (game && !game.winners && seat >= 0 && seat < game.players) {
      // Mid-game: hold the seat a while (their shot clock still runs), in case it was the connection.
      if (!this.parked.has(did)) {
        this.parked.set(
          did,
          setTimeout(() => {
            this.parked.delete(did);
            this.remove(did);
            this.broadcast();
          }, POOL_RECONNECT_MS),
        );
      }
      return;
    }
    this.remove(did);
    this.broadcast();
  }

  /**
   * Blocks or visibility changed: keep blocked people apart, and re-send every
   * view. A block between two players mid-game ends the game with no winner —
   * stepping away from someone is never a way to win.
   */
  recheck(): void {
    if (this.game && this.clash()) this.abandonGame();
    for (let b = this.clash(); b; b = this.clash()) {
      // The one seated later steps back onto the list.
      this.seats.splice(this.seats.indexOf(b), 1);
      this.teamNames = [null, null];
      if (!this.queue.includes(b)) this.queue.push(b);
    }
    this.settle();
    this.broadcast();
  }

  /** The later-seated of the first two seated people with a block between them, if any. */
  private clash(): string | null {
    for (let i = 0; i < this.seats.length; i++) {
      for (let j = i + 1; j < this.seats.length; j++) {
        const a = this.seats[i];
        const b = this.seats[j];
        if (a && b && this.host.blocked(a, b)) return b;
      }
    }
    return null;
  }

  /** End the game with no winner: everyone keeps their seat (until the list settles). */
  private abandonGame(): void {
    this.game = null;
    this.lastWinners = null;
    this.stayTogether = null;
    this.clearTurn();
    this.seats = this.seats.filter((s): s is string => s !== null);
  }

  /** Tell everyone in the arcade how the table stands (each as they may see it). */
  broadcast(): void {
    this.armOpenStart();
    for (const { ws, did } of this.host.watchers()) {
      this.host.send(ws, { type: 'pool_state', data: this.view(ws, did) });
    }
  }

  dispose(): void {
    this.clearTurn();
    if (this.openTimer) clearTimeout(this.openTimer);
    this.openTimer = null;
    for (const t of this.parked.values()) clearTimeout(t);
    this.parked.clear();
  }

  /**
   * Seat 0 racks — but if they leave a ready table sitting, after a while
   * anyone seated may. The clock restarts whenever the line-up changes.
   */
  private armOpenStart(): void {
    const ready = !this.game && this.seats.length >= POOL_MIN_PLAYERS;
    const key = ready ? this.seats.join(' ') : null;
    if (key === this.openFor) return;
    this.openFor = key;
    this.openStart = false;
    if (this.openTimer) clearTimeout(this.openTimer);
    this.openTimer = null;
    if (!ready) return;
    this.openTimer = setTimeout(() => {
      this.openTimer = null;
      this.openStart = true;
      this.broadcast();
    }, POOL_OPEN_START_MS);
  }

  /**
   * Name your side (teams only: three or four seated). Tidied and capped to
   * fit the table's top bar, then checked for slurs and abuse. False if it
   * isn't allowed or isn't yours to name.
   */
  private nameTeam(did: string, raw: string): boolean {
    const seat = this.seats.indexOf(did);
    const players = this.game ? this.game.players : this.seats.length;
    if (seat < 0 || players < 3 || seat >= players) return false;
    const name = tidyName(raw, POOL_TEAM_NAME_MAX);
    if (name && !nameAllowed(name)) return false;
    this.teamNames[poolSide(seat)] = name || null;
    return true;
  }

  // ── Seats and the list ────────────────────────────────────────────────

  private join(did: string): void {
    if (this.seats.includes(did) || this.queue.includes(did)) return;
    const blockedHere = this.seats.some((s) => s !== null && this.host.blocked(s, did));
    const room = this.seats.length < (this.lastSize ?? POOL_MAX_SEATS);
    if (!this.game && room && !blockedHere) {
      this.seats.push(did);
      this.teamNames = [null, null]; // a new line-up names itself
    } else if (this.queue.length < POOL_MAX_QUEUE) this.queue.push(did);
  }

  /** Off the list, or up from the table (forfeiting a game in progress). */
  private remove(did: string): void {
    this.queue = this.queue.filter((d) => d !== did);
    if (!this.seats.includes(did)) return;
    this.unseat(did);
    this.settle();
  }

  private unseat(did: string): void {
    const seat = this.seats.indexOf(did);
    if (seat < 0) return;
    if (this.game && seat < this.game.players) {
      this.seats[seat] = null;
      this.game = poolForfeit(this.game, seat);
      this.endGame();
    } else {
      this.seats.splice(seat, 1);
      this.teamNames = [null, null];
    }
  }

  /** Between games, fill empty seats from the head of the list (never next to a block). */
  private settle(): void {
    if (this.game) return;
    this.seats = this.seats.filter((s): s is string => s !== null);
    // An empty table starts over: up to four can sit down again.
    if (this.seats.length === 0 && this.queue.length === 0) this.lastSize = null;
    const target = this.lastSize ?? POOL_MAX_SEATS;
    for (let i = 0; i < this.queue.length && this.seats.length < target; ) {
      const did = this.queue[i];
      if (!did) break;
      if (this.seats.includes(did)) {
        this.queue.splice(i, 1);
        continue;
      }
      if (this.seats.some((s) => s !== null && this.host.blocked(s, did))) {
        i++;
        continue;
      }
      this.queue.splice(i, 1);
      this.seats.push(did);
      this.teamNames = [null, null];
    }
    this.seats = keepTogether(
      this.seats.filter((d): d is string => d !== null),
      this.stayTogether,
    );
  }

  // ── The game ──────────────────────────────────────────────────────────

  private start(did: string): void {
    if (this.game) return;
    if (this.seats[0] !== did && !(this.openStart && this.seats.includes(did))) return;
    const players = this.seats.length;
    if (players < POOL_MIN_PLAYERS || players > POOL_MAX_SEATS) return;
    this.game = newPoolGame(players);
    this.sim.rerack();
    this.lastShot = null;
    this.lastWinners = null;
    this.lastSize = players;
    this.stayTogether = null;
    this.startTurn();
  }

  /** Play a shot. False when it isn't theirs to take (the caller resyncs them). */
  private shoot(did: string, seq: number, shot: PoolShotWire): boolean {
    const game = this.game;
    if (!game || game.winners || this.seats[game.turn] !== did || seq !== this.seq) return false;
    const clean = cleanShot(shot);
    if (!clean) return false;
    const from = this.sim.state.balls.map(toWire);
    const isBreak = game.shots === 0;
    const result = playPoolShot(this.sim, clean);
    if (result.ticks === 0) return false;
    const onTable = new Set(
      this.sim.state.balls.filter((b) => b.n !== 0 && b.pocket === null).map((b) => b.n),
    );
    // The eight on the break is spotted again (the rules don't end the game on it).
    if (isBreak && result.pocketed.includes(8)) {
      this.sim.respotBall(8);
      onTable.add(8);
    }
    if (result.scratch) this.sim.respot();
    this.game = poolAfterShot(game, {
      firstHit: result.firstHit,
      pocketed: result.pocketed,
      onTable,
    });
    this.seq++;
    this.lastShot = { seq: this.seq, seat: game.turn, shot: clean, from };
    if (this.game.winners) this.endGame();
    // The next shooter's clock starts once this shot has finished rolling on screen.
    else this.startTurn(Math.ceil(result.ticks * TICK_MS));
    return true;
  }

  /** Winners stay on; everyone else goes to the back of the list; the next players come up. */
  private endGame(): void {
    const game = this.game;
    if (!game?.winners) return;
    const winners = game.winners
      .map((s) => this.seats[s])
      .filter((d): d is string => typeof d === 'string');
    const losers = this.seats.filter(
      (d, s): d is string => typeof d === 'string' && !game.winners?.includes(s),
    );
    this.lastWinners = winners;
    this.seats = winners;
    this.stayTogether = winners.length > 1 ? winners : null;
    this.teamNames = [null, null];
    for (const d of losers) if (!this.queue.includes(d)) this.queue.push(d);
    this.game = null;
    this.clearTurn();
    this.settle();
  }

  private startTurn(rollMs = 0): void {
    this.clearTurn();
    if (!this.game || this.game.winners) return;
    const ms = POOL_TURN_MS + rollMs;
    this.turnEndsAt = Date.now() + ms;
    this.turnTimer = setTimeout(() => {
      this.turnTimer = null;
      if (!this.game) return;
      this.game = poolTimeout(this.game);
      this.startTurn();
      this.broadcast();
    }, ms);
  }

  private clearTurn(): void {
    if (this.turnTimer) clearTimeout(this.turnTimer);
    this.turnTimer = null;
    this.turnEndsAt = null;
  }

  // ── Views ─────────────────────────────────────────────────────────────

  /** The table as the person on `ws` may see it. */
  private view(ws: WebSocket, viewer: string): PoolTableView {
    const shown = (did: string | null): string | null =>
      did !== null && (did === viewer || this.host.canSee(ws, did)) ? did : null;
    const seat = this.seats.indexOf(viewer);
    const queued = this.queue.indexOf(viewer);
    return {
      cloth: this.cloth,
      seats: this.seats.map(shown),
      queue: this.queue.map(shown),
      you: { seat: seat >= 0 ? seat : null, queued: queued >= 0 ? queued : null },
      game: this.game
        ? { ...this.game, groups: [...this.game.groups], rotation: [...this.game.rotation] }
        : null,
      teamNames: [...this.teamNames],
      balls: this.sim.state.balls.map(toWire),
      seq: this.seq,
      lastShot: this.lastShot,
      turnMsLeft: this.turnEndsAt === null ? null : Math.max(0, this.turnEndsAt - Date.now()),
      lastWinners: this.lastWinners ? this.lastWinners.map(shown) : null,
      openStart: this.openStart,
    };
  }
}

/**
 * Sides go by seat (0 2 vs 1 3), so seat a team on alternate seats: the
 * team on 0 and 2, everyone else on 1 and 3.
 */
function keepTogether(seats: string[], team: string[] | null): string[] {
  const stay = (team ?? []).filter((d) => seats.includes(d));
  if (stay.length < 2) return seats;
  const others = seats.filter((d) => !stay.includes(d));
  const out: string[] = [];
  while (stay.length || others.length) {
    const next =
      out.length % 2 === 0 ? (stay.shift() ?? others.shift()) : (others.shift() ?? stay.shift());
    if (next) out.push(next);
  }
  return out;
}

function toWire(b: PoolBall): PoolBallWire {
  return { n: b.n, x: b.x, y: b.y, pocket: b.pocket };
}

/** A shot's fields, bounded and made whole numbers — or null if it's nonsense. */
function cleanShot(shot: PoolShotWire): PoolShotWire | null {
  const fields = [shot.aimX, shot.aimY, shot.power, shot.tipX, shot.tipY];
  if (!fields.every((v) => Number.isFinite(v))) return null;
  const aimX = Math.round(shot.aimX);
  const aimY = Math.round(shot.aimY);
  const power = Math.round(shot.power);
  const tipX = Math.round(shot.tipX);
  const tipY = Math.round(shot.tipY);
  if (Math.abs(aimX) > AIM_LIMIT || Math.abs(aimY) > AIM_LIMIT) return null;
  if (power < 1 || power > POOL_MAX_POWER) return null;
  if (Math.abs(tipX) > POOL_TIP_MAX || Math.abs(tipY) > POOL_TIP_MAX) return null;
  return { aimX, aimY, power, tipX, tipY };
}
