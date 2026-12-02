import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TheaterMessage, TownTheaterScreenView, TownTheaterShow } from '@protoimsg/shared';
import type { WorldEngine } from '../../town/WorldEngine';
import { ScreenPlayer, type PlayerState, type ScreenSource } from '../../town/streamPlace';
import {
  STREAM_CHAT_MAX,
  StreamChat,
  canPostStreamChat,
  postStreamChat,
  type StreamChatMessage,
} from '../../town/streamChat';
import { useAuth } from '../../hooks/useAuth';
import { fetchTheaterChatters } from '../../lib/api';
import { useBlocks } from '../../contexts/BlockContext';
import styles from './TownScreen.module.css';
import theater from './TownTheater.module.css';
import { TownTheaterPicker } from './TownTheaterPicker';

const CHAT_OPEN_KEY = 'protoimsg:theaterChatOpen';

/** Whether you left the theater's chat open (a per-browser convenience; open if unknown). */
function readChatOpen(): boolean {
  try {
    return localStorage.getItem(CHAT_OPEN_KEY) !== '0';
  } catch {
    return true;
  }
}

function writeChatOpen(open: boolean): void {
  try {
    localStorage.setItem(CHAT_OPEN_KEY, open ? '1' : '0');
  } catch {
    // Storage blocked: it just won't be remembered.
  }
}

/** New chat authors are checked together, this long after they first speak. */
const CHATTER_BATCH_MS = 250;
/** If they couldn't be checked, try again after this long. */
const CHATTER_RETRY_MS = 10_000;

/** Keys that move the scrubber (only they, released, send the room's new place). */
const SCRUB_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
]);

/** At most one message this often (stream.place's chat is shared by everyone watching). */
const SEND_GAP_MS = 1500;

/** A free screen's state, and when it arrived (for where playback is by now). */
export interface FreeScreenState {
  view: TownTheaterScreenView;
  receivedAt: number;
}

interface TownTheaterProps {
  engine: WorldEngine;
  /** Which screening room you're in (1–9). */
  room: number;
  /** What's live in it (null: nothing live; undefined: not known yet). */
  show: TownTheaterShow | null | undefined;
  /** No live stream: the room's free screen, as the server last said. */
  free: FreeScreenState | null;
  /** Use the free screen's remote. */
  onRemote: (msg: TheaterMessage) => void;
  /** Everyone else in the room (to pass the remote to). */
  others: readonly string[];
  nameOf: (did: string) => string;
}

/** Where a free screen's playback is now (s). */
function positionNow(free: FreeScreenState): number {
  const v = free.view;
  return v.playing ? v.position + (performance.now() - free.receivedAt) / 1000 : v.position;
}

function clock(s: number): string {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, '0');
  return h > 0 ? `${String(h)}:${String(m).padStart(2, '0')}:${sec}` : `${String(m)}:${sec}`;
}

/**
 * Inside one of the theater's screening rooms. A live stream plays on the
 * big screen, with its chat. With nothing live, it's a free screen: whoever
 * has the remote picks a past stream, and everyone in the room watches it
 * together, in step (the server keeps time). Muted until you turn the sound on.
 */
export function TownTheater({
  engine,
  room,
  show,
  free,
  onRemote,
  others,
  nameOf,
}: TownTheaterProps) {
  const { t } = useTranslation('common');
  const { did } = useAuth();
  const [muted, setMuted] = useState(true);
  const [picking, setPicking] = useState(false);
  const [playerState, setPlayerState] = useState<PlayerState>('idle');
  const playerRef = useRef<ScreenPlayer | null>(null);

  // The player, on the big screen while you're in the room.
  useEffect(() => {
    const player = new ScreenPlayer('auto');
    playerRef.current = player;
    player.onState = (state) => {
      setPlayerState(state);
      // Retrying or given up: drop the frozen last frame for the loader or the message.
      if (state === 'retrying' || state === 'failed') engine.clearScreenPicture();
    };
    engine.setScreenVideo(player.video);
    return () => {
      engine.setScreenVideo(null);
      player.destroy();
      playerRef.current = null;
    };
  }, [engine]);

  // What plays: the live stream, else the free screen's pick. Keyed on what
  // it is, not the objects, which are new each time they're looked at again.
  const liveDid = show?.kind === 'live' ? show.did : undefined;
  const pickUri = liveDid ? undefined : free?.view.video?.uri;
  useEffect(() => {
    const src: ScreenSource | null = liveDid
      ? { kind: 'live', did: liveDid }
      : pickUri
        ? { kind: 'video', uri: pickUri }
        : null;
    if (src) {
      void playerRef.current?.play(src);
    } else {
      // Nothing to play (a stream ended, or nothing's picked): stop, and clear the screen.
      playerRef.current?.stop();
      engine.clearScreenPicture();
    }
  }, [engine, liveDid, pickUri]);

  // A free screen keeps to the room's place: on each word from the server,
  // and now and then in between (a tab in the background drifts).
  const freeRef = useRef(free);
  freeRef.current = free;
  useEffect(() => {
    if (!free || liveDid || !free.view.video) return;
    playerRef.current?.sync(positionNow(free), free.view.playing);
  }, [free, liveDid]);
  useEffect(() => {
    if (liveDid || !pickUri) return;
    const timer = window.setInterval(() => {
      const f = freeRef.current;
      if (f?.view.video) playerRef.current?.sync(positionNow(f), f.view.playing);
    }, 5000);
    return () => {
      window.clearInterval(timer);
    };
  }, [liveDid, pickUri]);

  useEffect(() => {
    playerRef.current?.setMuted(muted);
  }, [muted]);

  // A free screen with nothing picked says so on the big screen, and what to do.
  const holder = free?.view.holder;
  const idle =
    playerState === 'failed'
      ? { title: t('town.theater.failedTitle'), hint: t('town.theater.failedHint') }
      : !liveDid && free && !free.view.video
        ? {
            title: t('town.theater.freeTitle'),
            hint:
              holder && holder === did
                ? t('town.theater.freeHintYours')
                : holder === null
                  ? t('town.theater.freeHintTake')
                  : t('town.theater.freeHintHeld', {
                      name: holder ? nameOf(holder) : t('town.theater.someone'),
                    }),
          }
        : null;
  const idleTitle = idle?.title;
  const idleHint = idle?.hint;
  useEffect(() => {
    engine.setScreenIdle(idleTitle && idleHint ? { title: idleTitle, hint: idleHint } : null);
    return () => {
      engine.setScreenIdle(null);
    };
  }, [engine, idleTitle, idleHint]);

  // Until its first frame, the screen shows stream.place's mark, spinning.
  const loading =
    (liveDid || pickUri) && playerState !== 'failed' ? t('town.theater.loading') : null;
  useEffect(() => {
    engine.setScreenLoading(loading);
    return () => {
      engine.setScreenLoading(null);
    };
  }, [engine, loading]);

  const [chatOpen, setChatOpen] = useState(readChatOpen);
  const titleId = 'town-theater-title';
  const liveShow = show?.kind === 'live' ? show : null;
  const picked = liveShow ? null : (free?.view.video ?? null);
  const playingNow = liveShow ?? picked;
  return (
    <section className={theater.theater} aria-labelledby={titleId}>
      <div className={styles.header}>
        <h2 id={titleId} className={styles.title}>
          {t('town.theater.room', { n: room })}
        </h2>
        <div className={theater.controls}>
          {playingNow && (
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
          {liveShow && (
            <button
              type="button"
              className={styles.button}
              aria-expanded={chatOpen}
              aria-controls="town-theater-chat"
              onClick={() => {
                setChatOpen((open) => {
                  writeChatOpen(!open);
                  return !open;
                });
              }}
            >
              {chatOpen ? t('town.theater.chatHide') : t('town.theater.chatShow')}
            </button>
          )}
        </div>
      </div>
      {playingNow && (
        <>
          <div className={styles.live}>
            <span className={liveShow ? styles.badge : styles.badgePast}>
              {liveShow ? t('town.screen.liveBadge') : t('town.theater.pastBadge')}
            </span>
            <span className={styles.liveTitle} title={playingNow.title}>
              {playingNow.title || t('town.screen.untitled')}
            </span>
          </div>
          <p className={styles.by}>
            <a
              className={theater.open}
              href={`https://stream.place/${encodeURIComponent(playingNow.handle)}`}
              target="_blank"
              rel="noopener noreferrer"
              title={t('town.theater.open')}
            >
              {t('town.theater.by', { handle: playingNow.handle })}
            </a>
          </p>
        </>
      )}
      {!liveShow && show !== undefined && free && (
        <Remote
          free={free}
          me={did}
          others={others}
          nameOf={nameOf}
          onRemote={onRemote}
          onChoose={() => {
            setPicking(true);
          }}
        />
      )}
      {playerState === 'failed' && (
        <div className={theater.remote}>
          <p className={theater.callout} role="alert">
            {t('town.theater.failedTitle')}
          </p>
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
      {!playingNow && <p className={styles.credit}>{t('town.screen.credit')}</p>}
      <p className={theater.note}>{t('town.screen.privacy')}</p>
      {liveShow && chatOpen && <TheaterChat streamer={liveShow.did} handle={liveShow.handle} />}
      {picking && (
        <TownTheaterPicker
          onPick={(uri) => {
            onRemote({ type: 'theater', action: 'pick', uri });
            setPicking(false);
          }}
          onClose={() => {
            setPicking(false);
          }}
        />
      )}
    </section>
  );
}

/**
 * A free screen's remote: who has it, and — for them — choosing a past
 * stream, play / pause, scrubbing through it, and passing the remote on.
 * Everyone else can take a remote nobody has, or answer one passed to them.
 */
function Remote({
  free,
  me,
  others,
  nameOf,
  onRemote,
  onChoose,
}: {
  free: FreeScreenState;
  me: string | null;
  others: readonly string[];
  nameOf: (did: string) => string;
  onRemote: (msg: TheaterMessage) => void;
  onChoose: () => void;
}) {
  const { t } = useTranslation('common');
  const v = free.view;
  const mine = !!me && v.holder === me;
  const who = (d: string) => (d ? nameOf(d) : t('town.theater.someone'));
  // The scrubber follows playback; while you drag it, it's yours.
  const [dragging, setDragging] = useState<number | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!v.playing) return;
    const timer = window.setInterval(() => {
      setTick((n) => n + 1);
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [v.playing]);
  const length = v.video?.durationMs ? v.video.durationMs / 1000 : null;
  const at = dragging ?? Math.min(positionNow(free), length ?? Infinity);
  const offeredToMe = !!me && v.offer?.to === me;

  return (
    <div className={theater.remote}>
      <p className={theater.dim} role="status">
        {mine
          ? t('town.theater.remoteYours')
          : v.holder === null
            ? t('town.theater.remoteFree')
            : t('town.theater.remoteHeld', { name: who(v.holder) })}
      </p>
      {!v.video && (
        <p className={theater.callout}>
          {mine
            ? t('town.theater.freeHintYours')
            : v.holder === null
              ? t('town.theater.freeHintTake')
              : t('town.theater.freeEmpty')}
        </p>
      )}
      {offeredToMe && v.offer && (
        <div className={theater.row}>
          <span>{t('town.theater.offeredYou', { name: who(v.offer.from) })}</span>
          <button
            type="button"
            className={styles.button}
            onClick={() => {
              onRemote({ type: 'theater', action: 'answer', accept: true });
            }}
          >
            {t('town.theater.offerAccept')}
          </button>
          <button
            type="button"
            className={styles.button}
            onClick={() => {
              onRemote({ type: 'theater', action: 'answer', accept: false });
            }}
          >
            {t('town.theater.offerDecline')}
          </button>
        </div>
      )}
      {v.holder === null && (
        <button
          type="button"
          className={styles.button}
          onClick={() => {
            onRemote({ type: 'theater', action: 'take' });
          }}
        >
          {t('town.theater.remoteTake')}
        </button>
      )}
      {mine && (
        <>
          <div className={theater.row}>
            <button
              type="button"
              className={`${styles.button} ${v.video ? '' : theater.primary}`}
              onClick={onChoose}
            >
              {t('town.theater.choose')}
            </button>
            {v.video && (
              <button
                type="button"
                className={styles.button}
                onClick={() => {
                  onRemote({ type: 'theater', action: v.playing ? 'pause' : 'play' });
                }}
              >
                {v.playing ? t('town.theater.pause') : t('town.theater.play')}
              </button>
            )}
          </div>
          {v.video && length !== null && (
            <div className={theater.row}>
              <input
                type="range"
                className={theater.scrub}
                min={0}
                max={Math.floor(length)}
                step={1}
                value={Math.floor(at)}
                aria-label={t('town.theater.scrub')}
                aria-valuetext={`${clock(at)} / ${clock(length)}`}
                onChange={(e) => {
                  setDragging(Number(e.target.value));
                }}
                onPointerUp={(e) => {
                  onRemote({
                    type: 'theater',
                    action: 'seek',
                    position: Number(e.currentTarget.value),
                  });
                  setDragging(null);
                }}
                onKeyUp={(e) => {
                  // Only a key that moved it (not Tab landing on it) jumps the room.
                  if (dragging === null || !SCRUB_KEYS.has(e.key)) return;
                  onRemote({
                    type: 'theater',
                    action: 'seek',
                    position: Number(e.currentTarget.value),
                  });
                  setDragging(null);
                }}
              />
              <span className={theater.time}>
                {clock(at)} / {clock(length)}
              </span>
            </div>
          )}
          {v.offer ? (
            <p className={theater.dim}>
              {t('town.theater.offerWaiting', { name: who(v.offer.to) })}
            </p>
          ) : (
            others.length > 0 && (
              <select
                className={theater.select}
                value=""
                aria-label={t('town.theater.pass')}
                onChange={(e) => {
                  if (e.target.value)
                    onRemote({ type: 'theater', action: 'offer', to: e.target.value });
                }}
              >
                <option value="">{t('town.theater.pass')}</option>
                {others.map((d) => (
                  <option key={d} value={d}>
                    {nameOf(d)}
                  </option>
                ))}
              </select>
            )
          )}
        </>
      )}
    </div>
  );
}

/**
 * A live stream's chat on stream.place: what's been said (as stream.place's
 * moderation leaves it, less anyone you've blocked), and a box to say
 * something — once your account lets protoimsg post stream.place chat.
 */
function TheaterChat({ streamer, handle }: { streamer: string; handle: string }) {
  const { t } = useTranslation('common');
  const { agent, did, grantedScopes, requestScopes } = useAuth();
  const { blockedDids } = useBlocks();
  const [messages, setMessages] = useState<readonly StreamChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const lastSentRef = useRef(0);
  const listRef = useRef<HTMLOListElement | null>(null);
  /** Following the newest message (not scrolled back to read). */
  const followRef = useRef(true);

  useEffect(() => {
    setMessages([]);
    const chat = new StreamChat(streamer, setMessages);
    return () => {
      chat.close();
    };
  }, [streamer]);

  // Our own screening on top of stream.place's: an author shows once the
  // server has cleared them (not banned here, no label that keeps them off
  // our screens). New authors are asked about together a moment after they
  // first speak (a busy chat still gets asked: the wait isn't restarted by
  // each new message); if the check can't be made, they wait, and it's
  // tried again after a while (not on every message meanwhile).
  const [cleared, setCleared] = useState<ReadonlySet<string>>(() => new Set());
  /** Authors checked, or being checked now (each is asked about once). */
  const askedRef = useRef(new Set<string>());
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  /** Ask about new authors soon (no-op while a batch is already waiting). */
  const askSoonRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    const ac = new AbortController();
    let timer: number | null = null;
    let backoffUntil = 0;
    const askSoon = () => {
      if (timer !== null || ac.signal.aborted) return;
      const wait = Math.max(CHATTER_BATCH_MS, backoffUntil - Date.now());
      timer = window.setTimeout(() => {
        timer = null;
        const ask = [...new Set(messagesRef.current.map((m) => m.did))]
          .filter((d) => !askedRef.current.has(d))
          .slice(0, 100);
        if (ask.length === 0) return;
        for (const d of ask) askedRef.current.add(d);
        fetchTheaterChatters(ask, ac.signal)
          .then(({ ok, later }) => {
            if (ac.signal.aborted) return;
            setCleared((prev) => new Set([...prev, ...ok]));
            // Not checked yet (too many new at once): ask about them again.
            for (const d of later) askedRef.current.delete(d);
            // More than a batch's worth: the rest next.
            askSoon();
          })
          .catch(() => {
            if (ac.signal.aborted) return;
            // Not checked: ask about them again in a while.
            for (const d of ask) askedRef.current.delete(d);
            backoffUntil = Date.now() + CHATTER_RETRY_MS;
            askSoon();
          });
      }, wait);
    };
    askSoonRef.current = askSoon;
    return () => {
      ac.abort();
      if (timer !== null) window.clearTimeout(timer);
      askSoonRef.current = () => undefined;
    };
  }, []);
  useEffect(() => {
    askSoonRef.current();
  }, [messages]);

  const shown = useMemo(
    () => messages.filter((m) => cleared.has(m.did) && !blockedDids.has(m.did)),
    [messages, cleared, blockedDids],
  );

  // Keep the newest in view, unless you've scrolled back.
  useEffect(() => {
    const list = listRef.current;
    if (list && followRef.current) list.scrollTop = list.scrollHeight;
  }, [shown]);

  const canPost = canPostStreamChat(grantedScopes);
  const send = async () => {
    const text = draft.trim();
    if (!text || !agent || !did || sending) return;
    if (Date.now() - lastSentRef.current < SEND_GAP_MS) return;
    setSending(true);
    setFailed(false);
    try {
      await postStreamChat(agent, did, streamer, text);
      lastSentRef.current = Date.now();
      setDraft('');
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  };

  return (
    <div id="town-theater-chat" className={theater.chat}>
      <ol
        ref={listRef}
        className={theater.messages}
        aria-label={t('town.theater.chatLabel', { handle })}
        role="log"
        onScroll={(e) => {
          const el = e.currentTarget;
          followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        {shown.map((m) => (
          <li key={m.uri} className={theater.message}>
            <span className={theater.author} title={`@${m.handle}`}>
              {m.displayName || `@${m.handle}`}
            </span>
            {m.text}
          </li>
        ))}
      </ol>
      {shown.length === 0 && <p className={theater.note}>{t('town.theater.chatEmpty')}</p>}
      {canPost && <p className={theater.note}>{t('town.theater.chatPublic')}</p>}
      {canPost ? (
        <form
          className={theater.form}
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <input
            className={theater.input}
            value={draft}
            maxLength={STREAM_CHAT_MAX}
            placeholder={t('town.theater.chatPlaceholder', { handle })}
            aria-label={t('town.theater.chatPlaceholder', { handle })}
            onChange={(e) => {
              setDraft(e.target.value);
            }}
          />
          <button type="submit" className={styles.button} disabled={sending || !draft.trim()}>
            {t('town.theater.chatSend')}
          </button>
        </form>
      ) : (
        <div className={theater.allow}>
          <button
            type="button"
            className={styles.button}
            onClick={() => {
              void requestScopes();
            }}
          >
            {t('town.theater.chatAllow')}
          </button>
          <p className={theater.note}>{t('town.theater.chatAllowHint')}</p>
        </div>
      )}
      {failed && (
        <p className={theater.note} role="alert">
          {t('town.theater.chatFailed')}
        </p>
      )}
    </div>
  );
}
