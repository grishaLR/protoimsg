import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { ArcadeCabinetId, ArcadeCabinetView } from '@protoimsg/shared';
import styles from './TownCabinet.module.css';

interface TownCabinetWatchProps {
  /** Which cabinet you're watching. */
  game: ArcadeCabinetId;
  /** The cabinet as it stands now (the whole log so far), and news of it as it comes. */
  current: () => ArcadeCabinetView | null;
  subscribe: (fn: (view: ArcadeCabinetView) => void) => () => void;
  nameOf: (did: string | null) => string;
  onClose: () => void;
}

/**
 * Watching someone play at a cabinet: the run on its wall screen, big. The
 * same replay the wall runs (the player's inputs through the game's own sim,
 * never a picture of their screen); when the run's over, its high scores.
 */
export function TownCabinetWatch({
  game,
  current,
  subscribe,
  nameOf,
  onClose,
}: TownCabinetWatchProps) {
  const { t } = useTranslation('common');
  const sectionRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const titleId = useId();
  const propsRef = useRef({ current, subscribe, nameOf });
  propsRef.current = { current, subscribe, nameOf };

  useEffect(() => {
    const before = document.activeElement;
    sectionRef.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  // The replay: loaded with the window, stepped each frame, fed each update.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let stopped = false;
    let raf = 0;
    let cleanup = () => {};
    void import('../games/CabinetWatch').then(({ CabinetWatch }) => {
      if (stopped) return;
      const watch = new CabinetWatch(canvas, game);
      const p = propsRef.current;
      watch.show(p.current(), p.nameOf);
      const unsubscribe = p.subscribe((view) => {
        watch.show(view, propsRef.current.nameOf);
      });
      const frame = (now: number) => {
        watch.tick(now);
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
      cleanup = () => {
        cancelAnimationFrame(raf);
        unsubscribe();
        watch.destroy();
      };
    });
    return () => {
      stopped = true;
      cleanup();
    };
  }, [game]);

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      className={`${styles.cabinet} ${styles.watching}`}
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        onClose();
      }}
    >
      <div className={styles.header}>
        <h2 id={titleId} className={styles.title}>
          {t('town.arcade.watch.title', { game: t(`town.arcade.stations.${game}`) })}
        </h2>
        <button type="button" className={styles.close} onClick={onClose}>
          {t('town.arcade.close')}
        </button>
      </div>
      <div className={`${styles.body} ${styles.watchBody}`}>
        <canvas
          ref={canvasRef}
          className={styles.watchScreen}
          aria-label={t('town.arcade.watch.title', { game: t(`town.arcade.stations.${game}`) })}
        />
      </div>
    </section>
  );
}
