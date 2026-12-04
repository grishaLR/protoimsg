import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { TOWN_HOUSE_STYLES } from '@protoimsg/shared';
import type { TownHouseStyle } from '@protoimsg/shared';
import {
  DECOR_CATEGORIES,
  DECOR_SHELF_ICON,
  decorShelf,
  type DecorCategory,
} from '../../town/decorCatalog';
import { pieceName } from './pieceName';
import type { TownBuildSelection, TownBuildView } from '../../town/WorldEngine';
import type { LayoutSaveStatus } from './useLayoutSaver';
import styles from './TownBuild.module.css';

/** A piece's picture: a data: URL the town drew from its own art (never a remote URL). */
function Thumb({ className, url }: { className?: string; url: string }) {
  if (!url.startsWith('data:image/png;')) return null;
  // eslint-disable-next-line no-restricted-syntax -- checked above: our own data: URL
  return <img className={className} src={url} alt="" />;
}

interface BuildTrayProps {
  view: TownBuildView;
  status: LayoutSaveStatus;
  /** A piece's picture (null until the art is in: its name shows alone). */
  thumbnail: (id: string) => string | null;
  onSelect: (id: string) => void;
  onPlace: () => void;
  onRotate: () => void;
  onPickUp: () => void;
  onRemove: () => void;
  onRetry: () => void;
  onDone: () => void;
  /** Aiming at your wardrobe: pick what it shows. */
  onChooseItems: () => void;
  /** Change how the space looks (its house, or its rooms). */
  onStyle: (style: TownHouseStyle) => void;
  /** How much of the world the panel covers, at the right and the bottom (px): the view keeps clear. */
  onInset: (right: number, bottom: number) => void;
}

/**
 * Build mode's Decorator: a panel at the side (a sheet along the bottom on
 * phones) with every piece you can place, shown as it looks, on a shelf per
 * category, or found by name. Below, what you can do with the tile in front
 * of you, and whether your design is saved. Clicking in it never stops you
 * walking (only the search box keeps the keys while you type).
 */
export function BuildTray({
  view,
  status,
  thumbnail,
  onSelect,
  onPlace,
  onRotate,
  onPickUp,
  onRemove,
  onRetry,
  onDone,
  onChooseItems,
  onStyle,
  onInset,
}: BuildTrayProps) {
  const { t } = useTranslation('common');
  const panelRef = useRef<HTMLElement | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<DecorCategory>(() => decorShelf(view.item));
  const name = (id: string) => pieceName(t, id);

  // Tell the world how much of it the panel covers, as the panel changes size.
  useEffect(() => {
    const panel = panelRef.current;
    const parent = panel?.offsetParent;
    if (!panel || !parent) return;
    const measure = () => {
      const box = panel.getBoundingClientRect();
      const outer = parent.getBoundingClientRect();
      // Along the right (desktop) or along the bottom (phones).
      const alongBottom = box.width > outer.width * 0.6;
      onInset(alongBottom ? 0 : outer.right - box.left, alongBottom ? outer.bottom - box.top : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    observer.observe(parent);
    return () => {
      observer.disconnect();
      onInset(0, 0);
    };
  }, [onInset]);

  const shelves = DECOR_CATEGORIES.filter((c) => view.items.some((id) => decorShelf(id) === c));
  const shelf = shelves.includes(category) ? category : (shelves[0] ?? category);
  const q = query.trim().toLocaleLowerCase();
  const shown = q
    ? view.items.filter((id) => name(id).toLocaleLowerCase().includes(q))
    : view.items.filter((id) => decorShelf(id) === shelf);

  return (
    <section
      ref={panelRef}
      className={styles.decorator}
      aria-labelledby="town-build-title"
      data-town-build
    >
      <div className={styles.header}>
        <h2 id="town-build-title" className={styles.title}>
          {t(view.space === 'home' ? 'town.build.titleHome' : 'town.build.titleYard')}
        </h2>
        <span
          className={`${styles.status} ${status === 'error' ? styles.statusError : ''}`}
          role="status"
        >
          {status === 'saving' && t('town.build.saving')}
          {status === 'saved' && t('town.build.saved')}
          {status === 'error' && t('town.build.saveFailed')}
        </span>
        {status === 'error' && (
          <button type="button" className={styles.button} onClick={onRetry}>
            {t('town.build.retry')}
          </button>
        )}
        <button type="button" className={`${styles.button} ${styles.primary}`} onClick={onDone}>
          {t('town.build.done')}
        </button>
      </div>
      {view.style && (
        <div
          className={styles.items}
          role="group"
          aria-label={t(view.space === 'home' ? 'town.build.styleHome' : 'town.build.styleYard')}
        >
          {TOWN_HOUSE_STYLES.map((style) => (
            <button
              key={style}
              type="button"
              className={`${styles.item} ${style === view.style ? styles.selected : ''}`}
              aria-pressed={style === view.style}
              onClick={() => {
                onStyle(style);
              }}
            >
              {t(`town.build.styles.${style}`)}
            </button>
          ))}
        </div>
      )}
      <input
        type="search"
        className={styles.search}
        value={query}
        maxLength={60}
        placeholder={t('town.build.search')}
        aria-label={t('town.build.search')}
        onChange={(e) => {
          setQuery(e.target.value);
        }}
      />
      <div className={styles.shelves} role="group" aria-label={t('town.build.pieces')}>
        {shelves.map((c) => {
          const icon = c === 'collected' ? undefined : DECOR_SHELF_ICON[c];
          const first =
            icon && view.items.includes(icon)
              ? icon
              : view.items.find((id) => decorShelf(id) === c);
          const pic = first ? thumbnail(first) : null;
          const on = !q && c === shelf;
          return (
            <button
              key={c}
              type="button"
              className={`${styles.shelf} ${on ? styles.selected : ''}`}
              aria-pressed={on}
              aria-label={t(`town.build.categories.${c}`)}
              title={t(`town.build.categories.${c}`)}
              onClick={() => {
                setCategory(c);
                setQuery('');
              }}
            >
              {pic ? (
                <Thumb className={styles.shelfPic} url={pic} />
              ) : (
                <span className={styles.shelfName}>{t(`town.build.categories.${c}`)}</span>
              )}
            </button>
          );
        })}
      </div>
      <h3 className={styles.shelfTitle}>
        {q ? t('town.build.search') : t(`town.build.categories.${shelf}`)}
      </h3>
      <div className={styles.grid} role="group" aria-label={t('town.build.pieces')}>
        {shown.map((id) => {
          const pic = thumbnail(id);
          return (
            <button
              key={id}
              type="button"
              className={`${styles.tile} ${id === view.item ? styles.selected : ''}`}
              aria-pressed={id === view.item}
              onClick={() => {
                onSelect(id);
              }}
            >
              {pic && <Thumb className={styles.tilePic} url={pic} />}
              <span className={styles.tileName}>{name(id)}</span>
            </button>
          );
        })}
      </div>
      {shown.length === 0 && <p className={styles.body}>{t('town.build.noResults')}</p>}
      <div className={styles.actions}>
        <button
          type="button"
          className={`${styles.button} ${styles.primary}`}
          aria-disabled={!view.canPlace}
          onClick={() => {
            if (view.canPlace) onPlace();
          }}
        >
          {t('town.build.place')}
        </button>
        <button
          type="button"
          className={styles.button}
          aria-disabled={!view.canRotate}
          aria-keyshortcuts="R"
          onClick={() => {
            if (view.canRotate) onRotate();
          }}
        >
          {t('town.build.rotate')}
        </button>
        {!view.carrying && (
          <button
            type="button"
            className={styles.button}
            aria-disabled={!view.canPickUp}
            aria-keyshortcuts="E"
            onClick={() => {
              if (view.canPickUp) onPickUp();
            }}
          >
            {t('town.build.pickUp')}
          </button>
        )}
        {view.display && (
          <button type="button" className={styles.button} onClick={onChooseItems}>
            {t('town.build.wardrobe.choose', {
              chosen: view.display.chosen.length,
              slots: view.display.slots,
            })}
          </button>
        )}
        <button
          type="button"
          className={styles.button}
          aria-disabled={!view.canRemove}
          onClick={() => {
            if (view.canRemove) onRemove();
          }}
        >
          {t('town.build.remove')}
        </button>
      </div>
      <p className={styles.hint}>
        {view.full
          ? t('town.build.full')
          : view.carrying
            ? t('town.build.hintCarrying')
            : view.paint
              ? t('town.build.hintPaint')
              : t('town.build.hint')}
      </p>
    </section>
  );
}

interface SelectionToolbarProps {
  selection: TownBuildSelection;
  thumbnail: string | null;
  /** Gets the toolbar's element, so the world can move it with the piece. */
  toolbarRef: (el: HTMLDivElement | null) => void;
  onMove: () => void;
  onRotate: () => void;
  onRemove: () => void;
}

/**
 * The selected piece's toolbar, floating over it: what it is, move it, turn
 * it, take it away. The world places it (setting --sel-x / --sel-y) as the
 * piece moves on screen.
 */
export function SelectionToolbar({
  selection,
  thumbnail,
  toolbarRef,
  onMove,
  onRotate,
  onRemove,
}: SelectionToolbarProps) {
  const { t } = useTranslation('common');
  const name = pieceName(t, selection.builtin);
  // A toolbar is one Tab stop: the arrow keys (and Home, End) move between its buttons.
  const [active, setActive] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const count = selection.canRotate ? 3 : 2;
  const current = Math.min(active, count - 1);
  const roving = (i: number) => ({
    ref: (el: HTMLButtonElement | null) => {
      buttons.current[i] = el;
    },
    tabIndex: i === current ? 0 : -1,
    onFocus: () => {
      setActive(i);
    },
  });
  return (
    <div
      ref={toolbarRef}
      className={styles.toolbar}
      role="toolbar"
      aria-label={t('town.build.selected', { name })}
      data-town-build
      onKeyDown={(e) => {
        const to =
          e.key === 'ArrowRight' || e.key === 'ArrowDown'
            ? (current + 1) % count
            : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
              ? (current - 1 + count) % count
              : e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? count - 1
                  : null;
        if (to === null) return;
        e.preventDefault();
        // Keep the world from walking with the arrow keys meanwhile.
        e.stopPropagation();
        setActive(to);
        buttons.current[to]?.focus();
      }}
    >
      <span className={styles.toolbarPiece} title={name}>
        {thumbnail && <Thumb className={styles.toolbarPic} url={thumbnail} />}
        <span className={styles.toolbarName}>{name}</span>
      </span>
      <button
        type="button"
        {...roving(0)}
        className={styles.toolbarButton}
        aria-label={t('town.build.pickUp')}
        title={t('town.build.pickUp')}
        aria-keyshortcuts="E"
        onClick={onMove}
      >
        <svg className={styles.icon} viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 1 5.5 3.5h1.75V7.25H3.5V5.5L1 8l2.5 2.5V8.75h3.75v3.75H5.5L8 15l2.5-2.5H8.75V8.75h3.75v1.75L15 8l-2.5-2.5v1.75H8.75V3.5h1.75z" />
        </svg>
      </button>
      {selection.canRotate && (
        <button
          type="button"
          {...roving(1)}
          className={styles.toolbarButton}
          aria-label={t('town.build.rotate')}
          title={t('town.build.rotate')}
          aria-keyshortcuts="R"
          onClick={onRotate}
        >
          <svg className={styles.icon} viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 2.5a5.5 5.5 0 1 0 5.4 6.5h-1.6A4 4 0 1 1 8 4c1.1 0 2.1.45 2.83 1.17L8.5 7.5H14V2l-2.1 2.1A5.48 5.48 0 0 0 8 2.5z" />
          </svg>
        </button>
      )}
      <button
        type="button"
        {...roving(count - 1)}
        className={styles.toolbarButton}
        aria-label={t('town.build.remove')}
        title={t('town.build.remove')}
        aria-keyshortcuts="Delete"
        onClick={onRemove}
      >
        <svg className={styles.icon} viewBox="0 0 16 16" aria-hidden="true">
          <path d="M6 1.5h4l.5 1H14V4H2V2.5h3.5zM3 5h10l-.8 9.5H3.8zm3 1.5v6.5h1.2V6.5zm2.8 0v6.5H10V6.5z" />
        </svg>
      </button>
    </div>
  );
}

interface BuildConsentProps {
  onAllow: () => void;
  onCancel: () => void;
}

/** Saving designs needs a permission older sessions don't have yet. */
export function BuildConsent({ onAllow, onCancel }: BuildConsentProps) {
  const { t } = useTranslation('common');
  return (
    <section className={styles.tray} aria-labelledby="town-build-consent-title">
      <div className={styles.header}>
        <h2 id="town-build-consent-title" className={styles.title}>
          {t('town.build.consent.title')}
        </h2>
      </div>
      <p className={styles.body}>{t('town.build.consent.body')}</p>
      <div className={styles.actions}>
        <button type="button" className={`${styles.button} ${styles.primary}`} onClick={onAllow}>
          {t('town.build.consent.allow')}
        </button>
        <button type="button" className={styles.button} onClick={onCancel}>
          {t('town.build.consent.notNow')}
        </button>
      </div>
    </section>
  );
}
