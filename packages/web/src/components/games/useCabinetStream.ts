import { useCallback, useEffect, useRef } from 'react';
import {
  ARCADE_CABINET_BROADCAST_MS,
  ARCADE_CABINET_MAX_BATCH,
  type ArcadeCabinetInputs,
} from '@protoimsg/shared';

/**
 * Where a scored run played at an arcade cabinet goes, so the arcade can
 * watch it live on the cabinet's wall screen. Only ever inputs — the run's
 * ticket, what was pressed and when, and that it ended — never a picture.
 * Practice mode and the games page have none.
 */
export interface CabinetLink {
  /** A run began (tick 0 is now), on this run ticket from `/api/games/start`. */
  onRunStart: (runId: string) => void;
  /** What was pressed since the last batch, how many ticks have been played, and how many inputs went before. */
  onInputs: (batch: ArcadeCabinetInputs, ticks: number, from: number) => void;
  /** The run's over (the score's only a claim: the server replays the inputs). */
  onRunEnd: (score: number) => void;
}

/**
 * Streams a run's input log to a cabinet link while it's played: a batch
 * about every quarter second (empty ones too, as a heartbeat), the rest when
 * the run ends. With no link, every call does nothing.
 */
export function useCabinetStream<E>(
  link: CabinetLink | undefined,
  wrap: (inputs: E[]) => ArcadeCabinetInputs,
  /** How many ticks the run has played (null: no run). */
  ticks: () => number | null,
) {
  const linkRef = useRef(link);
  linkRef.current = link;
  const wrapRef = useRef(wrap);
  wrapRef.current = wrap;
  const ticksRef = useRef(ticks);
  ticksRef.current = ticks;
  const liveRef = useRef(false);
  const pendingRef = useRef<E[]>([]);
  /** Inputs sent so far this run. */
  const sentRef = useRef(0);

  const flush = useCallback((played: number) => {
    const l = linkRef.current;
    if (!l) return;
    const pending = pendingRef.current;
    pendingRef.current = [];
    // A batch has a size limit; a backgrounded tab can owe more than one.
    do {
      const batch = pending.splice(0, ARCADE_CABINET_MAX_BATCH);
      l.onInputs(wrapRef.current(batch), played, sentRef.current);
      sentRef.current += batch.length;
    } while (pending.length > 0);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      const played = ticksRef.current();
      if (liveRef.current && played !== null) flush(played);
    }, ARCADE_CABINET_BROADCAST_MS);
    return () => {
      clearInterval(timer);
      // Closed mid-run: it's over (unfinished, so it won't count as a result).
      if (liveRef.current) {
        liveRef.current = false;
        linkRef.current?.onRunEnd(0);
      }
    };
  }, [flush]);

  /** A run began on this ticket (none: practice, nothing's sent). */
  const begin = useCallback((runId: string | undefined) => {
    const l = linkRef.current;
    if (!l || !runId) return;
    pendingRef.current = [];
    sentRef.current = 0;
    liveRef.current = true;
    l.onRunStart(runId);
  }, []);

  /** An input was logged. */
  const push = useCallback((e: E) => {
    if (liveRef.current) pendingRef.current.push(e);
  }, []);

  /** The run ended: the last inputs, then the end. */
  const finish = useCallback(
    (score: number, played: number) => {
      if (!liveRef.current) return;
      flush(played);
      liveRef.current = false;
      linkRef.current?.onRunEnd(score);
    },
    [flush],
  );

  return { begin, push, finish };
}
