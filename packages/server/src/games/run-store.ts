import { randomInt, randomUUID } from 'node:crypto';
import { MAX_TICKS } from '@protoimsg/game-sim';
import type { Redis } from '../redis/client.js';

/** The longest a run can be played (the sims stop at MAX_TICKS, 60 a second). */
const LONGEST_RUN_SECONDS = Math.ceil(MAX_TICKS / 60);
/** Time to submit once a run ends (slow networks, a tab left in the background). */
const SUBMIT_GRACE_SECONDS = 600;

/**
 * A run ticket is short-lived, but it must outlive the longest game anyone
 * can play, or a long run couldn't be submitted: the longest run, then
 * time to submit it.
 */
export const RUN_TTL_SECONDS = LONGEST_RUN_SECONDS + SUBMIT_GRACE_SECONDS;
const TTL_SECONDS = RUN_TTL_SECONDS;
const KEY_PREFIX = 'game:run:';

export interface PendingRun {
  seed: number;
  did: string;
  system: string;
  startedAt: number;
}

export interface IssuedRun {
  runId: string;
  seed: number;
}

/**
 * Issues and tracks server-side run tickets. Each ticket pins a seed to a
 * specific player and is single-use — consuming it (on score submission)
 * atomically deletes it, so a recorded run can never be submitted twice.
 *
 * Redis-backed when available; falls back to an in-memory map for local dev.
 */
export class RunStore {
  private readonly mem = new Map<string, { run: PendingRun; expiresAt: number }>();

  constructor(private readonly redis: Redis | null) {}

  async create(did: string, system: string): Promise<IssuedRun> {
    const runId = randomUUID();
    // Cryptographically random uint32 seed — unpredictable, so a client can
    // never precompute a favourable game before calling /start.
    const seed = randomInt(0, 0x100000000);
    const run: PendingRun = { seed, did, system, startedAt: Date.now() };
    if (this.redis) {
      await this.redis.set(KEY_PREFIX + runId, JSON.stringify(run), 'EX', TTL_SECONDS);
    } else {
      this.pruneMem();
      this.mem.set(runId, { run, expiresAt: Date.now() + TTL_SECONDS * 1000 });
    }
    return { runId, seed };
  }

  /**
   * Read a run without spending it. Lets a submission be checked (right
   * player, a log that is valid for this run's game) before the ticket is
   * consumed, so a bad request can't burn someone's run. Never a substitute
   * for consume(): only consume() makes a run single-use.
   */
  async peek(runId: string): Promise<PendingRun | null> {
    if (this.redis) {
      const raw = await this.redis.get(KEY_PREFIX + runId);
      if (!raw) return null;
      try {
        return JSON.parse(raw) as PendingRun;
      } catch {
        return null;
      }
    }
    const entry = this.mem.get(runId);
    if (!entry || entry.expiresAt < Date.now()) return null;
    return entry.run;
  }

  /** Single-use fetch — returns the run and removes it atomically. */
  async consume(runId: string): Promise<PendingRun | null> {
    if (this.redis) {
      const raw = await this.redis.getdel(KEY_PREFIX + runId);
      if (!raw) return null;
      try {
        return JSON.parse(raw) as PendingRun;
      } catch {
        return null;
      }
    }
    const entry = this.mem.get(runId);
    if (!entry) return null;
    this.mem.delete(runId);
    if (entry.expiresAt < Date.now()) return null;
    return entry.run;
  }

  private pruneMem(): void {
    const now = Date.now();
    for (const [id, entry] of this.mem) {
      if (entry.expiresAt < now) this.mem.delete(id);
    }
  }
}
