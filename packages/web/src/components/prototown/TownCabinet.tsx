import { useEffect, useId, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { ArcadeCabinetMessage } from '@protoimsg/shared';
import { GamesPanel } from '../games/GamesPanel';
import type { CabinetLink } from '../games/useCabinetStream';
import styles from './TownCabinet.module.css';

interface TownCabinetProps {
  /** Which cabinet you walked up to. */
  game: 'hopper' | 'hurdles';
  /** The town's socket: each run goes out as it's played, for the cabinet's wall screen. */
  send: (msg: ArcadeCabinetMessage) => void;
  onClose: () => void;
}

/**
 * Playing at one of the arcade's cabinets: the same scored game as the games
 * page (its difficulty, its leaderboard), in a window over the town. The
 * town sits still meanwhile; its keys belong to the game.
 */
export function TownCabinet({ game, send, onClose }: TownCabinetProps) {
  const { t } = useTranslation('common');
  const sectionRef = useRef<HTMLElement>(null);
  const titleId = useId();
  const sendRef = useRef(send);
  sendRef.current = send;

  // Your run on the cabinet's screen: only its ticket and your inputs go out.
  const live = useMemo<CabinetLink>(
    () => ({
      onRunStart: (runId) => {
        sendRef.current({ type: 'arcade_cabinet', action: 'start', station: game, runId });
      },
      onInputs: (batch, ticks, from) => {
        sendRef.current({ type: 'arcade_cabinet', action: 'input', ticks, from, ...batch });
      },
      onRunEnd: (score) => {
        sendRef.current({ type: 'arcade_cabinet', action: 'end', station: game, score });
      },
    }),
    [game],
  );

  // Focus the window (not a button), so the game's keys reach it and Escape
  // works; and back to where you were when it closes.
  useEffect(() => {
    const before = document.activeElement;
    sectionRef.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      className={styles.cabinet}
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        // The window closes the game (the game's own Escape stands down).
        e.preventDefault();
        onClose();
      }}
    >
      <div className={styles.header}>
        <h2 id={titleId} className={styles.title}>
          {t(`town.arcade.stations.${game}`)}
        </h2>
        <button type="button" className={styles.close} onClick={onClose}>
          {t('town.arcade.close')}
        </button>
      </div>
      {/* Your runs here go up on the wall: say so before you play. */}
      <p className={styles.notice}>{t('town.arcade.watch.notice')}</p>
      <div className={styles.body}>
        <GamesPanel cabinet={game} live={live} />
      </div>
    </section>
  );
}
