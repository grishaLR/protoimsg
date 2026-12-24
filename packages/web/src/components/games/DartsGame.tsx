import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DARTS_MIN_PLAYERS,
  DARTS_START_SCORES,
  type DartHitWire,
  type DartsBoardView,
  type DartsMessage,
} from '@protoimsg/shared';
import { DARTS_PER_VISIT } from '@protoimsg/game-sim';
import { useDragResize } from '../../hooks/useDragResize';
import {
  DartsEngine,
  DARTS_CANVAS_H,
  DARTS_CANVAS_W,
  DARTS_PRACTICES,
  type DartsPractice,
  type DartsView,
} from './DartsEngine';
import { dartsTotal } from './dartsPlay';
import { PoolSprite } from './PoolSprite';
import pool from './PoolGame.module.css';
import styles from './DartsGame.module.css';
import { isTextEntry } from '../../lib/key-focus';

interface DartsGameProps {
  /** The arcade's live board, as the server shows it to you (null until it arrives). */
  board: DartsBoardView | null;
  /** Your DID. */
  did: string;
  /** A name for a DID (null: "someone" you can't see). */
  nameOf: (did: string | null) => string;
  send: (msg: DartsMessage) => void;
  onClose: () => void;
}

/** What you last practised, remembered on this device (a convenience — never required). */
const PRACTICE_KEY = 'protoimsg:dartsPractice';
function savedPractice(): DartsPractice {
  try {
    const v = localStorage.getItem(PRACTICE_KEY);
    return DARTS_PRACTICES.find((p) => String(p) === v) ?? 501;
  } catch {
    return 501;
  }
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

type Tab = 'live' | 'practice';

/**
 * The arcade's dartboard, up close, in a floating window over the town like
 * the pool table's. Two tabs: the live board everyone in the arcade shares —
 * players and what they've left, the waitlist chalkboard, winner stays on —
 * and a practice board of your own.
 */
export function DartsGame({ board, did, nameOf, send, onClose }: DartsGameProps) {
  const { t } = useTranslation('common');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<DartsEngine | null>(null);
  const [view, setView] = useState<DartsView | null>(null);
  const [tab, setTab] = useState<Tab>('live');
  const [practice, setPractice] = useState(savedPractice);
  const practiceRef = useRef(practice);
  practiceRef.current = practice;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const sendRef = useRef(send);
  sendRef.current = send;
  const {
    containerRef,
    posStyle,
    sizeStyle,
    onDragStart,
    onPointerMove,
    onPointerUp,
    onResizeStart,
  } = useDragResize({
    // Never wider than the screen (a phone): the window is clamped to it anyway.
    minWidth: Math.min(420, window.innerWidth - 32),
    minHeight: 300,
    enabled: true,
  });

  const liveGame = board?.game ?? null;
  const mySeat = board?.you.seat ?? null;
  const playing =
    liveGame !== null &&
    liveGame.winner === null &&
    mySeat !== null &&
    mySeat < liveGame.players &&
    !liveGame.out[mySeat];
  const myTurn = playing && liveGame.turn === mySeat;

  // Seated in a game: you're at the live board, not off practising.
  useEffect(() => {
    if (playing) setTab('live');
  }, [playing]);

  // One engine per tab: the live board, or a practice board of your own.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new DartsEngine(
      canvas,
      setView,
      practiceRef.current,
      tab === 'live'
        ? {
            onThrow: (dart, seq) => {
              sendRef.current({ type: 'darts', action: 'throw', seq, throw: dart });
            },
          }
        : null,
    );
    engineRef.current = engine;
    canvas.focus();
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, [tab]);

  // The live board, whenever the server says it changed.
  useEffect(() => {
    if (tab !== 'live' || !board) return;
    engineRef.current?.applyLive(board, myTurn);
  }, [board, tab, myTurn]);

  // The scores and the news wait for the dart to land: until then, the board as it was.
  const [landed, setLanded] = useState(board);
  const flying = view?.flying ?? false;
  useEffect(() => {
    if (!engineRef.current?.flying) setLanded(board);
  }, [board, tab, flying]);
  const shown = board && (landed ?? board);
  const game = shown?.game ?? null;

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

  const choosePractice = (p: DartsPractice) => {
    setPractice(p);
    engineRef.current?.setPractice(p);
    try {
      localStorage.setItem(PRACTICE_KEY, String(p));
    } catch {
      // Private window or storage off: it just won't be remembered.
    }
  };

  // The shot clock, counted down from when the board last arrived.
  const [now, setNow] = useState(() => Date.now());
  const [clockFrom, setClockFrom] = useState(() => Date.now());
  useEffect(() => {
    setClockFrom(Date.now());
    setNow(Date.now());
  }, [board]);
  useEffect(() => {
    if (!board?.turnMsLeft) return;
    const id = setInterval(() => {
      setNow(Date.now());
    }, 500);
    return () => {
      clearInterval(id);
    };
  }, [board]);
  const secondsLeft =
    board?.turnMsLeft != null
      ? Math.max(0, Math.ceil((board.turnMsLeft - (now - clockFrom)) / 1000))
      : null;

  const isHost = mySeat === 0 && !liveGame;
  /** Seat 0 has left a ready board too long: anyone seated may start. */
  const openStart = !liveGame && mySeat !== null && mySeat > 0 && board?.openStart === true;
  const canStart = (isHost || openStart) && (board?.seats.length ?? 0) >= DARTS_MIN_PLAYERS;
  const listed = board?.you.queued != null;

  /** A dart in words: "Treble 20". */
  const hitName = (hit: DartHitWire): string => {
    switch (hit.bed) {
      case 'single':
        return t('town.darts.hitSingle', { n: hit.number });
      case 'double':
        return t('town.darts.hitDouble', { n: hit.number });
      case 'treble':
        return t('town.darts.hitTreble', { n: hit.number });
      case 'outerBull':
        return t('town.darts.hitOuterBull');
      case 'bull':
        return t('town.darts.hitBull');
      case 'miss':
        return t('town.darts.hitMiss');
    }
  };
  const hitNames = (hits: DartHitWire[]): string => hits.map(hitName).join(' · ');
  const sentence = (...parts: string[]): string => parts.filter(Boolean).join(' ');
  /** The darts, then what came of them. */
  const news = (hits: DartHitWire[], ...parts: string[]): string =>
    [hitNames(hits), sentence(...parts)].filter(Boolean).join(' — ');

  const practiceStatus = (): string => {
    if (!view) return '';
    if (view.charging) return t('town.darts.charging');
    if (view.flying) return t('town.darts.flying');
    const ready = t('town.darts.ready');
    const leg = view.game;
    if (!leg) {
      const last = view.standing.at(-1);
      return last
        ? sentence(
            t('town.darts.lastDart', { hit: hitName(last), points: last.points }),
            view.standing.length >= DARTS_PER_VISIT
              ? t('town.darts.youScored', { points: dartsTotal(view.standing) })
              : '',
            ready,
          )
        : ready;
    }
    if (leg.winner !== null) {
      return news(view.standing, t('town.darts.checkedOut', { n: view.thrown }));
    }
    if (leg.visit.length > 0) {
      const left = DARTS_PER_VISIT - leg.visit.length;
      return news(leg.visit, t('town.darts.yourThrow', { n: left }));
    }
    if (!leg.lastVisit) return ready;
    return news(
      leg.lastVisit.hits,
      leg.lastVisit.bust
        ? t('town.darts.youBust', { n: leg.scores[0] ?? 0 })
        : t('town.darts.youScored', { points: leg.lastVisit.scored }),
      ready,
    );
  };

  const liveStatus = (): string => {
    if (!shown) return '';
    if (view?.charging) return t('town.darts.charging');
    if (view?.flying) return t('town.darts.flying');
    if (game && game.winner === null) {
      const whose =
        game.turn === mySeat
          ? t('town.darts.yourThrow', { n: DARTS_PER_VISIT - game.visit.length })
          : t('town.darts.theirThrow', { name: nameOf(shown.seats[game.turn] ?? null) });
      if (game.visit.length > 0) return news(game.visit, whose);
      const last = game.lastVisit;
      const late = game.timedOut ? t('town.darts.outOfTime') : '';
      // Whoever threw it may have left since: there's nobody to name.
      if (!last || game.out[last.seat]) return sentence(late, whose);
      const mine = last.seat === mySeat;
      const name = nameOf(shown.seats[last.seat] ?? null);
      const result = last.bust
        ? mine
          ? t('town.darts.youBust', { n: game.scores[last.seat] ?? 0 })
          : t('town.darts.bust', { name })
        : mine
          ? t('town.darts.youScored', { points: last.scored })
          : t('town.darts.scored', { name, points: last.scored });
      return news(last.hits, late, result, whose);
    }
    if (shown.lastWinner) {
      return shown.lastWinner.did === did
        ? t('town.darts.youWon')
        : t('town.darts.won', { name: nameOf(shown.lastWinner.did) });
    }
    if (shown.seats.length === 0) return t('town.darts.open');
    if (shown.seats.length < DARTS_MIN_PLAYERS) return t('town.darts.waiting');
    if (isHost) return t('town.darts.startWhenReady');
    const host = nameOf(shown.seats[0] ?? null);
    return t(openStart ? 'town.darts.openStart' : 'town.darts.waitingStart', { name: host });
  };

  const status = tab === 'practice' ? practiceStatus() : liveStatus();
  const startScore = liveGame?.start ?? board?.startScore;
  const over = tab === 'practice' && view?.game != null && view.game.winner !== null;

  return (
    <div
      ref={containerRef}
      className={pool.window}
      style={{ ...posStyle, ...sizeStyle }}
      role="dialog"
      aria-labelledby="darts-title"
      aria-describedby="darts-help"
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
          // Buttons in the bar stay clickable.
          if ((e.target as HTMLElement).closest('button')) return;
          onDragStart(e);
        }}
      >
        <h2 id="darts-title" className={pool.title}>
          {t('town.darts.title')}
        </h2>
        <div className={pool.tabs} role="group" aria-label={t('town.darts.title')}>
          {(['live', 'practice'] as const).map((k) => (
            <button
              key={k}
              type="button"
              className={pool.tab}
              aria-pressed={tab === k}
              aria-disabled={k === 'practice' && playing}
              onClick={() => {
                if (k === 'practice' && playing) return;
                setTab(k);
              }}
            >
              {t(k === 'live' ? 'town.darts.tabBoard' : 'town.darts.tabPractice')}
            </button>
          ))}
        </div>
        {tab === 'live' && startScore !== undefined && (
          <span className={pool.count}>{startScore}</span>
        )}
        <button
          type="button"
          className={pool.titleButton}
          aria-keyshortcuts="Escape"
          onClick={() => {
            closeRef.current();
          }}
        >
          {t('town.darts.close')}
        </button>
      </div>
      <div className={pool.body}>
        <canvas
          ref={canvasRef}
          className={pool.table}
          width={DARTS_CANVAS_W}
          height={DARTS_CANVAS_H}
          tabIndex={0}
          role="img"
          aria-label={t('town.darts.canvasLabel')}
        />
        {tab === 'live' && shown && (
          <aside className={pool.side}>
            <h3 className={pool.sideHeading}>{t('town.darts.players')}</h3>
            <ul className={pool.players}>
              {shown.seats.map((seatDid, seat) => {
                const turn = game !== null && game.winner === null && game.turn === seat;
                const left = game?.out[seat] === true;
                const score = game?.scores[seat];
                return (
                  <li
                    key={`${String(seat)}:${seatDid ?? 'someone'}`}
                    className={`${pool.player} ${turn ? pool.playerTurn : ''}`}
                    aria-current={turn ? 'true' : undefined}
                  >
                    {!left && <PoolSprite did={seatDid} active={turn} />}
                    <span className={pool.playerText}>
                      <span className={pool.playerName}>
                        {turn ? '▶ ' : ''}
                        {left
                          ? t('town.darts.leftGame')
                          : seatDid === did
                            ? t('town.darts.you')
                            : nameOf(seatDid)}
                      </span>
                      {!left && score !== undefined && (
                        <span className={styles.left}>{t('town.darts.left', { n: score })}</span>
                      )}
                      {!game && seat === 0 && (
                        <span className={pool.playerTag}>{t('town.darts.starts')}</span>
                      )}
                      {turn && secondsLeft !== null && (
                        <span className={pool.playerTag}>
                          {t('town.darts.clock', { s: secondsLeft })}
                        </span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
            <div className={pool.chalkboard}>
              <h3 className={pool.chalkHeading}>{t('town.darts.waitlist')}</h3>
              {shown.queue.length === 0 ? (
                <p className={pool.chalk}>{t('town.darts.empty')}</p>
              ) : (
                <ol className={pool.chalkList}>
                  {shown.queue.map((q, i) => (
                    <li key={`${String(i)}:${q ?? 'someone'}`} className={pool.chalk}>
                      {q === did ? t('town.darts.you') : nameOf(q)}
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
          {status}
        </p>
        {tab === 'practice' && view && (
          <p className={styles.tally}>
            {view.game && (
              <span className={styles.left}>
                {t('town.darts.left', { n: view.game.scores[0] ?? 0 })}
              </span>
            )}
            <span>{t('town.darts.thrown', { n: view.thrown })}</span>
          </p>
        )}
        <div className={pool.actions}>
          {(tab === 'practice' || myTurn) && (
            <button
              type="button"
              className={`${pool.button} ${pool.primary}`}
              aria-keyshortcuts="Space"
              aria-disabled={flying || over}
              onClick={() => {
                engineRef.current?.charge();
              }}
            >
              {view?.charging ? t('town.darts.throw') : t('town.darts.power')}
            </button>
          )}
          {tab === 'practice' && (
            <button
              type="button"
              className={pool.button}
              aria-keyshortcuts="R"
              onClick={() => {
                engineRef.current?.restart();
              }}
            >
              {t('town.darts.restart')}
            </button>
          )}
          {tab === 'live' && canStart && (
            <button
              type="button"
              className={`${pool.button} ${pool.primary}`}
              onClick={() => {
                send({ type: 'darts', action: 'start' });
              }}
            >
              {t('town.darts.start')}
            </button>
          )}
          {tab === 'live' && board && mySeat === null && !listed && (
            <button
              type="button"
              className={pool.button}
              onClick={() => {
                send({ type: 'darts', action: 'join' });
              }}
            >
              {t('town.darts.join')}
            </button>
          )}
          {tab === 'live' && (mySeat !== null || listed) && (
            <button
              type="button"
              className={pool.button}
              onClick={() => {
                send({ type: 'darts', action: 'leave' });
              }}
            >
              {t(mySeat !== null ? 'town.darts.leave' : 'town.darts.leaveList')}
            </button>
          )}
          {(tab === 'practice' || isHost) && (
            <div className={pool.cloths} role="group" aria-labelledby="darts-game-label">
              <span id="darts-game-label" className={pool.clothLabel}>
                {t('town.darts.game')}
              </span>
              {tab === 'practice'
                ? DARTS_PRACTICES.map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`${pool.button} ${pool.clothButton}`}
                      aria-pressed={practice === p}
                      onClick={() => {
                        choosePractice(p);
                      }}
                    >
                      {p === 'free' ? t('town.darts.freeThrow') : p}
                    </button>
                  ))
                : DARTS_START_SCORES.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className={`${pool.button} ${pool.clothButton}`}
                      aria-pressed={board?.startScore === s}
                      onClick={() => {
                        send({ type: 'darts', action: 'startScore', startScore: s });
                      }}
                    >
                      {s}
                    </button>
                  ))}
            </div>
          )}
        </div>
        <p id="darts-help" className={pool.help}>
          {t(tab === 'practice' ? 'town.darts.practiceHelp' : 'town.darts.help')}
        </p>
      </div>
    </div>
  );
}
