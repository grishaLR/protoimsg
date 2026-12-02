import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './TownRouteMap.module.css';

/** A stop on the line. */
export type TownRouteStop = 'downtown' | 'oldTown' | 'home';

/** Stops on the line, in order: where you can ride, and what's coming. */
const STOPS: readonly { id: TownRouteStop | 'chinatown' | 'waterfront' | 'park'; soon?: true }[] = [
  { id: 'downtown' },
  { id: 'oldTown' },
  { id: 'chinatown', soon: true },
  { id: 'waterfront', soon: true },
  { id: 'park', soon: true },
  { id: 'home' },
];

/** What each stop says under its name. */
const HINTS: Partial<Record<TownRouteStop, 'downtownHint' | 'oldTownHint' | 'homeHint'>> = {
  downtown: 'downtownHint',
  oldTown: 'oldTownHint',
  home: 'homeHint',
};

interface TownRouteMapProps {
  /** The stop you're at. */
  here: TownRouteStop;
  onRide: (stop: TownRouteStop) => void;
  onClose: () => void;
}

/**
 * A station's route map: the line and its stops, the one you're at marked,
 * the ones still being built greyed out. Opens while you stand on the
 * platform's edge; walking off (or Escape) closes it. Pick a stop to ride
 * there.
 */
export function TownRouteMap({ here, onRide, onClose }: TownRouteMapProps) {
  const { t } = useTranslation('common');
  const sectionRef = useRef<HTMLElement>(null);

  // Focus the map itself, not a stop: Escape works, Tab reaches the stops,
  // and Space (the sprint key) can't ride you off by accident.
  useEffect(() => {
    sectionRef.current?.focus();
  }, []);

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className={styles.map}
      aria-labelledby="town-route-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className={styles.header}>
        <h2 id="town-route-title" className={styles.title}>
          {t('town.station.title')}
        </h2>
        <button type="button" className={styles.close} onClick={onClose}>
          {t('town.station.close')}
        </button>
      </div>
      <p className={styles.hint}>{t('town.station.hint')}</p>
      <ol className={styles.line}>
        {STOPS.map(({ id, soon }) => {
          const hint = soon ? undefined : HINTS[id as TownRouteStop];
          if (id === here) {
            return (
              <li key={id} className={`${styles.stop} ${styles.here}`} aria-current="location">
                <span className={styles.dot} aria-hidden="true" />
                <span className={styles.label}>
                  <span className={styles.name}>{t(`town.station.${id}`)}</span>
                  <span className={styles.detail}>{t('town.station.here')}</span>
                </span>
              </li>
            );
          }
          if (soon) {
            return (
              <li key={id} className={`${styles.stop} ${styles.soon}`}>
                <span className={styles.dot} aria-hidden="true" />
                <span className={styles.label}>
                  <span className={styles.name}>{t(`town.station.${id}`)}</span>
                  <span className={styles.detail}>{t('town.station.soonTag')}</span>
                </span>
              </li>
            );
          }
          const stop = id as TownRouteStop;
          return (
            <li key={id} className={styles.stop}>
              <span className={styles.dot} aria-hidden="true" />
              <button
                type="button"
                className={styles.ride}
                onClick={() => {
                  onRide(stop);
                }}
              >
                <span className={styles.name}>{t(`town.station.${stop}`)}</span>
                {hint && <span className={styles.detail}>{t(`town.station.${hint}`)}</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
