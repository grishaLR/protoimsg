import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { POOL_TEAM_NAME_MAX, type PoolMessage, type PoolTableView } from '@protoimsg/shared';
import { useDragResize } from '../../hooks/useDragResize';
import {
  PoolEngine,
  POOL_CANVAS_H,
  POOL_CANVAS_W,
  POOL_CLOTHS,
  type PoolCloth,
  type PoolView,
} from './PoolEngine';
import { PoolSprite } from './PoolSprite';
import styles from './PoolGame.module.css';
import { isTextEntry } from '../../lib/key-focus';

interface PoolGameProps {
  /** The arcade's live table, as the server shows it to you (null until it arrives). */
  table: PoolTableView | null;
  /** Your DID. */
  did: string;
  /** A name for a DID (null: "someone" you can't see). */
  nameOf: (did: string | null) => string;
  send: (msg: PoolMessage) => void;
  onClose: () => void;
}

/** The cloth you last chose for practice, remembered on this device (a convenience — never required). */
const CLOTH_KEY = 'protoimsg:poolCloth';
function savedCloth(): PoolCloth {
  try {
    const v = localStorage.getItem(CLOTH_KEY);
    return POOL_CLOTHS.includes(v as PoolCloth) ? (v as PoolCloth) : 'green';
  } catch {
    return 'green';
  }
}

const EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const;
const EDGE_CLASS: Record<(typeof EDGES)[number], string | undefined> = {
  n: styles.resizeN,
  s: styles.resizeS,
  e: styles.resizeE,
  w: styles.resizeW,
  ne: styles.resizeNE,
  nw: styles.resizeNW,
  se: styles.resizeSE,
  sw: styles.resizeSW,
};

type Tab = 'live' | 'practice';

/**
 * The arcade's pool table, up close, in a floating window over the town
 * (drag it by its title bar, resize it from any edge). Two tabs: the live
 * table everyone in the arcade shares — players by the board, the waitlist
 * chalkboard beside it, winner stays on — and a practice table of your own.
 */
export function PoolGame({ table, did, nameOf, send, onClose }: PoolGameProps) {
  const { t } = useTranslation('common');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<PoolEngine | null>(null);
  const [view, setView] = useState<PoolView | null>(null);
  const [tab, setTab] = useState<Tab>('live');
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

  const game = table?.game ?? null;
  const mySeat = table?.you.seat ?? null;
  const playing = game !== null && !game.winners && mySeat !== null && mySeat < game.players;
  const myTurn = playing && game.turn === mySeat;

  // Seated in a game: you're at the live table, not off practising.
  useEffect(() => {
    if (playing) setTab('live');
  }, [playing]);

  // One engine per tab: the live table, or a practice table of your own.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine =
      tab === 'live'
        ? new PoolEngine(canvas, setView, 'green', {
            onShot: (shot, seq) => {
              sendRef.current({ type: 'pool', action: 'shot', seq, shot });
            },
          })
        : new PoolEngine(canvas, setView, savedCloth());
    engineRef.current = engine;
    canvas.focus();
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, [tab]);

  // The live table, whenever the server says it changed.
  useEffect(() => {
    if (tab !== 'live' || !table) return;
    engineRef.current?.applyLive(
      {
        ...table,
        game:
          table.game && !table.game.winners ? { ...table.game, teamNames: table.teamNames } : null,
      },
      myTurn,
    );
  }, [table, tab, myTurn]);

  useEffect(() => {
    // Escape closes the game — when it's the game you're in. Escape in a
    // text field (the team name, the town chat) or another panel is theirs.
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

  // Practice: remember the cloth you chose.
  const practiceCloth = tab === 'practice' ? view?.cloth : undefined;
  useEffect(() => {
    if (!practiceCloth) return;
    try {
      localStorage.setItem(CLOTH_KEY, practiceCloth);
    } catch {
      // Private window or storage off: it just won't be remembered.
    }
  }, [practiceCloth]);

  // The shot clock, counted down from when the table last arrived.
  const [now, setNow] = useState(() => Date.now());
  const [clockFrom, setClockFrom] = useState(() => Date.now());
  useEffect(() => {
    setClockFrom(Date.now());
    setNow(Date.now());
  }, [table]);
  useEffect(() => {
    if (!table?.turnMsLeft) return;
    const id = setInterval(() => {
      setNow(Date.now());
    }, 500);
    return () => {
      clearInterval(id);
    };
  }, [table]);
  const secondsLeft =
    table?.turnMsLeft != null
      ? Math.max(0, Math.ceil((table.turnMsLeft - (now - clockFrom)) / 1000))
      : null;

  const isHost = mySeat === 0 && !game;
  /** Seat 0 has left a ready table too long: anyone seated may rack. */
  const openRack = !game && mySeat !== null && mySeat > 0 && table?.openStart === true;
  const canRack = (isHost || openRack) && (table?.seats.length ?? 0) >= 2;
  const listed = table?.you.queued != null;

  /** What a seat plays for: their side's group (or the open table), or who racks. */
  const seatTag = (seat: number): string => {
    if (!game || seat >= game.players) return seat === 0 ? t('town.pool.live.racks') : '';
    const group = game.groups[seat % 2];
    return group ? t(`town.pool.live.groups.${group}`) : t('town.pool.live.groups.open');
  };

  // Teams (three or four at the table): each side picks its own name.
  const teams = (game ? game.players : (table?.seats.length ?? 0)) >= 3;
  const mySide = mySeat !== null && teams ? mySeat % 2 : null;
  const [teamDraft, setTeamDraft] = useState('');
  const teamLabel = (side: number): string =>
    table?.teamNames[side] ?? t('town.pool.live.teamDefault', { n: side + 1 });

  const practiceStatus = (): string => {
    if (!view) return '';
    if (view.left === 0 && !view.moving) return t('town.pool.status.cleared');
    if (view.moving) return t('town.pool.status.moving');
    if (view.charging) return t('town.pool.status.charging');
    if (view.aiming) return t('town.pool.status.aiming');
    return t('town.pool.status.ready');
  };

  const liveStatus = (): string => {
    if (!table) return '';
    if (game && !game.winners) {
      const foul = game.foul ? `${t(`town.pool.live.fouls.${game.foul}`)} ` : '';
      const shooter = table.seats[game.turn] ?? null;
      const whose = myTurn
        ? t('town.pool.live.yourShot')
        : t('town.pool.live.theirShot', { name: nameOf(shooter) });
      return `${foul}${whose}`;
    }
    if (table.lastWinners?.length) {
      return t('town.pool.live.won', { names: table.lastWinners.map(nameOf).join(' & ') });
    }
    if (table.seats.length === 0) return t('town.pool.live.open');
    if (table.seats.length < 2) return t('town.pool.live.waiting');
    if (isHost) return t('town.pool.live.ready');
    if (openRack) return t('town.pool.live.openRack', { name: nameOf(table.seats[0] ?? null) });
    return t('town.pool.live.readyOther', { name: nameOf(table.seats[0] ?? null) });
  };

  const status = tab === 'practice' ? practiceStatus() : liveStatus();
  const cloth = tab === 'live' ? (table?.cloth ?? 'green') : (view?.cloth ?? 'green');
  const showCloths = tab === 'practice' || isHost;

  return (
    <div
      ref={containerRef}
      className={styles.window}
      style={{ ...posStyle, ...sizeStyle }}
      role="dialog"
      aria-labelledby="pool-title"
      aria-describedby="pool-help"
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    >
      {EDGES.map((edge) => (
        <div
          key={edge}
          className={`${styles.resizeHandle} ${EDGE_CLASS[edge] ?? ''}`}
          onPointerDown={(e) => {
            onResizeStart(edge, e);
          }}
        />
      ))}
      <div
        className={styles.titleBar}
        onPointerDown={(e) => {
          // Buttons in the bar stay clickable.
          if ((e.target as HTMLElement).closest('button')) return;
          onDragStart(e);
        }}
      >
        <h2 id="pool-title" className={styles.title}>
          {t('town.pool.titleShort')}
        </h2>
        <div className={styles.tabs} role="group" aria-label={t('town.pool.titleShort')}>
          {(['live', 'practice'] as const).map((k) => (
            <button
              key={k}
              type="button"
              className={styles.tab}
              aria-pressed={tab === k}
              aria-disabled={k === 'practice' && playing}
              onClick={() => {
                if (k === 'practice' && playing) return;
                setTab(k);
              }}
            >
              {t(k === 'live' ? 'town.pool.live.tabTable' : 'town.pool.live.tabPractice')}
            </button>
          ))}
        </div>
        {game && tab === 'live' && (
          <span className={styles.count}>{t(`town.pool.live.modes.${game.mode}`)}</span>
        )}
        <button
          type="button"
          className={styles.titleButton}
          aria-keyshortcuts="Escape"
          onClick={() => {
            closeRef.current();
          }}
        >
          {t('town.pool.close')}
        </button>
      </div>
      <div className={styles.body}>
        <canvas
          ref={canvasRef}
          className={styles.table}
          width={POOL_CANVAS_W}
          height={POOL_CANVAS_H}
          tabIndex={0}
          role="img"
          aria-label={t('town.pool.canvasLabel')}
        />
        {tab === 'live' && table && (
          <aside className={styles.side}>
            <h3 className={styles.sideHeading}>{t('town.pool.live.players')}</h3>
            <ul className={styles.players}>
              {table.seats.map((seatDid, seat) => {
                const turn = game !== null && !game.winners && game.turn === seat;
                return (
                  <li
                    key={`${String(seat)}:${seatDid ?? 'someone'}`}
                    className={`${styles.player} ${turn ? styles.playerTurn : ''}`}
                    aria-current={turn ? 'true' : undefined}
                  >
                    <PoolSprite did={seatDid} active={turn} />
                    <span className={styles.playerText}>
                      <span className={styles.playerName}>
                        {turn ? '▶ ' : ''}
                        {seatDid === did ? t('town.pool.live.you') : nameOf(seatDid)}
                      </span>
                      <span className={styles.playerTag}>
                        {teams ? `${teamLabel(seat % 2)} · ` : ''}
                        {seatTag(seat)}
                      </span>
                      {turn && secondsLeft !== null && (
                        <span className={styles.playerTag}>
                          {t('town.pool.live.clock', { s: secondsLeft })}
                        </span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
            {mySide !== null && (
              <form
                className={styles.teamForm}
                onSubmit={(e) => {
                  e.preventDefault();
                  send({ type: 'pool', action: 'team', name: teamDraft });
                }}
              >
                <label className={styles.sideHeading} htmlFor="pool-team-name">
                  {t('town.pool.live.teamName')}
                </label>
                <div className={styles.teamRow}>
                  <input
                    id="pool-team-name"
                    className={styles.teamInput}
                    value={teamDraft}
                    maxLength={POOL_TEAM_NAME_MAX}
                    placeholder={teamLabel(mySide)}
                    aria-describedby={table.you.nameRejected ? 'pool-team-error' : undefined}
                    aria-invalid={table.you.nameRejected ?? false}
                    onChange={(e) => {
                      setTeamDraft(e.target.value);
                    }}
                  />
                  <button type="submit" className={styles.button}>
                    {t('town.pool.live.teamSave')}
                  </button>
                </div>
                {table.you.nameRejected && (
                  <p id="pool-team-error" className={styles.teamError} role="alert">
                    {t('town.pool.live.nameRejected')}
                  </p>
                )}
              </form>
            )}
            <div className={styles.chalkboard}>
              <h3 className={styles.chalkHeading}>{t('town.pool.live.waitlist')}</h3>
              {table.queue.length === 0 ? (
                <p className={styles.chalk}>{t('town.pool.live.empty')}</p>
              ) : (
                <ol className={styles.chalkList}>
                  {table.queue.map((q, i) => (
                    <li key={`${String(i)}:${q ?? 'someone'}`} className={styles.chalk}>
                      {q === did ? t('town.pool.live.you') : nameOf(q)}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </aside>
        )}
      </div>
      <div className={styles.footer}>
        <p className={styles.status} role="status">
          {status}
        </p>
        <div className={styles.actions}>
          {(tab === 'practice' || myTurn) && (
            <button
              type="button"
              className={`${styles.button} ${styles.primary}`}
              aria-keyshortcuts="Space"
              aria-disabled={view?.moving ?? false}
              onClick={() => {
                engineRef.current?.charge();
              }}
            >
              {view?.charging ? t('town.pool.shoot') : t('town.pool.power')}
            </button>
          )}
          {tab === 'practice' && (
            <button
              type="button"
              className={styles.button}
              aria-keyshortcuts="R"
              onClick={() => {
                engineRef.current?.rerack();
              }}
            >
              {t('town.pool.rerack')}
            </button>
          )}
          {tab === 'live' && canRack && (
            <button
              type="button"
              className={`${styles.button} ${styles.primary}`}
              onClick={() => {
                send({ type: 'pool', action: 'start' });
              }}
            >
              {t('town.pool.live.rack')}
            </button>
          )}
          {tab === 'live' && mySeat === null && !listed && (
            <button
              type="button"
              className={styles.button}
              onClick={() => {
                send({ type: 'pool', action: 'join' });
              }}
            >
              {t('town.pool.live.join')}
            </button>
          )}
          {tab === 'live' && (mySeat !== null || listed) && (
            <button
              type="button"
              className={styles.button}
              onClick={() => {
                send({ type: 'pool', action: 'leave' });
              }}
            >
              {t(mySeat !== null ? 'town.pool.live.leave' : 'town.pool.live.leaveList')}
            </button>
          )}
          {showCloths && (
            <div className={styles.cloths} role="group" aria-labelledby="pool-cloth-label">
              <span id="pool-cloth-label" className={styles.clothLabel}>
                {t(tab === 'practice' ? 'town.pool.cloth' : 'town.pool.live.cloth')}
              </span>
              {POOL_CLOTHS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`${styles.button} ${styles.clothButton}`}
                  aria-pressed={cloth === c}
                  onClick={() => {
                    if (tab === 'practice') engineRef.current?.setCloth(c);
                    else send({ type: 'pool', action: 'cloth', cloth: c });
                  }}
                >
                  <span
                    className={`${styles.swatch} ${styles[`cloth-${c}`] ?? ''}`}
                    aria-hidden="true"
                  />
                  {t(`town.pool.cloths.${c}`)}
                </button>
              ))}
            </div>
          )}
        </div>
        <p id="pool-help" className={styles.help}>
          {t(tab === 'practice' ? 'town.pool.help' : 'town.pool.live.help')}
        </p>
      </div>
    </div>
  );
}
