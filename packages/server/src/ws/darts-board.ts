import type { WebSocket } from 'ws';
import {
  dartsAfterThrow,
  dartsForfeit,
  dartsTimeout,
  newDartsGame,
  throwDart,
  DARTS_AIM_MAX,
  DARTS_MAX_POWER,
  type DartsGame,
} from '@protoimsg/game-sim';
import {
  DARTS_FLIGHT_MS,
  DARTS_MAX_QUEUE,
  DARTS_MAX_SEATS,
  DARTS_MIN_PLAYERS,
  DARTS_OPEN_START_MS,
  DARTS_RECONNECT_MS,
  DARTS_START_SCORES,
  DARTS_TURN_MS,
  type DartHitWire,
  type DartsBoardView,
  type DartsGameWire,
  type DartsMessage,
  type DartsStartScore,
  type DartThrowWire,
} from '@protoimsg/shared';
import type { PoolHost } from './pool-table.js';

/**
 * The arcade's dartboard: seats, the waitlist, and the leg, run the way the
 * pool table is. The server is the referee — a player sends only where the
 * crosshair was and how hard they threw; where the dart lands and what it
 * scores is worked out here with the same code the clients run. Everyone in
 * the arcade is told.
 *
 * Two to four play, each for themselves. Winner stays on: when a leg ends the
 * winner keeps seat 0, the rest go to the back of the waitlist, and the next
 * players come up off it. Seat 0 picks 301 or 501 and starts; if they leave
 * it too long, anyone seated may start, so nobody can hold the board. Someone
 * who leaves mid-game drops out and the others play on — the last one left
 * wins. A player whose connection drops mid-game keeps their seat for a while.
 *
 * Safety: two people with a block between them are never seated in the same
 * game (the later one waits on the list; a block made mid-game ends it with
 * no winner, so blocking can't win a game), and each viewer sees anyone they
 * couldn't see in the arcade as "someone" (null).
 */
export class DartsBoard {
  private startScore: DartsStartScore = 501;
  /** Who's seated. During a game a seat keeps its place: someone who leaves becomes null. */
  private seats: (string | null)[] = [];
  private queue: string[] = [];
  private game: DartsGame | null = null;
  private seq = 0;
  private lastThrow: DartsBoardView['lastThrow'] = null;
  private lastWinner: string | null = null;
  /** How many played the last game: the next one fills back up to it. */
  private lastSize: number | null = null;
  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  private turnEndsAt: number | null = null;
  /** Seated players whose connection dropped mid-game, and when their seat goes. */
  private parked = new Map<string, ReturnType<typeof setTimeout>>();
  /** Between games: once seat 0 has waited long enough, anyone seated may start. */
  private openStart = false;
  private openTimer: ReturnType<typeof setTimeout> | null = null;
  /** The line-up the open-start clock is counting for. */
  private openFor: string | null = null;

  constructor(private host: PoolHost) {}

  /** Someone walked into the arcade: show them the board. */
  greet(ws: WebSocket, did: string): void {
    // Back after a dropped connection: the seat's still theirs.
    const parked = this.parked.get(did);
    if (parked) {
      clearTimeout(parked);
      this.parked.delete(did);
    }
    this.host.send(ws, { type: 'darts_state', data: this.view(ws, did) });
  }

  command(ws: WebSocket, did: string, msg: DartsMessage): void {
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
      case 'startScore':
        // Seat 0's to choose, between games.
        if (this.seats[0] !== did || this.game) return;
        if (!DARTS_START_SCORES.includes(msg.startScore)) return;
        this.startScore = msg.startScore;
        break;
      case 'throw':
        if (!this.throwOne(did, msg.seq, msg.throw)) {
          // Out of step (a stale throw, not your turn): resync just this socket.
          this.greet(ws, did);
          return;
        }
        break;
    }
    this.broadcast();
  }

  /** Someone left the arcade (their last socket there): off the board and the list. */
  leaveArcade(did: string): void {
    if (!this.seats.includes(did) && !this.queue.includes(did)) return;
    if (this.game && this.seats.includes(did)) {
      // Mid-game: hold the seat a while (their clock still runs), in case it was the connection.
      if (!this.parked.has(did)) {
        this.parked.set(
          did,
          setTimeout(() => {
            this.parked.delete(did);
            this.remove(did);
            this.broadcast();
          }, DARTS_RECONNECT_MS),
        );
      }
      return;
    }
    this.remove(did);
    this.broadcast();
  }

  /**
   * Blocks or visibility changed: keep blocked people apart, and re-send every
   * view. A block between two players still in a game ends it with no winner —
   * stepping away from someone is never a way to win.
   */
  recheck(): void {
    if (this.game && this.clash()) this.abandonGame();
    for (let b = this.clash(); b; b = this.clash()) {
      // The one seated later steps back onto the list.
      this.seats.splice(this.seats.indexOf(b), 1);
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
    this.lastWinner = null;
    this.clearTurn();
    this.seats = this.seats.filter((s): s is string => s !== null);
  }

  /** Tell everyone in the arcade how the board stands (each as they may see it). */
  broadcast(): void {
    this.armOpenStart();
    for (const { ws, did } of this.host.watchers()) {
      this.host.send(ws, { type: 'darts_state', data: this.view(ws, did) });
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
   * Seat 0 starts — but if they leave a ready board waiting, after a while
   * anyone seated may. The clock restarts whenever the line-up changes.
   */
  private armOpenStart(): void {
    const ready = !this.game && this.seats.length >= DARTS_MIN_PLAYERS;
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
    }, DARTS_OPEN_START_MS);
  }

  // ── Seats and the list ────────────────────────────────────────────────

  private join(did: string): void {
    if (this.seats.includes(did) || this.queue.includes(did)) return;
    const blockedHere = this.seats.some((s) => s !== null && this.host.blocked(s, did));
    const room = this.seats.length < (this.lastSize ?? DARTS_MAX_SEATS);
    if (!this.game && room && !blockedHere) this.seats.push(did);
    else if (this.queue.length < DARTS_MAX_QUEUE) this.queue.push(did);
  }

  /** Off the list, or up from the board (dropping out of a game in progress). */
  private remove(did: string): void {
    this.queue = this.queue.filter((d) => d !== did);
    const seat = this.seats.indexOf(did);
    if (seat < 0) return;
    if (this.game) this.dropOut(this.game, seat);
    else this.seats.splice(seat, 1);
    this.settle();
  }

  /** A player's gone mid-game: the others play on, or the last one left wins. */
  private dropOut(game: DartsGame, seat: number): void {
    this.seats[seat] = null;
    this.game = dartsForfeit(game, seat);
    if (this.game.winner !== null) this.endGame();
    // Only a new thrower gets a new clock: someone else leaving doesn't buy time.
    else if (this.game.turn !== game.turn) this.startTurn();
  }

  /** Between games, fill empty seats from the head of the list (never next to a block). */
  private settle(): void {
    if (this.game) return;
    // An empty board starts over: up to four can sit down again.
    if (this.seats.length === 0 && this.queue.length === 0) this.lastSize = null;
    const target = this.lastSize ?? DARTS_MAX_SEATS;
    for (let i = 0; i < this.queue.length && this.seats.length < target; ) {
      const did = this.queue[i];
      if (!did) break;
      if (this.seats.some((s) => s !== null && this.host.blocked(s, did))) {
        i++;
        continue;
      }
      this.queue.splice(i, 1);
      this.seats.push(did);
    }
  }

  // ── The game ──────────────────────────────────────────────────────────

  private start(did: string): void {
    if (this.game) return;
    if (this.seats[0] !== did && !(this.openStart && this.seats.includes(did))) return;
    const players = this.seats.length;
    if (players < DARTS_MIN_PLAYERS || players > DARTS_MAX_SEATS) return;
    this.game = newDartsGame(players, this.startScore);
    this.lastThrow = null;
    this.lastWinner = null;
    this.lastSize = players;
    this.startTurn();
  }

  /** Throw a dart. False when it isn't theirs to throw (the caller resyncs them). */
  private throwOne(did: string, seq: number, dart: DartThrowWire): boolean {
    const game = this.game;
    if (!game || this.seats[game.turn] !== did || seq !== this.seq) return false;
    const clean = cleanThrow(dart);
    if (!clean) return false;
    const hit = throwDart(clean);
    this.game = dartsAfterThrow(game, hit);
    this.seq++;
    this.lastThrow = { seq: this.seq, seat: game.turn, throw: clean, hit };
    if (this.game.winner !== null) this.endGame();
    // The next dart's clock starts once this one has landed on screen.
    else this.startTurn(DARTS_FLIGHT_MS);
    return true;
  }

  /** The winner stays on; everyone else goes to the back of the list; the next players come up. */
  private endGame(): void {
    const game = this.game;
    if (!game || game.winner === null) return;
    const winner = this.seats[game.winner] ?? null;
    this.lastWinner = winner;
    for (const d of this.seats) {
      if (d !== null && d !== winner && !this.queue.includes(d)) this.queue.push(d);
    }
    this.seats = winner === null ? [] : [winner];
    this.game = null;
    this.clearTurn();
    this.settle();
  }

  private startTurn(flightMs = 0): void {
    this.clearTurn();
    if (!this.game) return;
    const ms = DARTS_TURN_MS + flightMs;
    this.turnEndsAt = Date.now() + ms;
    this.turnTimer = setTimeout(() => {
      this.turnTimer = null;
      if (!this.game) return;
      this.game = dartsTimeout(this.game);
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

  /** The board as the person on `ws` may see it. */
  private view(ws: WebSocket, viewer: string): DartsBoardView {
    const shown = (did: string | null): string | null =>
      did !== null && (did === viewer || this.host.canSee(ws, did)) ? did : null;
    const seat = this.seats.indexOf(viewer);
    const queued = this.queue.indexOf(viewer);
    const last = this.lastThrow;
    return {
      startScore: this.startScore,
      seats: this.seats.map(shown),
      queue: this.queue.map(shown),
      you: { seat: seat >= 0 ? seat : null, queued: queued >= 0 ? queued : null },
      game: this.game ? gameToWire(this.game) : null,
      seq: this.seq,
      lastThrow: last ? { ...last, throw: { ...last.throw }, hit: { ...last.hit } } : null,
      turnMsLeft: this.turnEndsAt === null ? null : Math.max(0, this.turnEndsAt - Date.now()),
      lastWinner: this.lastWinner === null ? null : { did: shown(this.lastWinner) },
      openStart: this.openStart,
    };
  }
}

/** A copy of the leg to send: nothing in it is the board's own. */
function gameToWire(g: DartsGame): DartsGameWire {
  const copy = (hits: DartHitWire[]) => hits.map((h) => ({ ...h }));
  return {
    ...g,
    scores: [...g.scores],
    out: [...g.out],
    visit: copy(g.visit),
    darts: [...g.darts],
    lastVisit: g.lastVisit ? { ...g.lastVisit, hits: copy(g.lastVisit.hits) } : null,
  };
}

/** A throw's fields, bounded and made whole numbers — or null if it's nonsense. */
function cleanThrow(dart: DartThrowWire): DartThrowWire | null {
  if (![dart.aimX, dart.aimY, dart.power].every((v) => Number.isFinite(v))) return null;
  const aimX = Math.round(dart.aimX);
  const aimY = Math.round(dart.aimY);
  const power = Math.round(dart.power);
  if (Math.abs(aimX) > DARTS_AIM_MAX || Math.abs(aimY) > DARTS_AIM_MAX) return null;
  if (power < 1 || power > DARTS_MAX_POWER) return null;
  return { aimX, aimY, power };
}
