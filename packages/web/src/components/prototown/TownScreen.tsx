import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { fetchTheaterVideos } from '../../lib/api';
import type { WorldEngine } from '../../town/WorldEngine';
import {
  ScreenPlayer,
  streamerMedia,
  type ScreenSource,
  type StreamerMedia,
} from '../../town/streamPlace';
import styles from './TownScreen.module.css';

/** How often to look again whether the owner has gone live (or stopped). */
const LIVE_POLL_MS = 60_000;

interface TownScreenProps {
  engine: WorldEngine;
  /** Whose yard (and streams) this is. */
  owner: string;
  ownerName: string;
  /** It's your own yard. */
  mine: boolean;
  /** You're standing near the screen: show what's on, and the sound. */
  near: boolean;
}

function sameSource(a: ScreenSource | null, b: ScreenSource | null): boolean {
  if (!a || !b) return a === b;
  return a.kind === 'live' ? b.kind === 'live' : b.kind === 'video' && a.uri === b.uri;
}

function duration(ms: number | null): string {
  if (ms === null) return '';
  const m = Math.round(ms / 60_000);
  return m >= 60
    ? `${String(Math.floor(m / 60))}:${String(m % 60).padStart(2, '0')}`
    : `${String(m)}m`;
}

/**
 * The screen in a streamer's yard: plays their live stream when they're
 * live, else their latest past stream, muted until you turn the sound on.
 * The engine draws the picture on the screen; this runs the player and,
 * when you're near, shows what's on.
 */
export function TownScreen({ engine, owner, ownerName, mine, near }: TownScreenProps) {
  const { t } = useTranslation('common');
  const [found, setFound] = useState<StreamerMedia | null>(null);
  // The owner passes the theater's screening first (no one banned, labelled
  // adult/graphic/hidden; titles checked) — or their screen shows nothing.
  const screened = useQuery({
    queryKey: ['town', 'theater', 'videos', owner],
    queryFn: ({ signal }) => fetchTheaterVideos(owner, signal),
    staleTime: 60_000,
  });
  const media = useMemo<StreamerMedia | null>(() => {
    if (!found || !screened.isSuccess) return null;
    const ok = screened.data;
    if (!ok) return { live: null, videos: [] };
    const allowed = new Set(ok.videos.map((v) => v.uri));
    return { live: found.live, videos: found.videos.filter((v) => allowed.has(v.uri)) };
  }, [found, screened.isSuccess, screened.data]);
  const [source, setSource] = useState<ScreenSource | null>(null);
  const [muted, setMuted] = useState(true);
  /** The stream couldn't be loaded (after retrying): say so, and offer to try again. */
  const [failed, setFailed] = useState(false);
  const playerRef = useRef<ScreenPlayer | null>(null);
  /** Picked by hand: don't switch away from it when the live status changes. */
  const pickedRef = useRef(false);

  // The player, on the screen while this yard has one.
  useEffect(() => {
    const player = new ScreenPlayer();
    playerRef.current = player;
    player.onState = (state) => {
      setFailed(state === 'failed');
      if (state === 'retrying' || state === 'failed') engine.clearScreenPicture();
    };
    engine.setScreenVideo(player.video);
    return () => {
      engine.setScreenVideo(null);
      player.destroy();
      playerRef.current = null;
    };
  }, [engine]);

  // What they have to show; whether they're live, looked at again now and then.
  useEffect(() => {
    pickedRef.current = false;
    setSource(null);
    setFound(null);
    let ac = new AbortController();
    const look = () => {
      ac.abort();
      ac = new AbortController();
      const signal = ac.signal;
      void streamerMedia(owner, signal).then((m) => {
        if (!signal.aborted) setFound(m);
      });
    };
    look();
    const timer = window.setInterval(look, LIVE_POLL_MS);
    return () => {
      window.clearInterval(timer);
      ac.abort();
    };
  }, [owner]);

  // Live beats a past stream, unless you picked one.
  useEffect(() => {
    if (!media) return;
    setSource((cur) => {
      if (pickedRef.current && cur) return cur;
      if (media.live) return { kind: 'live', did: owner };
      const latest = media.videos[0];
      return latest ? { kind: 'video', uri: latest.uri } : null;
    });
  }, [media, owner]);

  const playing = useRef<ScreenSource | null>(null);
  useEffect(() => {
    const player = playerRef.current;
    if (!player || sameSource(playing.current, source)) return;
    playing.current = source;
    if (source) {
      void player.play(source);
    } else {
      player.stop();
      engine.clearScreenPicture();
    }
  }, [engine, source]);

  useEffect(() => {
    playerRef.current?.setMuted(muted);
  }, [muted]);

  if (!near) return null;
  const pick = (s: ScreenSource) => {
    pickedRef.current = true;
    setSource(s);
  };
  const live = media?.live ?? null;
  const videos = media?.videos ?? [];
  return (
    <section className={styles.screen} aria-labelledby="town-screen-title">
      <div className={styles.header}>
        <h2 id="town-screen-title" className={styles.title}>
          {mine ? t('town.screen.titleYours') : t('town.screen.title', { name: ownerName })}
        </h2>
        {source && (
          <button
            type="button"
            className={styles.button}
            onClick={() => {
              setMuted((m) => !m);
            }}
          >
            {muted ? t('town.screen.soundOn') : t('town.screen.soundOff')}
          </button>
        )}
      </div>
      {live && (
        <div className={styles.live}>
          <span className={styles.badge}>{t('town.screen.liveBadge')}</span>
          <span className={styles.liveTitle}>{live.title}</span>
          {source?.kind !== 'live' && (
            <button
              type="button"
              className={styles.button}
              onClick={() => {
                pick({ kind: 'live', did: owner });
              }}
            >
              {t('town.screen.watchLive')}
            </button>
          )}
        </div>
      )}
      {videos.length > 0 && (
        <>
          <h3 className={styles.heading}>{t('town.screen.past')}</h3>
          <ul className={styles.list}>
            {videos.map((v) => (
              <li key={v.uri}>
                <button
                  type="button"
                  className={styles.item}
                  aria-pressed={source?.kind === 'video' && source.uri === v.uri}
                  onClick={() => {
                    pick({ kind: 'video', uri: v.uri });
                  }}
                >
                  <span>{v.title || t('town.screen.untitled')}</span>
                  <span>{duration(v.durationMs)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {media && !live && videos.length === 0 && (
        <p className={styles.empty}>{t('town.screen.nothing')}</p>
      )}
      {failed && (
        <div className={styles.live}>
          <span className={styles.liveTitle} role="alert">
            {t('town.theater.failedTitle')}
          </span>
          <button
            type="button"
            className={styles.button}
            onClick={() => {
              playerRef.current?.retry();
            }}
          >
            {t('town.theater.retry')}
          </button>
        </div>
      )}
      <p className={styles.credit}>{t('town.screen.credit')}</p>
      <p className={styles.credit}>{t('town.screen.privacy')}</p>
    </section>
  );
}
