import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ArcadeRaceGame, ArcadeRaceView, ServerMessage } from '@protoimsg/shared';
import { useDragResize } from '../../hooks/useDragResize';
import { useWebSocket } from '../../contexts/WebSocketContext';
import { useProfiles } from '../../contexts/ProfileContext';
import { isTextEntry } from '../../lib/key-focus';
import { RACE_CANVAS_H, RACE_CANVAS_W, type RaceEngine, type RaceEngineHooks } from './RaceEngine';
import { PoolSprite } from './PoolSprite';
import pool from './PoolGame.module.css';
import styles from './ArcadeRace.module.css';

/** What a race machine's window asks of the server. */
export type RaceCommand<I> =
  | { action: 'look' | 'join' | 'leave' | 'start' }
  | { action: 'throw'; round: number; input: I };

export interface ArcadeRaceWindowProps<I, P> {
  game: ArcadeRaceGame;
  /** Your DID. */
  did: string;
  /** The machine's state from a server message (null: not this machine's). */
  pick: (msg: ServerMessage) => ArcadeRaceView<I> | null;
  /** Send a command over the town's socket. */
  command: (cmd: RaceCommand<I>) => void;
  makeEngine: (canvas: HTMLCanvasElement, hooks: RaceEngineHooks<I>) => RaceEngine<I, P>;
  /** Balls each per round (null: as many as the clock allows). */
  balls: number | null;
  /** The shortest gap between your throws (the server refuses quicker ones). */
  gapMs: number;
  /** Shots in the last this-long of a round are worth more (basketball). */
  hotMs?: number;
  /** The aim buttons: [down the range, up the range]. */
  aimLabels: [string, string];
  /** What your aim reads as (e.g. "Angle 50°"), or null to leave it to the picture. */
  aimText?: (aim: number) => string | null;
  onClose: () => void;
}

const EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const;
const EDGE_CLASS: Record<(typeof EDGES)[number], string | undefined> = {
  n: pool.resizeN,
  s: pool.resizeS,
  e: pool.resizeE,
  w: pool.resizeW,
  ne: pool.resizeNE,
  nw: pool.resizeNW,
  se: pool.resizeSE,
  sw: pool.resizeSW,
};

/** `did:plc:abcd1234…` — something to show while (or if) a profile won't load. */
function shortDid(did: string): string {
  return did.length > 16 ? `${did.slice(0, 16)}…` : did;
}

/**
 * One of the arcade's race machines (skee-ball, basketball), up close, in a
 * floating window over the town like the pool table's: the three lanes on a
 * canvas, who's at each with their score beside it, and the waitlist
 * chalkboard. Take a lane, press Start (anyone at a lane can), and everyone
 * at a lane plays the round at once; best score wins, winner stays on.
 */
export function ArcadeRaceWindow<I, P>({
  game,
  did,
  pick,
  command,
  makeEngine,
  balls,
  gapMs,
  hotMs,
  aimLabels,
  aimText,
  onClose,
}: ArcadeRaceWindowProps<I, P>) {
  const { t } = useTranslation('common');
  const { subscribe, connected } = useWebSocket();
  const [view, setView] = useState<ArcadeRaceView<I> | null>(null);
  const [engineView, setEngineView] = useState({ charging: false, aim: 0 });
  /** Your last throw's result, once it's landed on screen. */
  const [result, setResult] = useState<{ points: number; total: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<RaceEngine<I, P> | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const commandRef = useRef(command);
  commandRef.current = command;
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const viewRef = useRef(view);
  viewRef.current = view;
  const makeEngineRef = useRef(makeEngine);
  makeEngineRef.current = makeEngine;
  const lastSentRef = useRef(0);
  const {
    containerRef,
    posStyle,
    sizeStyle,
    onDragStart,
    onPointerMove,
    onPointerUp,
    onResizeStart,
  } = useDragResize({
    minWidth: Math.min(420, window.innerWidth - 32),
    minHeight: 300,
    enabled: true,
  });

  // The machine's state: asked for on opening (and after a reconnect), then pushed on every change.
  useEffect(() => {
    const unsub = subscribe((msg: ServerMessage) => {
      const v = pickRef.current(msg);
      if (v) setView(v);
    });
    commandRef.current({ action: 'look' });
    return unsub;
  }, [subscribe, connected]);

  // The canvas: one engine for as long as the window's open.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = makeEngineRef.current(canvas, {
      onThrow: (input, round) => {
        // The server refuses throws closer together than this: don't send them.
        const now = Date.now();
        if (now - lastSentRef.current < gapMs) return;
        lastSentRef.current = now;
        commandRef.current({ action: 'throw', round, input });
      },
      onLanded: (lane, points, mine) => {
        if (!mine) return;
        const total = viewRef.current?.lanes[lane]?.score ?? points;
        setResult({ points, total });
      },
      onView: setEngineView,
    });
    engineRef.current = engine;
    canvas.focus();
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, [gapMs]);

  const myLane = view?.you.lane ?? null;
  const lane = myLane !== null ? (view?.lanes[myLane] ?? null) : null;
  const inRound = view?.phase === 'playing' && lane?.inRound === true;
  const ballsLeft = balls !== null && lane ? Math.max(0, balls - lane.thrown) : null;
  const canThrow = inRound && (ballsLeft === null || ballsLeft > 0);

  useEffect(() => {
    if (view) engineRef.current?.apply(view, canThrow);
  }, [view, canThrow]);

  // A new round: last round's result is old news.
  const round = view?.round ?? 0;
  useEffect(() => {
    setResult(null);
  }, [round]);

  useEffect(() => {
    // Escape closes the game — when it's the game you're in (as at the pool table).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || isTextEntry(e.target)) return;
      const focus = document.activeElement;
      const here =
        focus === null || focus === document.body || containerRef.current?.contains(focus);
      if (!here) return;
      e.preventDefault();
      closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  // The countdown or the round's clock, counted down from when the view arrived.
  const [now, setNow] = useState(() => Date.now());
  const [clockFrom, setClockFrom] = useState(() => Date.now());
  useEffect(() => {
    setClockFrom(Date.now());
    setNow(Date.now());
    if (view?.msLeft == null) return;
    const id = setInterval(() => {
      setNow(Date.now());
    }, 250);
    return () => {
      clearInterval(id);
    };
  }, [view]);
  const msLeft = view?.msLeft != null ? Math.max(0, view.msLeft - (now - clockFrom)) : null;
  const secondsLeft = msLeft !== null ? Math.ceil(msLeft / 1000) : null;
  const hot =
    hotMs !== undefined && view?.phase === 'playing' && msLeft !== null && msLeft <= hotMs;

  // Names for everyone at the machine, on its list, or just crowned.
  const dids = useMemo(() => {
    const out = new Set<string>();
    for (const l of view?.lanes ?? []) if (l?.did) out.add(l.did);
    for (const d of [...(view?.queue ?? []), ...(view?.lastWinners ?? [])]) if (d) out.add(d);
    out.delete(did);
    return [...out];
  }, [view, did]);
  const { getProfile } = useProfiles(dids);
  const nameOf = (d: string | null): string => {
    if (d === null) return t('town.race.someone');
    if (d === did) return t('town.race.you');
    const p = getProfile(d);
    return p?.displayName || p?.handle || shortDid(d);
  };

  const full = (view?.lanes ?? []).every((l) => l !== null);
  const listed = view?.you.queued != null;
  const winners = new Set(view?.lastWinners ?? []);

  const status = (): string => {
    if (!view) return '';
    if (view.phase === 'countdown') return t('town.race.countdown', { s: secondsLeft ?? 0 });
    if (view.phase === 'playing') {
      const mine = result
        ? `${t(result.points > 0 ? 'town.race.scored' : 'town.race.missed', result)} `
        : '';
      if (inRound) {
        // Skee-ball counts balls; basketball counts down to its last, hotter seconds.
        if (ballsLeft === 0) return `${mine}${t('town.skeeBall.done')}`;
        if (ballsLeft !== null) return `${mine}${t('town.skeeBall.yourTurn', { left: ballsLeft })}`;
        return `${mine}${t(hot ? 'town.basketball.hot' : 'town.basketball.yourTurn')}`;
      }
      if (lane) return t('town.race.nextRound');
      return t('town.race.watching');
    }
    if (view.lastWinners?.length) {
      const top = Math.max(...view.lanes.map((l) => (l?.inRound ? l.score : 0)));
      return t('town.race.won', { names: view.lastWinners.map(nameOf).join(' & '), score: top });
    }
    if (lane) return t('town.race.ready');
    if (listed) return t('town.race.queued', { n: (view.you.queued ?? 0) + 1 });
    if (view.lanes.some((l) => l !== null)) return t('town.race.readyOther');
    return t('town.race.open');
  };

  const send = (action: 'join' | 'leave' | 'start') => {
    command({ action });
  };

  const aimLabel = aimText?.(engineView.aim) ?? null;

  return (
    <div
      ref={containerRef}
      className={pool.window}
      style={{ ...posStyle, ...sizeStyle }}
      role="dialog"
      aria-labelledby={`${game}-title`}
      aria-describedby={`${game}-help`}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    >
      {EDGES.map((edge) => (
        <div
          key={edge}
          className={`${pool.resizeHandle} ${EDGE_CLASS[edge] ?? ''}`}
          onPointerDown={(e) => {
            onResizeStart(edge, e);
          }}
        />
      ))}
      <div
        className={pool.titleBar}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          onDragStart(e);
        }}
      >
        <h2 id={`${game}-title`} className={pool.title}>
          {t(`town.${game}.title`)}
        </h2>
        {secondsLeft !== null && view?.phase === 'playing' && (
          <span className={`${pool.count} ${hot ? styles.hot : ''}`} aria-hidden="true">
            {t('town.race.clock', { s: secondsLeft })}
          </span>
        )}
        <button
          type="button"
          className={pool.titleButton}
          aria-keyshortcuts="Escape"
          onClick={() => {
            closeRef.current();
          }}
        >
          {t('town.race.close')}
        </button>
      </div>
      <div className={pool.body}>
        <canvas
          ref={canvasRef}
          className={pool.table}
          width={RACE_CANVAS_W}
          height={RACE_CANVAS_H}
          tabIndex={0}
          role="img"
          aria-label={t(`town.${game}.canvasLabel`)}
        />
        {view && (
          <aside className={pool.side}>
            <h3 className={pool.sideHeading}>{t(`town.${game}.lanes`)}</h3>
            <ul className={pool.players}>
              {view.lanes.map((l, i) => {
                const you = i === myLane;
                const won = l !== null && view.phase === 'idle' && winners.has(l.did);
                return (
                  <li
                    key={`${String(i)}:${l?.did ?? (l ? 'someone' : 'open')}`}
                    className={`${pool.player} ${you ? pool.playerTurn : ''}`}
                    aria-current={you ? 'true' : undefined}
                  >
                    {l && <PoolSprite did={l.did} active={you && inRound} />}
                    <span className={pool.playerText}>
                      <span className={pool.playerTag}>{t(`town.${game}.lane`, { n: i + 1 })}</span>
                      <span className={pool.playerName}>
                        {won ? '★ ' : ''}
                        {l ? nameOf(l.did) : t('town.race.free')}
                      </span>
                      {l && (l.inRound || l.score > 0) && (
                        <span className={styles.score}>
                          {t('town.race.points', { score: l.score })}
                          {' · '}
                          {balls !== null
                            ? t('town.skeeBall.balls', { n: l.thrown, total: balls })
                            : t('town.basketball.shots', { n: l.thrown })}
                        </span>
                      )}
                      {l && !l.inRound && view.phase === 'playing' && (
                        <span className={pool.playerTag}>{t('town.race.nextUp')}</span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
            <div className={pool.chalkboard}>
              <h3 className={pool.chalkHeading}>{t('town.race.waitlist')}</h3>
              {view.queue.length === 0 ? (
                <p className={pool.chalk}>{t('town.race.nobodyWaiting')}</p>
              ) : (
                <ol className={pool.chalkList}>
                  {view.queue.map((q, i) => (
                    <li key={`${String(i)}:${q ?? 'someone'}`} className={pool.chalk}>
                      {nameOf(q)}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </aside>
        )}
      </div>
      <div className={pool.footer}>
        <p className={pool.status} role="status">
          {status()}
        </p>
        <div className={pool.actions}>
          {canThrow && (
            <>
              <button
                type="button"
                className={pool.button}
                aria-keyshortcuts={game === 'skeeBall' ? 'ArrowLeft' : 'ArrowDown'}
                aria-disabled={engineView.charging}
                onClick={() => {
                  engineRef.current?.nudge(-1);
                }}
              >
                {aimLabels[0]}
              </button>
              <button
                type="button"
                className={pool.button}
                aria-keyshortcuts={game === 'skeeBall' ? 'ArrowRight' : 'ArrowUp'}
                aria-disabled={engineView.charging}
                onClick={() => {
                  engineRef.current?.nudge(1);
                }}
              >
                {aimLabels[1]}
              </button>
              {aimLabel && <span className={styles.aim}>{aimLabel}</span>}
              <button
                type="button"
                className={`${pool.button} ${pool.primary}`}
                aria-keyshortcuts="Space"
                onClick={() => {
                  engineRef.current?.charge();
                }}
              >
                {engineView.charging ? t(`town.${game}.throw`) : t('town.race.power')}
              </button>
            </>
          )}
          {view?.phase === 'idle' && lane && (
            <button
              type="button"
              className={`${pool.button} ${pool.primary}`}
              onClick={() => {
                send('start');
              }}
            >
              {t('town.race.start')}
            </button>
          )}
          {view && myLane === null && !listed && (
            <button
              type="button"
              className={pool.button}
              onClick={() => {
                send('join');
              }}
            >
              {t(full || view.queue.length > 0 ? 'town.race.joinList' : 'town.race.join')}
            </button>
          )}
          {(myLane !== null || listed) && (
            <button
              type="button"
              className={pool.button}
              onClick={() => {
                send('leave');
              }}
            >
              {t(myLane !== null ? 'town.race.leave' : 'town.race.leaveList')}
            </button>
          )}
        </div>
        <p id={`${game}-help`} className={pool.help}>
          {t(`town.${game}.help`)}
        </p>
      </div>
    </div>
  );
}
