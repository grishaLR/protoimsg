import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import {
  TOWN_COLLECTION_MAX,
  TOWN_COLLECTION_WARN,
  TOWN_ITEM_CATEGORIES,
  TOWN_ITEM_HOME,
  TOWN_ITEM_YARD,
  TOWN_SHOPS,
  townItem,
  type TownItemCategory,
  type TownShopId,
} from '@protoimsg/shared';
import { townCatalog } from '../../town/catalog';
import { pieceName } from './pieceName';
import styles from './TownShop.module.css';

/** The picture's square inside an item's tile, in px (the tile's padding round it). */
const PIC_PX = 64;

type Filter = TownItemCategory | 'all' | 'mine';

interface TownShopProps {
  shop: TownShopId;
  /** What you've collected (item ids). */
  owned: readonly string[];
  /** A save of your collection failed (it retries on its own). */
  saveFailed: boolean;
  /** Your collection has been read: until then nothing can be collected or removed. */
  collectionReady: boolean;
  /** Your collection couldn't be read (so it can't be changed). */
  collectionUnreadable: boolean;
  /** This sign-in can't write your collection yet. */
  needsConsent: boolean;
  onCollect: (id: string) => void;
  /** Take it out of your collection (and anywhere it's placed). */
  onRemove: (id: string) => void;
  /** Whether it's placed in your home or yard (asked before removing). */
  isPlaced: (id: string) => Promise<boolean>;
  onConsent: () => void;
  onClose: () => void;
}

/**
 * A district shop's window, over the town: everything it sells, shown as it
 * looks, on a shelf per kind. Collect what you like; it goes in your
 * collection, and from there in your home or yard. Your collection has room
 * for so much: the window says when it's getting full, and lets you take
 * things out (asking first if they're placed somewhere).
 */
export function TownShop({
  shop,
  owned,
  saveFailed,
  collectionReady,
  collectionUnreadable,
  needsConsent,
  onCollect,
  onRemove,
  isPlaced,
  onConsent,
  onClose,
}: TownShopProps) {
  const { t } = useTranslation('common');
  const titleId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [filter, setFilter] = useState<Filter>('all');
  // Removing something that's placed: asked first.
  const [confirming, setConfirming] = useState<string | null>(null);
  // Without the permission, a click goes to the sign-in button (it never signs you out by itself).
  const consentRef = useRef<HTMLButtonElement>(null);
  const { packs, space } = TOWN_SHOPS[shop];

  // The shop's packs: only now, while you're in it.
  useEffect(() => {
    let live = true;
    setState('loading');
    void Promise.all(packs.map((p) => townCatalog.load(p))).then((loaded) => {
      if (live) setState(loaded.some(Boolean) ? 'ready' : 'failed');
    });
    return () => {
      live = false;
    };
  }, [packs]);

  // Focus the window, and back to where you were when it closes.
  useEffect(() => {
    const before = document.activeElement;
    sectionRef.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  const flag = space === 'home' ? TOWN_ITEM_HOME : TOWN_ITEM_YARD;
  const stock = useMemo(
    () =>
      state === 'ready'
        ? packs.flatMap((p) =>
            townCatalog
              .items(p)
              .filter(([, e]) => (e[7] & flag) !== 0)
              .map(([id]) => id),
          )
        : [],
    [state, packs, flag],
  );
  const mine = useMemo(() => new Set(owned), [owned]);
  const kinds = TOWN_ITEM_CATEGORIES.filter((c) =>
    stock.some((id) => townItem(id)?.category === c),
  );
  const busy = !needsConsent && !collectionReady;
  const shown =
    filter === 'all'
      ? stock
      : filter === 'mine'
        ? stock.filter((id) => mine.has(id))
        : stock.filter((id) => townItem(id)?.category === filter);
  const full = owned.length >= TOWN_COLLECTION_MAX;
  const nearlyFull = !full && owned.length >= TOWN_COLLECTION_WARN;

  const toggle = async (id: string): Promise<void> => {
    if (needsConsent) {
      consentRef.current?.focus();
      return;
    }
    if (!collectionReady) return;
    if (!mine.has(id)) {
      if (!full) onCollect(id);
      return;
    }
    if (await isPlaced(id)) setConfirming(id);
    else onRemove(id);
  };

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      className={styles.shop}
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        if (confirming) setConfirming(null);
        else onClose();
      }}
    >
      <div className={styles.header}>
        <h2 id={titleId} className={styles.title}>
          {t(`town.collect.shops.${shop}`)}
        </h2>
        <span className={styles.count} role="status">
          {t('town.collect.count', { count: owned.length, max: TOWN_COLLECTION_MAX })}
        </span>
        <button type="button" className={styles.button} onClick={onClose}>
          {t('town.collect.close')}
        </button>
      </div>
      {(full || nearlyFull || saveFailed) && (
        <p className={`${styles.notice} ${full || saveFailed ? styles.warn : ''}`} role="alert">
          {saveFailed
            ? t('town.collect.saveFailed')
            : full
              ? t('town.collect.full')
              : t('town.collect.nearlyFull')}
        </p>
      )}
      {needsConsent && (
        <div className={styles.notice}>
          <p className={styles.noticeText}>{t('town.collect.consent.body')}</p>
          <button ref={consentRef} type="button" className={styles.button} onClick={onConsent}>
            {t('town.collect.consent.allow')}
          </button>
        </div>
      )}
      {confirming && (
        <div className={`${styles.notice} ${styles.warn}`} role="alertdialog" aria-live="assertive">
          <p className={styles.noticeText}>{t('town.collect.placed')}</p>
          <div className={styles.row}>
            <button
              type="button"
              className={styles.button}
              onClick={() => {
                onRemove(confirming);
                setConfirming(null);
              }}
            >
              {t('town.collect.confirmRemove')}
            </button>
            <button
              type="button"
              className={styles.button}
              autoFocus
              onClick={() => {
                setConfirming(null);
              }}
            >
              {t('town.collect.keep')}
            </button>
          </div>
        </div>
      )}
      {state === 'ready' && (
        <div className={styles.filters} role="group" aria-label={t('town.build.pieces')}>
          {(['all', ...kinds, 'mine'] as const).map((f) => (
            <button
              key={f}
              type="button"
              className={`${styles.filter} ${filter === f ? styles.on : ''}`}
              aria-pressed={filter === f}
              onClick={() => {
                setFilter(f);
              }}
            >
              {f === 'all'
                ? t('town.collect.all')
                : f === 'mine'
                  ? t('town.collect.mine')
                  : t(`town.collect.kinds.${f}`)}
            </button>
          ))}
        </div>
      )}
      <div className={styles.body}>
        {state === 'loading' && <p className={styles.message}>{t('town.collect.loading')}</p>}
        {(state === 'failed' || collectionUnreadable) && (
          <p className={styles.message}>{t('town.collect.failed')}</p>
        )}
        {state === 'ready' && shown.length === 0 && (
          <p className={styles.message}>{t('town.collect.empty')}</p>
        )}
        {state === 'ready' && shown.length > 0 && (
          <ul className={styles.grid}>
            {shown.map((id) => {
              const have = mine.has(id);
              const name = pieceName(t, id);
              return (
                <li key={id}>
                  <button
                    type="button"
                    className={`${styles.item} ${have ? styles.have : ''}`}
                    aria-pressed={have}
                    aria-label={have ? `${name}, ${t('town.collect.collected')}` : name}
                    title={have ? t('town.collect.remove') : t('town.collect.collect')}
                    aria-disabled={busy || collectionUnreadable || (!have && full)}
                    onClick={() => {
                      void toggle(id);
                    }}
                  >
                    <Picture id={id} />
                    {have && (
                      <span className={styles.badge} aria-hidden="true">
                        ✓
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

/** An item as it looks, straight from its pack's sheet, shrunk (crisp) to fit its square. */
function Picture({ id }: { id: string }) {
  const art = townCatalog.art(id);
  if (!art) return null;
  // The sheet itself is scaled (in CSS), so the picture really is its shrunk
  // size; one scale for its size and place, so no neighbour peeks in.
  const scale = Math.min(1, PIC_PX / art.w, PIC_PX / art.h);
  const px = (n: number) => `${String(n)}px`;
  const style = {
    '--pic-w': px(art.w),
    '--pic-h': px(art.h),
    '--pic-x': px(art.x),
    '--pic-y': px(art.y),
    '--sheet-w': px(art.sheetW),
    '--sheet-h': px(art.sheetH),
    '--pic-scale': String(scale),
    backgroundImage: `url(${art.url})`,
  } as CSSProperties;
  return <span className={styles.picture} style={style} aria-hidden="true" />;
}
