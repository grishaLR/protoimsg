import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import type { TownTheaterPerson } from '@protoimsg/shared';
import { fetchTheaterPeople, fetchTheaterVideos } from '../../lib/api';
import { isSafeUrl } from '../../lib/sanitize';
import { useAuth } from '../../hooks/useAuth';
import styles from './TownScreen.module.css';
import theater from './TownTheater.module.css';

const PUBLIC_API = 'https://public.api.bsky.app/xrpc';
/** getRelationships takes at most this many others at a time. */
const RELATIONSHIPS_BATCH = 30;

/** Which of `others` you follow (Bluesky's public graph). */
async function followedAmong(me: string, others: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < others.length; i += RELATIONSHIPS_BATCH) {
    const params = new URLSearchParams({ actor: me });
    for (const d of others.slice(i, i + RELATIONSHIPS_BATCH)) params.append('others', d);
    const res = await fetch(`${PUBLIC_API}/app.bsky.graph.getRelationships?${params.toString()}`);
    if (!res.ok) continue;
    const data = (await res.json()) as { relationships?: { did?: string; following?: string }[] };
    for (const r of data.relationships ?? []) if (r.did && r.following) out.add(r.did);
  }
  return out;
}

function duration(ms: number | null): string {
  if (ms === null) return '';
  const m = Math.round(ms / 60_000);
  return m >= 60
    ? `${String(Math.floor(m / 60))}:${String(m % 60).padStart(2, '0')}`
    : `${String(m)}m`;
}

interface PickerProps {
  onPick: (uri: string) => void;
  onClose: () => void;
}

/**
 * The free screen's picker: past streams by person — the people you follow
 * first, then everyone with recent past streams — or find someone by
 * handle. Everything listed has passed the server's screening.
 */
export function TownTheaterPicker({ onPick, onClose }: PickerProps) {
  const { t, i18n } = useTranslation('common');
  const { did } = useAuth();
  const [actor, setActor] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  // A modal dialog: focus stays inside it, Escape closes it, and focus goes
  // back to whatever opened it.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dialogRef.current?.showModal();
    searchRef.current?.focus();
    return () => {
      opener?.focus();
    };
  }, []);

  const people = useQuery({
    queryKey: ['town', 'theater', 'people'],
    queryFn: ({ signal }) => fetchTheaterPeople(signal),
    staleTime: 60_000,
  });
  const dids = useMemo(() => (people.data ?? []).map((p) => p.did), [people.data]);
  const followed = useQuery({
    queryKey: ['town', 'theater', 'followed', did, dids],
    queryFn: () => (did ? followedAmong(did, dids) : Promise.resolve(new Set<string>())),
    enabled: !!did && dids.length > 0,
    staleTime: 5 * 60_000,
  });
  const videos = useQuery({
    queryKey: ['town', 'theater', 'videos', actor],
    queryFn: ({ signal }) => (actor ? fetchTheaterVideos(actor, signal) : Promise.resolve(null)),
    enabled: !!actor,
    staleTime: 60_000,
  });

  const date = (iso: string) => {
    const at = Date.parse(iso);
    return Number.isFinite(at)
      ? new Intl.DateTimeFormat(i18n.language, { month: 'short', day: 'numeric' }).format(at)
      : '';
  };

  const personButton = (p: TownTheaterPerson) => (
    <li key={p.did}>
      <button
        type="button"
        className={theater.person}
        onClick={() => {
          setActor(p.did);
        }}
      >
        {p.avatar && isSafeUrl(p.avatar) ? (
          <img className={theater.avatar} src={p.avatar} alt="" loading="lazy" />
        ) : (
          <span className={theater.avatar} aria-hidden="true" />
        )}
        <span className={theater.personName}>
          <span>{p.displayName || `@${p.handle}`}</span>
          <span className={theater.dim}>@{p.handle}</span>
        </span>
        <span className={theater.dim}>{t('town.theater.pickCount', { count: p.count })}</span>
      </button>
    </li>
  );

  const all = people.data ?? [];
  const mine = all.filter((p) => followed.data?.has(p.did));
  const found = videos.data;
  // Over the whole page, not inside the room's little card.
  return createPortal(
    <dialog
      ref={dialogRef}
      className={theater.picker}
      aria-labelledby="town-theater-picker"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        // A click on the backdrop (the dialog itself, outside its content) closes it.
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={theater.pickerInner}>
        <div className={styles.header}>
          <h2 id="town-theater-picker" className={styles.title}>
            {t('town.theater.pickTitle')}
          </h2>
          <button type="button" className={styles.button} onClick={onClose}>
            {t('town.theater.pickClose')}
          </button>
        </div>
        <form
          className={theater.form}
          onSubmit={(e) => {
            e.preventDefault();
            const q = search.trim().replace(/^@/, '');
            if (q) setActor(q);
          }}
        >
          <input
            ref={searchRef}
            className={theater.input}
            value={search}
            maxLength={253}
            placeholder={t('town.theater.pickSearch')}
            aria-label={t('town.theater.pickSearch')}
            onChange={(e) => {
              setSearch(e.target.value);
            }}
          />
          <button type="submit" className={styles.button} disabled={!search.trim()}>
            {t('town.theater.pickFind')}
          </button>
        </form>
        <div className={theater.pickerBody}>
          {actor ? (
            <>
              <button
                type="button"
                className={`${styles.button} ${theater.back}`}
                onClick={() => {
                  setActor(null);
                }}
              >
                {t('town.theater.pickBack')}
              </button>
              {videos.isLoading && <p className={theater.note}>{t('town.theater.pickLoading')}</p>}
              {videos.isSuccess && !found && (
                <p className={theater.note}>{t('town.theater.pickNobody')}</p>
              )}
              {found && (
                <>
                  <h3 className={styles.heading}>
                    {found.person.displayName || `@${found.person.handle}`}
                  </h3>
                  {found.videos.length === 0 && (
                    <p className={theater.note}>{t('town.theater.pickNone')}</p>
                  )}
                  <ul className={styles.list}>
                    {found.videos.map((v) => (
                      <li key={v.uri}>
                        <button
                          type="button"
                          className={styles.item}
                          onClick={() => {
                            onPick(v.uri);
                          }}
                        >
                          <span>{v.title || t('town.screen.untitled')}</span>
                          <span className={theater.dim}>
                            {[date(v.createdAt), duration(v.durationMs)]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          ) : (
            <>
              {people.isLoading && <p className={theater.note}>{t('town.theater.pickLoading')}</p>}
              {mine.length > 0 && (
                <>
                  <h3 className={styles.heading}>{t('town.theater.pickFollowing')}</h3>
                  <ul className={styles.list}>{mine.map(personButton)}</ul>
                </>
              )}
              {all.length > 0 && (
                <>
                  <h3 className={styles.heading}>{t('town.theater.pickEveryone')}</h3>
                  <ul className={styles.list}>{all.map(personButton)}</ul>
                </>
              )}
              {people.isSuccess && all.length === 0 && (
                <p className={theater.note}>{t('town.theater.pickEmpty')}</p>
              )}
            </>
          )}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
