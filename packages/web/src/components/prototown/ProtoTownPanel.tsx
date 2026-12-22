import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import {
  TOWN_DEFAULT_LAYOUT,
  TOWN_DEFAULT_STYLE,
  TOWN_JOIN_ASK_MS,
  TOWN_LAYOUT_COLLECTION,
  TOWN_KNOCK_MS,
  TOWN_PROXIMITY,
  TOWN_SQUARE_LAYOUT,
  TOWN_TILE,
  parseTownSceneId,
  townArrival,
  townDoorwayTarget,
  townSceneId,
  townScenePublic,
  townHouseStyle,
  townShopIn,
  isTownItemId,
  validateTownLayout,
  upgradeTownLayout,
  townLayoutVersion,
  townDisplaySlots,
  mergeCabinetView,
} from '@protoimsg/shared';
import type {
  ArcadeCabinetId,
  ArcadeCabinetView,
  PresenceVisibility,
  ServerMessage,
  TownGate,
  TownPlacement,
  TownScene,
  TownDisplayed,
  PoolTableView,
  DartsBoardView,
  TownArcadeStationId,
  TownBuildingId,
  TownSceneKind,
  TownSpace,
  TownShopId,
  TownHouseStyle,
} from '@protoimsg/shared';
import { useAuth } from '../../hooks/useAuth';
import { useActorCollections } from '../../hooks/useActorRecords';
import { isStreamer } from '../../town/streamPlace';
import { fetchTheaterShows } from '../../lib/api';
import {
  effectiveVisibility,
  getCurrentStatus,
  setTownVisibilityCap,
} from '../../lib/presence-state';
import { useWebSocket } from '../../contexts/WebSocketContext';
import { ARCADE_PLAYABLE } from '../../town/arcade';
import {
  WorldEngine,
  type SignId,
  type TownBuildSelection,
  type TownBuildView,
} from '../../town/WorldEngine';
import { sceneSpace } from '../../town/map';
import { BuildConsent, BuildTray, SelectionToolbar } from './TownBuild';
import { TownRouteMap, type TownRouteStop } from './TownRouteMap';
import { WardrobePicker } from './TownWardrobe';
import { loadWardrobeItems } from '../../town/wardrobeItems';
import { canSaveLayouts, useLayoutSaver } from './useLayoutSaver';
import { pieceName } from './pieceName';
import { canSaveCollection, useTownCollection } from './useTownCollection';
import { townCatalog } from '../../town/catalog';
import { useProfiles } from '../../contexts/ProfileContext';
import { TownHere } from './TownHere';
import { TownPublicNotice } from './TownPublicNotice';
import { TownGuide, TownGuidePrompt } from './TownGuide';
import { PoolGame } from '../games/PoolGame';
import { DartsGame } from '../games/DartsGame';
import { SkeeBallGame } from '../games/SkeeBallGame';
import { BasketballGame } from '../games/BasketballGame';
import { TownSignpost } from './TownSignpost';
import { GuestList, KnockPrompt, RequestCards, type PendingRequest } from './TownKnock';
import { playDoorOpen, playImNotify } from '../../lib/sounds';
import {
  ProximityVoice,
  unlockTownAudio,
  type ProximityVideo,
  type VoiceStatus,
} from '../../town/ProximityVoice';
import { TownVideoWindow } from './TownVideoWindow';
import { TownBetaNotice } from './TownBetaNotice';
import { TownJoystick } from './TownJoystick';
import { TownScreen } from './TownScreen';
import { TownTheater, type FreeScreenState } from './TownTheater';
import styles from './ProtoTownPanel.module.css';

/** The cabinets' games load when you step up to one, not with the town. */
const TownCabinet = lazy(() => import('./TownCabinet').then((m) => ({ default: m.TownCabinet })));
const TownShop = lazy(() => import('./TownShop').then((m) => ({ default: m.TownShop })));
const TownCabinetWatch = lazy(() =>
  import('./TownCabinetWatch').then((m) => ({ default: m.TownCabinetWatch })),
);

/** Read through a ref: who else is playing at a cabinet (undefined: free, or you, or not a cabinet). */
function cabinetPlayerIn(
  players: Partial<Record<ArcadeCabinetId, string | null>>,
  station: TownArcadeStationId,
): string | null | undefined {
  return station === 'hopper' || station === 'hurdles' ? players[station] : undefined;
}

/** Arcade stations with something to play so far (the rest are coming soon). */
const PLAYABLE = ARCADE_PLAYABLE;

/** How often to look again at what's on in the theater. */
const THEATER_POLL_MS = 60_000;

/** Which screening room a scene is (1–9), if it's one of the theater's. */
function screenRoom(kind: TownSceneKind): number | null {
  const m = /^screen([1-9])$/.exec(kind);
  return m ? Number(m[1]) : null;
}

/** Which screening room a door sign leads to (1–9), if it's one of the theater's. */
function screenNumber(id: SignId): number | null {
  const m = /^door:screen([1-9])$/.exec(id);
  return m ? Number(m[1]) : null;
}

// Visibility-IS-location: the scene you're in decides who sees you online.
// Your own home doesn't narrow it — the town opens there, so it would hide
// everyone who's just signed in — your yard shows you to your community, and
// every public scene (the square and the buildings on it) is open to everyone.
function sceneCap(kind: TownSceneKind): PresenceVisibility {
  return kind === 'neighborhood' ? 'community' : 'everyone';
}

/**
 * Where you stand caps who sees you online; your own narrower setting still
 * wins ("invisible" stays invisible). Sets the shared cap — so the buddy list
 * and status menu respect it too — and returns what to send.
 */
function sceneVisibility(kind: TownSceneKind, fof: boolean): PresenceVisibility {
  // Friends-of-friends narrows the public scenes; buddy-list presence follows suit.
  setTownVisibilityCap(townScenePublic(kind) && fof ? 'community' : sceneCap(kind));
  return effectiveVisibility();
}

// Matches --cm-duration-slower: the fade covers the swap before we ask to enter.
const FADE_MS = 300;
// Past this, give up on the doorway and let the player walk on.
const ENTER_TIMEOUT_MS = 5000;

// Why a door didn't take you anywhere, or why you were moved.
type SceneError =
  | 'closed'
  | 'timeout'
  | 'outdated'
  | 'removed'
  | 'privateHouse'
  | 'visitOver'
  | 'noAnswer'
  | 'buildLoad';
type NoticeKey = 'removed' | 'privateHouse' | 'visitOver' | 'noAnswer';
const NOTICE_KEYS = new Set<SceneError>(['removed', 'privateHouse', 'visitOver', 'noAnswer']);

const KNOCKING_STORAGE_KEY = 'protoimsg:townKnocking';

function readKnockingOpen(): boolean {
  try {
    return localStorage.getItem(KNOCKING_STORAGE_KEY) !== 'closed';
  } catch {
    return true;
  }
}

function writeKnockingOpen(open: boolean): void {
  try {
    localStorage.setItem(KNOCKING_STORAGE_KEY, open ? 'open' : 'closed');
  } catch {
    // localStorage unavailable
  }
}

const FOF_STORAGE_KEY = 'protoimsg:townFof';
/** 'off' once you've sent the guide from your yard to the square (this device). */
const GUIDE_YARD_KEY = 'protoimsg:townGuideInYard';
// The signpost resolves names for at most this many neighborhoods.
const SIGNPOST_NAMES = 100;
// Gate signs sit four tiles (128 world px) apart; longer names would run into
// the next one.
const GATE_NAME_MAX = 12;

/** `did:plc:abcd1234…` — something to show while (or if) a profile won't load. */
function shortDid(did: string): string {
  return did.length > 16 ? `${did.slice(0, 16)}…` : did;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** A phone or tablet: you walk by tapping, not with keys. */
function isTouchFirst(): boolean {
  return window.matchMedia('(pointer: coarse)').matches;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const MIC_STORAGE_KEY = 'protoimsg:townMic';
// You joined audio once: later visits rejoin it on their own (your first
// click or keypress there unlocks playback).
const AUDIO_STORAGE_KEY = 'protoimsg:townAudio';
const VOLUME_TICK_MS = 250;
// Full volume inside the join radius, easing down for mesh members who are
// only linked through someone else.
const MIN_VOLUME = 0.3;
const FADE_DIST = TOWN_PROXIMITY.joinRadius * 3;

/** The open knock notification (closed when the knock ends or you look). */
let knockNotification: Notification | null = null;

/**
 * A system notification for a knock — only while the tab is in the
 * background, and only if you've allowed them (we never ask unprompted).
 * Never throws: some mobile browsers expose Notification but forbid
 * constructing one (they need a service worker), and a knock card must
 * never be lost to that.
 */
function notifyKnock(title: string, body: string): void {
  if (!document.hidden || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    knockNotification?.close();
    const n = new Notification(title, { body, tag: 'town-knock' });
    n.onclick = () => {
      window.focus();
      n.close();
    };
    knockNotification = n;
  } catch {
    void navigator.serviceWorker
      .getRegistration()
      .then((reg) => reg?.showNotification(title, { body, tag: 'town-knock' }))
      .catch(() => {});
  }
}

function closeKnockNotification(): void {
  knockNotification?.close();
  knockNotification = null;
}

/**
 * Friends-of-friends is the default: town is public, so the smaller crowd is
 * where everyone starts. Only an explicit "off" makes the square fully open.
 */
function readGuideYardPref(): boolean {
  try {
    return localStorage.getItem(GUIDE_YARD_KEY) !== 'off';
  } catch {
    return true;
  }
}

function readFofPref(): boolean {
  try {
    return localStorage.getItem(FOF_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

/** The once-only "you're out in public" card for the square. */
const PUBLIC_NOTICE_KEY = 'protoimsg:townPublicNoticeSeen';

function readPublicNoticeSeen(): boolean {
  try {
    return localStorage.getItem(PUBLIC_NOTICE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeFofPref(on: boolean): void {
  try {
    localStorage.setItem(FOF_STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    // localStorage unavailable
  }
}

function readMicPref(): boolean {
  try {
    return localStorage.getItem(MIC_STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

function readAudioPref(): boolean {
  try {
    return localStorage.getItem(AUDIO_STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

function writeAudioPref(on: boolean): void {
  try {
    localStorage.setItem(AUDIO_STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    // localStorage unavailable
  }
}

const SPRITE_TIP_KEY = 'protoimsg:townSpriteTipDismissed';

function readSpriteTipDismissed(): boolean {
  try {
    return localStorage.getItem(SPRITE_TIP_KEY) === '1';
  } catch {
    return false;
  }
}

function writeMicPref(on: boolean): void {
  try {
    localStorage.setItem(MIC_STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    // localStorage unavailable
  }
}

/**
 * What a home or yard looks like: the design the server sent, or — from a
 * server that predates designs — the default, so the room isn't bare.
 */
function layoutFor(kind: TownSceneKind, sent: TownPlacement[] | undefined): TownPlacement[] {
  const space = sceneSpace(kind);
  if (!space) return [];
  return sent ?? TOWN_DEFAULT_LAYOUT[space];
}

function volumeAt(dist: number | null): number {
  if (dist === null) return MIN_VOLUME;
  const { joinRadius } = TOWN_PROXIMITY;
  if (dist <= joinRadius) return 1;
  const t = Math.min(1, (dist - joinRadius) / (FADE_DIST - joinRadius));
  return 1 - t * (1 - MIN_VOLUME);
}

export function ProtoTownPanel() {
  const { t } = useTranslation('common');
  const { did, agent, grantedScopes, requestScopes } = useAuth();
  const { send, subscribe, connected } = useWebSocket();
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<WorldEngine | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const audioHostRef = useRef<HTMLDivElement>(null);
  const voiceRef = useRef<ProximityVoice | null>(null);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [micOn, setMicOn] = useState(readMicPref);
  const [micError, setMicError] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [nearbyCount, setNearbyCount] = useState(0);
  // Your network blocks voice media (campus/work Wi-Fi) — say so, and why.
  const [networkBlocked, setNetworkBlocked] = useState(false);
  // People in your conversation whose network blocks voice: they can't hear you.
  const [blockedPeers, setBlockedPeers] = useState<string[]>([]);
  // Joined audio (the scene's voice room), and where that connection stands.
  const [audioJoined, setAudioJoined] = useState(readAudioPref);
  const audioJoinedRef = useRef(audioJoined);
  audioJoinedRef.current = audioJoined;
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>('off');
  const [stayOn, setStayOn] = useState(false);
  // You have no rpg.actor sprite yet (wearing the default) — offer the link.
  const [spriteBorrowed, setSpriteBorrowed] = useState(false);
  const [spriteTipDismissed, setSpriteTipDismissed] = useState(readSpriteTipDismissed);
  const [scene, setScene] = useState<TownScene | null>(null);
  const sceneRef = useRef<TownScene | null>(null);
  // Door sign tooltip (hover/tap), and a short note when you enter a scene.
  const [signTip, setSignTip] = useState<{ sign: SignId; x: number; y: number } | null>(null);
  const [sceneNote, setSceneNote] = useState<TownSceneKind | null>(null);
  const [sceneError, setSceneError] = useState<SceneError | null>(null);
  // Whose neighborhood a "removed" / "knock soon" notice is about.
  const [noticeOwner, setNoticeOwner] = useState<string | null>(null);
  // The square's gate row, and neighborhoods beyond it (on the signpost).
  const [gates, setGates] = useState<TownGate[]>([]);
  const gatesRef = useRef<TownGate[]>([]);
  const [moreGates, setMoreGates] = useState<string[]>([]);
  const [signpostOpen, setSignpostOpen] = useState(false);
  // The square's guide (ProtoBuddy): standing beside him, and talking to him.
  const [guideNear, setGuideNear] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  /** The arcade station you're standing beside, and the game you've opened. */
  const [stationNear, setStationNear] = useState<TownArcadeStationId | null>(null);
  /** The district shop whose door you're at, and the one you're browsing. */
  const [shopNear, setShopNear] = useState<TownShopId | null>(null);
  const [shopOpen, setShopOpen] = useState<TownShopId | null>(null);
  // A streamer's screen in the yard here, and whether you're beside it.
  const [screenPresent, setScreenPresent] = useState(false);
  const [screenNear, setScreenNear] = useState(false);
  const [playing, setPlaying] = useState<TownArcadeStationId | null>(null);
  /** Watching someone play at a cabinet, on its screen made big. */
  const [watching, setWatching] = useState<ArcadeCabinetId | null>(null);
  /** Each cabinet as it stands (its whole log so far), and who's watching it. */
  const cabinetViewsRef = useRef(new Map<ArcadeCabinetId, ArcadeCabinetView>());
  const cabinetSubsRef = useRef(new Set<(view: ArcadeCabinetView) => void>());
  /** Who else is playing at each cabinet, for its prompt (changes only when a run starts or ends). */
  const [cabinetPlayers, setCabinetPlayers] = useState<
    Partial<Record<ArcadeCabinetId, string | null>>
  >({});
  const cabinetPlayersRef = useRef(cabinetPlayers);
  cabinetPlayersRef.current = cabinetPlayers;
  const cabinetPlayerAt = (station: TownArcadeStationId) =>
    cabinetPlayerIn(cabinetPlayersRef.current, station);
  /** The arcade's pool table as the server shows it to you (while you're in the arcade). */
  const [poolTable, setPoolTable] = useState<PoolTableView | null>(null);
  /** The arcade's dartboard, likewise. */
  const [dartsBoard, setDartsBoard] = useState<DartsBoardView | null>(null);
  /** The screening room's free screen (its remote, and what's playing), as the server last said. */
  const [freeScreen, setFreeScreen] = useState<FreeScreenState | null>(null);
  // He keeps you company in your own yard too, unless you sent him off.
  const [guideInYard, setGuideInYard] = useState(readGuideYardPref);
  const [fof, setFof] = useState(readFofPref);
  const [publicNoticeSeen, setPublicNoticeSeen] = useState(readPublicNoticeSeen);
  // Knocking: may you knock on this neighborhood's door; your knock prompt
  // (null = closed); knocks at your own door; your guests; your door's state.
  const canKnockRef = useRef(false);
  const [knockPrompt, setKnockPrompt] = useState<{ owner: string; knocking: boolean } | null>(null);
  const knockPromptRef = useRef(knockPrompt);
  knockPromptRef.current = knockPrompt;
  // Where the prompt opened: walking a tile away from it closes it.
  const promptAtRef = useRef<{ x: number; y: number } | null>(null);
  const [knocks, setKnocks] = useState<PendingRequest[]>([]);
  // Joining conversations: whether the server says "ask to join" applies,
  // whether we've already had an answer here (no re-offer until you step
  // away), your pending ask, and people asking to join yours.
  const [joinAvailable, setJoinAvailable] = useState(false);
  const [joinAnswered, setJoinAnswered] = useState(false);
  const [asking, setAsking] = useState(false);
  const [joinRequests, setJoinRequests] = useState<PendingRequest[]>([]);
  const [guests, setGuests] = useState<string[]>([]);
  // Everyone in this scene you may see, wherever they stand (server-filtered).
  // Null until the server says for this scene (never a misleading "0").
  const [here, setHere] = useState<{ dids: string[]; total: number } | null>(null);
  const [hereOpen, setHereOpen] = useState(false);
  const [knockingOpen, setKnockingOpen] = useState(readKnockingOpen);
  // Offer knock notifications only where the browser can still ask.
  const [canAskNotify, setCanAskNotify] = useState(
    () => 'Notification' in window && Notification.permission === 'default',
  );
  const knockingOpenRef = useRef(knockingOpen);
  knockingOpenRef.current = knockingOpen;
  const fofRef = useRef(fof);
  fofRef.current = fof;
  // Doorway hand-off: the fade is up and we're waiting to be let in.
  // The colour stays put while it fades back out, so it never flips mid-fade.
  /** The hand-off's fade (`ride`: what it says over the fade, riding a train there). */
  const [fade, setFade] = useState<{ to: TownSceneKind; on: boolean; ride?: string } | null>(null);
  const [routeOpen, setRouteOpen] = useState(false);
  const transitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Scene id the current doorway hand-off is heading to. */
  const pendingSceneRef = useRef<string | null>(null);
  const transitioningRef = useRef(false);
  // Until the server confirms our scene, we send no moves and trust no town
  // traffic — an older server would put us in a shared world we think is private.
  const sceneConfirmedRef = useRef(false);
  const [bannerShown, setBannerShown] = useState(false);
  const [micLive, setMicLive] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState(false);
  const [videos, setVideos] = useState<ProximityVideo[]>([]);
  const [cameraPending, setCameraPending] = useState(false);
  // Why the camera last changed — drives announcements + the "someone joined" notice.
  const [cameraEvent, setCameraEvent] = useState<'on' | 'off' | 'joined' | null>(null);
  // Other people's video starts hidden; you reveal each feed yourself.
  const [revealed, setRevealed] = useState<Set<string>>(() => new Set());
  const [touchFirst] = useState(isTouchFirst);
  // Designing your own home or yard: the tray's state, and the permission
  // prompt for sessions that can't save designs yet.
  const [buildView, setBuildView] = useState<TownBuildView | null>(null);
  const [buildSelection, setBuildSelection] = useState<TownBuildSelection | null>(null);
  // Where the selected piece's toolbar goes: the world says as the piece
  // moves on screen, straight onto the element (no render per frame).
  const selectionAt = useRef<{ x: number; y: number; below: boolean } | null>(null);
  const toolbarEl = useRef<HTMLDivElement | null>(null);
  const placeToolbar = useCallback(() => {
    const el = toolbarEl.current;
    const at = selectionAt.current;
    if (!el || !at) return;
    el.style.setProperty('--sel-x', `${String(at.x)}px`);
    el.style.setProperty('--sel-y', `${String(at.y)}px`);
    el.dataset.placed = '';
    if (at.below) el.dataset.below = '';
    else delete el.dataset.below;
  }, []);
  const toolbarRef = useCallback(
    (el: HTMLDivElement | null) => {
      toolbarEl.current = el;
      placeToolbar();
    },
    [placeToolbar],
  );
  // Where the top bar (scene chip, voice controls) ends, for panels that
  // must stay below it (the Decorator mustn't cover mute): a CSS variable on
  // the town's panel, kept up to date as the bar wraps or the banner moves it.
  const topBarRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const bar = topBarRef.current;
    const panel = bar?.parentElement;
    if (!bar || !panel) return;
    const measure = () => {
      panel.style.setProperty('--town-hud-bottom', `${String(bar.offsetTop + bar.offsetHeight)}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => {
      observer.disconnect();
    };
  }, [bannerShown]);
  const setViewInset = useCallback((right: number, bottom: number) => {
    engineRef.current?.setViewInset(right, bottom);
  }, []);
  const thumbnail = useCallback((id: string) => engineRef.current?.thumbnail(id) ?? null, []);
  const [consentOpen, setConsentOpen] = useState(false);
  // The items on this space's wardrobes, read from its owner's PDS (like the
  // items tab on their profile). A newer layout cancels an older read.
  const dressAbortRef = useRef<AbortController | null>(null);
  const dress = useCallback((scene: TownScene, placements: readonly TownPlacement[]) => {
    dressAbortRef.current?.abort();
    dressAbortRef.current = null;
    const engine = engineRef.current;
    if (!engine) return;
    const display = placements.flatMap((p) => p.display ?? []);
    if (!('owner' in scene) || display.length === 0) {
      engine.setDisplayItems([]);
      return;
    }
    const ac = new AbortController();
    dressAbortRef.current = ac;
    void loadWardrobeItems(scene.owner, display, ac.signal).then((items) => {
      if (!ac.signal.aborted && engineRef.current === engine) engine.setDisplayItems(items);
    });
  }, []);
  const dressRef = useRef(dress);
  dressRef.current = dress;
  useEffect(() => () => dressAbortRef.current?.abort(), []);

  // Choosing what your wardrobe shows: the piece, as it was when you opened it.
  const [wardrobeEdit, setWardrobeEdit] = useState<TownPlacement | null>(null);
  const canSave = canSaveLayouts(grantedScopes);
  const saver = useLayoutSaver(agent, did, send);
  const saverRef = useRef(saver);
  saverRef.current = saver;
  const designButtonRef = useRef<HTMLButtonElement>(null);
  // Reading your own design before building: no double starts.
  const buildLoadingRef = useRef(false);
  // Screen-reader announcement on voice transitions only, not every roster tick.
  const [announcement, setAnnouncement] = useState('');
  // A repeated message (same door, same signpost) must still be read out:
  // alternate a zero-width space so the live region always changes.
  const announce = useCallback((text: string) => {
    setAnnouncement((prev) => (prev === text ? `${text}\u200b` : text));
  }, []);
  const prevNearbyRef = useRef(0);
  const tRef = useRef(t);
  tRef.current = t;
  const sendRef = useRef(send);
  sendRef.current = send;
  const didRef = useRef(did);
  didRef.current = did;

  // Names for gate signs, the neighborhood you're visiting and the signpost.
  const nameDids = useMemo(() => {
    const out = new Set(gates.map((g) => g.owner));
    if (scene && 'owner' in scene) out.add(scene.owner);
    if (noticeOwner) out.add(noticeOwner);
    for (const k of knocks) out.add(k.from);
    for (const r of joinRequests) out.add(r.from);
    for (const g of guests) out.add(g);
    for (const b of blockedPeers) out.add(b);
    if (signpostOpen) for (const d of moreGates.slice(0, SIGNPOST_NAMES)) out.add(d);
    // Only while the list is open: a busy square shouldn't fetch 100 profiles.
    if (hereOpen && here) for (const d of here.dids) out.add(d);
    // Whoever's at the pool table or on its chalkboard.
    if (poolTable) {
      for (const d of [...poolTable.seats, ...poolTable.queue, ...(poolTable.lastWinners ?? [])]) {
        if (d) out.add(d);
      }
    }
    // Likewise at the dartboard.
    if (dartsBoard) {
      for (const d of [
        ...dartsBoard.seats,
        ...dartsBoard.queue,
        dartsBoard.lastWinner?.did ?? null,
      ]) {
        if (d) out.add(d);
      }
    }
    if (did) out.delete(did);
    return [...out];
  }, [
    poolTable,
    dartsBoard,
    gates,
    scene,
    noticeOwner,
    signpostOpen,
    moreGates,
    knocks,
    joinRequests,
    guests,
    blockedPeers,
    hereOpen,
    here,
    did,
  ]);
  const { getProfile, version: namesVersion } = useProfiles(nameDids);
  const nameOf = useCallback(
    (d: string) => {
      const p = getProfile(d);
      return p?.displayName || p?.handle || shortDid(d);
    },
    [getProfile],
  );
  const nameOfRef = useRef(nameOf);
  nameOfRef.current = nameOf;
  const getProfileRef = useRef(getProfile);
  getProfileRef.current = getProfile;

  /** What a sign in the world says — the engine asks; i18n and names live here. */
  const signText = useCallback(
    (id: SignId): string => {
      const tt = tRef.current;
      const here = sceneRef.current;
      if (id.startsWith('gate:')) {
        const owner = id.slice('gate:'.length);
        return clip(
          owner === did ? tt('town.doors.neighborhood.label') : nameOfRef.current(owner),
          GATE_NAME_MAX,
        );
      }
      if (id === 'door:home' && here?.kind === 'neighborhood' && here.owner !== did) {
        return tt('town.doors.houseOf.label', { name: nameOfRef.current(here.owner) });
      }
      if (id === 'door:home') return tt('town.doors.home.label');
      if (id === 'door:neighborhood' && here?.kind === 'home' && here.owner !== did) {
        return tt('town.doors.neighborhoodOf.label', { name: nameOfRef.current(here.owner) });
      }
      if (id === 'door:neighborhood') return tt('town.doors.neighborhood.label');
      if (id === 'door:square') return tt('town.doors.square.label');
      // Out of an Old Town shop: back onto its street.
      if (id === 'door:oldTown') return tt('town.doors.oldTown.label');
      // Out of the arcade's restrooms: back into the arcade.
      if (id === 'door:arcade') return tt('town.buildings.names.arcade');
      // Inside the theater: the lobby's doors to its screening rooms, and the way back.
      if (id === 'door:theater') return tt('town.doors.lobby.label');
      // From the lobby it's the way on to more screens; from a room off the hallway, the way back.
      if (id === 'door:theaterHall') {
        return here?.kind === 'theater'
          ? tt('town.doors.theaterHall.label')
          : tt('town.doors.hallway.label');
      }
      const screen = screenNumber(id);
      if (screen) return tt('town.doors.screen.label', { n: screen });
      if (id === 'signpost') return tt('town.signpost.label');
      if (id.startsWith('marquee:')) {
        return tt(`town.buildings.names.${id.slice('marquee:'.length) as TownBuildingId}`);
      }
      if (id.startsWith('station:')) {
        return tt(`town.arcade.stations.${id.slice('station:'.length) as TownArcadeStationId}`);
      }
      if (id.startsWith('shop:')) {
        return tt(`town.collect.shops.${id.slice('shop:'.length) as TownShopId}`);
      }
      // Over the roof: how it's coming along (its name is on the marquee).
      return tt('town.buildings.underConstruction');
    },
    [did],
  );
  /** A name at the pool table or dartboard — or "someone", for a player you can't see here. */
  const poolNameOf = useCallback(
    (d: string | null) => (d ? nameOf(d) : t('town.pool.live.someone')),
    [nameOf, t],
  );
  const cabinetNameOfRef = useRef(poolNameOf);
  cabinetNameOfRef.current = poolNameOf;

  const signTextRef = useRef(signText);
  signTextRef.current = signText;
  /** Finish a doorway hand-off: drop the fade, and on failure step back off the door. */
  const endTransition = useCallback((error?: SceneError) => {
    if (!transitioningRef.current) return;
    transitioningRef.current = false;
    pendingSceneRef.current = null;
    if (transitionTimerRef.current) clearTimeout(transitionTimerRef.current);
    transitionTimerRef.current = null;
    setFade((f) => f && { ...f, on: false });
    if (error) {
      engineRef.current?.leaveDoorway();
      setSceneError(error);
    }
  }, []);

  /**
   * Head for `target`: fade, door sound, then ask the server to let us in.
   * The swap happens when town_state for that scene arrives.
   */
  const startTransition = useCallback(
    (target: TownScene, ride?: string): boolean => {
      const from = sceneRef.current;
      if (!from || transitioningRef.current) return false;
      const spawn = townArrival(target.kind, from.kind);
      transitioningRef.current = true;
      pendingSceneRef.current = townSceneId(target);
      setFade({ to: target.kind, on: true, ...(ride ? { ride } : {}) });
      setSceneNote(null);
      setSceneError(null);
      setSignpostOpen(false);
      setRouteOpen(false);
      setGuideNear(false);
      setGuideOpen(false);
      playDoorOpen();
      transitionTimerRef.current = setTimeout(
        () => {
          sendRef.current({
            type: 'town_join',
            scene: townSceneId(target),
            x: spawn.x,
            y: spawn.y,
            dir: spawn.dir,
            fof: fofRef.current,
          });
          transitionTimerRef.current = setTimeout(() => {
            endTransition('timeout');
            // The server may have moved us after all — pull it back to where we are.
            const here = sceneRef.current;
            const p = engineRef.current?.getPosition();
            if (here && p) {
              sendRef.current({ type: 'town_join', scene: townSceneId(here), ...p });
            }
          }, ENTER_TIMEOUT_MS);
        },
        prefersReducedMotion() ? 0 : FADE_MS,
      );
      return true;
    },
    [endTransition],
  );

  /** Your door's state, from the server or a toggle: show it and remember it. */
  const adoptKnocking = useCallback((open: boolean) => {
    setKnockingOpen(open);
    writeKnockingOpen(open);
  }, []);

  /** Take in a new gate row (square only). */
  const applyGates = useCallback((next: TownGate[], more: string[]) => {
    gatesRef.current = next;
    setGates(next);
    setMoreGates(more);
    engineRef.current?.setGates(next, more.length > 0);
  }, []);

  /** Now standing in `next`: remember it, say where you are, update who sees you. */
  const arriveIn = useCallback((next: TownScene) => {
    sceneRef.current = next;
    setScene(next);
    setSceneNote(next.kind);
    setSceneError(null);
    setSignTip(null);
    setKnockPrompt(null);
    setJoinRequests([]);
    setAsking(false);
    // The server sends the new scene's list shortly; never show the old one.
    setHere(null);
    // Knock cards and the guest list only make sense inside your own home.
    if (next.kind !== 'home' || next.owner !== didRef.current) {
      setKnocks([]);
      setGuests([]);
    }
    sendRef.current({
      type: 'status_change',
      ...getCurrentStatus(),
      visibleTo: sceneVisibility(next.kind, fofRef.current),
    });
  }, []);

  // Bumped when an engine finishes initialising — gates the WS-join effect so
  // it runs once the engine is ready, and re-runs when the engine is recreated.
  const [engineEpoch, setEngineEpoch] = useState(0);
  // Stream on stream.place? Then the builder offers you a screen for your yard.
  const ownCollections = useActorCollections(did ?? undefined);
  const streamer = isStreamer(ownCollections.data?.collections);
  useEffect(() => {
    if (engineEpoch > 0) engineRef.current?.setStreamer(streamer);
  }, [streamer, engineEpoch]);
  // What you've collected in the shops: the builder offers it, the rules allow it.
  const collection = useTownCollection(agent, did, send);
  const collectionRef = useRef(collection);
  collectionRef.current = collection;
  const canCollect = canSaveCollection(grantedScopes);
  useEffect(() => {
    if (engineEpoch > 0) engineRef.current?.setCollection(collection.ids);
  }, [collection.ids, engineEpoch]);

  // What's on in the square's theater (the server picks, for everyone), while
  // you're in it: the lobby shows each room's still, each room plays its show.
  const inTheater =
    !!scene &&
    (scene.kind === 'theater' || scene.kind === 'theaterHall' || screenRoom(scene.kind) !== null);
  const theater = useQuery({
    queryKey: ['town', 'theater'],
    queryFn: ({ signal }) => fetchTheaterShows(signal),
    enabled: inTheater,
    staleTime: THEATER_POLL_MS / 2,
    refetchInterval: THEATER_POLL_MS,
  });
  const theaterShows = inTheater ? theater.data : undefined;
  useEffect(() => {
    if (engineEpoch > 0) engineRef.current?.setTheaterShows(theaterShows ?? []);
  }, [theaterShows, engineEpoch]);
  // How a free screen invites you in, beside its door and on its sign.
  useEffect(() => {
    if (engineEpoch === 0) return;
    engineRef.current?.setFreeScreenText({
      title: t('town.theater.freeTitle'),
      hint: t('town.theater.freeHint'),
      door: t('town.theater.freeDoor'),
    });
  }, [t, engineEpoch]);

  // Engine lifecycle — tied to the authenticated DID. town_leave is sent here
  // (real unmount / DID change), never on a transient reconnect.
  useEffect(() => {
    const container = containerRef.current;
    const audioHost = audioHostRef.current;
    if (!container || !audioHost || !did) return;
    const engine = new WorldEngine();
    engineRef.current = engine;
    const home: TownScene = { kind: 'home', owner: did };
    sceneRef.current = home;
    setScene(home);
    // Capped from the first moment — before the socket or engine is ready, so
    // a buddy-list resend can't widen it in between.
    setTownVisibilityCap(sceneCap('home'));

    const voice = new ProximityVoice(audioHost, did, readMicPref());
    voiceRef.current = voice;
    let wasBlocked = false;
    voice.onStatusChange = (status) => {
      setVoiceStatus(status);
      // Only trouble is announced — not every door's connecting → connected.
      // A blocked network already said why; "failed" right after would
      // replace that message in the live region before it's read.
      if (status === 'reconnecting' || (status === 'failed' && !wasBlocked)) {
        announce(tRef.current(`town.voice.status.${status}`));
      }
    };
    voice.onStayChange = setStayOn;
    voice.onNetworkBlockedChange = (blocked) => {
      setNetworkBlocked(blocked);
      // Re-sent with each voice assignment: the server forgets it on a new
      // socket or scene. It ignores repeats.
      sendRef.current({ type: 'town_voice_status', netBlocked: blocked });
      if (blocked && !wasBlocked) announce(tRef.current('town.voice.networkBlocked'));
      wasBlocked = blocked;
    };
    voice.onBlockedPeersChange = (dids) => {
      setBlockedPeers((prev) =>
        prev.length === dids.length && prev.every((d, i) => d === dids[i]) ? prev : dids,
      );
    };
    voice.setJoined(audioJoinedRef.current);
    voice.onMembersChange = (dids) => {
      engine.setVoiceCluster(dids);
      setNearbyCount(Math.max(0, dids.length - 1));
    };
    voice.onSpeakingChange = (dids) => {
      engine.setSpeaking(dids);
    };
    voice.onAudioBlockedChange = setAudioBlocked;
    voice.onLiveChange = setMicLive;
    voice.onVideoChange = setVideos;
    voice.onCameraChange = (on, reason) => {
      setCameraOn(on);
      // 'ended' is already covered by the "voice ended" announcement.
      if (reason !== 'ended') setCameraEvent(on ? 'on' : (reason ?? 'off'));
    };
    voice.onCameraPendingChange = setCameraPending;
    voice.onCameraError = () => {
      setCameraError(true);
    };
    voice.onMicError = () => {
      setMicOn(false);
      setMicError(true);
      writeMicPref(false);
    };
    voice.onRequestRefresh = () => {
      sendRef.current({ type: 'town_voice_refresh' });
    };
    const volumeTimer = setInterval(() => {
      // A house is one conversation: everyone inside is at full volume.
      const inHome = sceneRef.current?.kind === 'home';
      voice.setVolumes((peerDid) => (inHome ? 1 : volumeAt(engine.distanceTo(peerDid))));
    }, VOLUME_TICK_MS);
    // Walking (a keypress) or clicking is a user gesture — use it to lift any
    // autoplay block so the "click to hear" button is rarely needed.
    const unlockAudio = (): void => {
      unlockTownAudio();
      void voice.startAudio();
    };
    window.addEventListener('keydown', unlockAudio);
    window.addEventListener('pointerdown', unlockAudio);

    engine.onOwnSprite = setSpriteBorrowed;
    engine.onMove = (x, y, dir, sprint) => {
      // Not mid-doorway either: a move landing after the server has switched
      // scenes would place us in the new scene at the old coordinates.
      if (sceneConfirmedRef.current && !transitioningRef.current) {
        sendRef.current({ type: 'town_move', x, y, dir, ...(sprint ? { sprint } : {}) });
      }
      // Walked away from the door without knocking: put the prompt away.
      const at = promptAtRef.current;
      const prompt = knockPromptRef.current;
      if (prompt && !prompt.knocking && at && Math.hypot(x - at.x, y - at.y) > TOWN_TILE) {
        promptAtRef.current = null;
        setKnockPrompt(null);
      }
    };
    engine.onSignHover = (sign, x, y) => {
      setSignTip(sign ? { sign, x, y } : null);
    };
    // Stepped onto a doorway. Someone else's house: their inner circle gets
    // a knock prompt, anyone else just a name on the door. An empty gate
    // slot is just fence.
    engine.onDoorway = (door) => {
      const from = sceneRef.current;
      if (!from) return;
      if (door.to === 'home' && from.kind === 'neighborhood' && from.owner !== did) {
        engine.leaveDoorway();
        if (canKnockRef.current) {
          const p = engine.getPosition();
          promptAtRef.current = { x: p.x, y: p.y };
          if (!knockPromptRef.current) {
            announce(tRef.current('town.knock.prompt', { name: nameOfRef.current(from.owner) }));
          }
          setKnockPrompt((k) => k ?? { owner: from.owner, knocking: false });
        } else {
          setNoticeOwner(from.owner);
          setSceneError('privateHouse');
        }
        return;
      }
      const target = townDoorwayTarget(from, door, gatesRef.current);
      if (!target) {
        engine.leaveDoorway();
        return;
      }
      startTransition(target);
    };
    engine.onPlatformEdge = (on) => {
      setRouteOpen(on);
      if (on) announce(tRef.current('town.station.title'));
    };
    engine.onSignpost = (on) => {
      setSignpostOpen(on);
      if (on) announce(tRef.current('town.signpost.title'));
    };
    engine.onGuideNear = (near) => {
      setGuideNear(near);
      if (near) {
        const tr = tRef.current;
        announce(
          `${tr('town.guide.talk', { name: tr('town.guide.name') })}. ${tr('town.guide.talkHint')}`,
        );
      } else setGuideOpen(false);
    };
    engine.onGuideTalk = () => {
      setGuideOpen(true);
    };
    engine.onStationNear = (station) => {
      setStationNear(station);
      if (station && PLAYABLE.has(station)) {
        const tr = tRef.current;
        const name = tr(`town.arcade.stations.${station}`);
        const player = cabinetPlayerAt(station);
        const prompt =
          player === undefined
            ? tr('town.arcade.play', { name })
            : tr('town.arcade.watch.prompt', {
                name: cabinetNameOfRef.current(player),
                game: name,
              });
        announce(`${prompt}. ${tr('town.arcade.playHint')}`);
      }
    };
    engine.onScreenPresent = setScreenPresent;
    engine.onScreenNear = setScreenNear;
    engine.onShopNear = (shop) => {
      setShopNear(shop);
      if (shop) {
        const tr = tRef.current;
        announce(
          `${tr('town.collect.prompt', { shop: tr(`town.collect.shops.${shop}`) })}. ${tr('town.arcade.playHint')}`,
        );
      }
    };
    engine.onShopUse = (shop) => {
      setShopOpen(shop);
    };
    engine.onStationUse = (station) => {
      if (!PLAYABLE.has(station)) return;
      if (
        cabinetPlayerAt(station) !== undefined &&
        (station === 'hopper' || station === 'hurdles')
      ) {
        setWatching(station);
      } else setPlaying(station);
    };
    let building = false;
    let heldItem: string | null = null;
    engine.onBuildChange = (view) => {
      if (building !== (view !== null)) {
        building = view !== null;
        announce(tRef.current(view ? 'town.build.announceOn' : 'town.build.announceOff'));
      } else if (view && view.item !== heldItem) {
        // Switched pieces: say which one is in hand now.
        announce(pieceName(tRef.current, view.item));
      }
      heldItem = view?.item ?? null;
      setBuildView(view);
      if (view) return;
      // Done designing: save now rather than after the quiet moment.
      saverRef.current.flush();
      // Focus was in the tray that's about to go: keep it on the Design button.
      if (document.activeElement?.closest('[data-town-build]')) {
        requestAnimationFrame(() => designButtonRef.current?.focus());
      }
    };
    engine.onBuildSelect = (sel) => {
      selectionAt.current = null;
      setBuildSelection(sel);
      if (sel)
        announce(
          tRef.current('town.build.selected', {
            name: pieceName(tRef.current, sel.builtin),
          }),
        );
    };
    engine.onBuildSelectMove = (x, y, below) => {
      selectionAt.current = { x, y, below };
      placeToolbar();
    };
    engine.onBuildRequest = () => {
      void startBuildingRef.current();
    };
    engine.onBuildAction = (action) => {
      announce(tRef.current(`town.build.announce.${action}`));
    };
    engine.onWardrobePlaced = (piece) => {
      setWardrobeEdit(piece);
    };
    engine.onLayoutEdit = (space, placements) => {
      saverRef.current.queue(space, placements, engine.getHouseStyle());
      // Your own edits: your wardrobe's picks show as you make them.
      const here = sceneRef.current;
      if (here) dressRef.current(here, placements);
    };
    void engine.init(container, did, home.kind).then(() => {
      if (engineRef.current === engine) setEngineEpoch((e) => e + 1);
    });
    engine.setSignText((id) => signTextRef.current(id));
    return () => {
      clearInterval(volumeTimer);
      window.removeEventListener('keydown', unlockAudio);
      window.removeEventListener('pointerdown', unlockAudio);
      voiceRef.current = null;
      voice.destroy();
      setVoiceSupported(false);
      setNearbyCount(0);
      setVoiceStatus('off');
      setNetworkBlocked(false);
      setBlockedPeers([]);
      setStayOn(false);
      setJoinAvailable(false);
      setJoinAnswered(false);
      setAsking(false);
      setJoinRequests([]);
      endTransition();
      sceneRef.current = null;
      setScene(null);
      gatesRef.current = [];
      setGates([]);
      setMoreGates([]);
      setHere(null);
      setHereOpen(false);
      setSignpostOpen(false);
      setGuideNear(false);
      setGuideOpen(false);
      setAudioBlocked(false);
      setMicLive(false);
      setCameraOn(false);
      setCameraError(false);
      setCameraPending(false);
      setCameraEvent(null);
      setVideos([]);
      setRevealed(new Set());
      setMicError(false);
      setBuildView(null);
      setConsentOpen(false);
      sendRef.current({ type: 'town_leave' });
      // Leaving town: lift the cap and restore your own setting.
      setTownVisibilityCap(null);
      sendRef.current({
        type: 'status_change',
        ...getCurrentStatus(),
        visibleTo: effectiveVisibility(),
      });
      engineRef.current = null;
      engine.destroy();
    };
  }, [did, endTransition, startTransition]);

  // Join the town and subscribe to peer events — only once the socket is
  // connected and the engine is ready.
  useEffect(() => {
    if (!connected || engineEpoch === 0) return;
    const engine = engineRef.current;
    if (!engine) return;
    // (Re)join wherever we are — a reconnect puts you back in the same scene.
    const current = sceneRef.current;
    if (!current) return;
    const p = engine.getPosition();
    // Friends-of-friends mode is per socket — a new connection carries it in
    // the join so the very first view is already narrowed.
    send({
      type: 'town_join',
      scene: townSceneId(current),
      x: p.x,
      y: p.y,
      dir: p.dir,
      fof: fofRef.current,
      // Audio rides along so the voice room is ready at once; a reconnect
      // also offers the identity it still holds, to resume it.
      voice: audioJoinedRef.current,
      ...(audioJoinedRef.current && voiceRef.current?.selfPid
        ? { voicePid: voiceRef.current.selfPid }
        : {}),
    });
    // Your door's state lives on the server (all your tabs share it). Only a
    // closed door is restated — a stale tab must never reopen it.
    if (!readKnockingOpen()) send({ type: 'town_knocking', open: false });
    // Knocks and join requests don't survive a reconnect on the server.
    setKnocks([]);
    setKnockPrompt(null);
    setJoinRequests([]);
    setAsking(false);
    send({
      type: 'status_change',
      ...getCurrentStatus(),
      visibleTo: sceneVisibility(current.kind, fofRef.current),
    });
    sceneConfirmedRef.current = false;
    const unsub = subscribe((msg: ServerMessage) => {
      const e = engineRef.current;
      if (!e) return;
      if (msg.type === 'town_denied' && !sceneConfirmedRef.current) {
        // The scene we rejoined won't have us any more (an older server says
        // so with a bare refusal): go home, and mark it as where we're
        // heading so its town_state is adopted rather than "corrected".
        const p = e.getPosition();
        if (didRef.current) {
          const home = townSceneId({ kind: 'home', owner: didRef.current });
          pendingSceneRef.current = home;
          send({ type: 'town_join', scene: home, ...p });
        }
        return;
      }
      if (msg.type.startsWith('town_') && msg.type !== 'town_state' && !sceneConfirmedRef.current) {
        return;
      }
      switch (msg.type) {
        case 'town_state': {
          // A server without scenes (deploy skew) ignores the scene we asked
          // for and drops us into one shared world: leave at once, show nobody.
          if (typeof (msg.data as Partial<typeof msg.data>).scene !== 'string') {
            send({ type: 'town_leave' });
            e.setPeers([]);
            void voiceRef.current?.setConversation(null);
            void voiceRef.current?.setVoiceRoom(null);
            endTransition('outdated');
            setSceneError('outdated');
            return;
          }
          sceneConfirmedRef.current = true;
          const cur = sceneRef.current;
          const next = parseTownSceneId(msg.data.scene);
          // The gate row comes first: the square is built with it. A server
          // that predates gates sends none — keep at least your own gate open.
          if (msg.data.gates) applyGates(msg.data.gates, msg.data.moreGates ?? []);
          else if (next?.kind === 'square' && did) {
            applyGates([{ owner: did, slot: TOWN_SQUARE_LAYOUT.ownSlot }], []);
          }
          canKnockRef.current = msg.data.canKnock ?? false;
          if (msg.data.knockingOpen !== undefined) adoptKnocking(msg.data.knockingOpen);
          if (msg.data.reason && next) {
            // The server moved us: let in after a knock, the visit ended, or
            // we lost access (taken off the owner's list, or a block).
            const left = cur && 'owner' in cur ? cur.owner : null;
            e.setWindowLit(msg.data.windowLit ?? false);
            arriveIn(next); // first, so the new scene's signs read right
            e.enterScene(
              next.kind,
              msg.data.self,
              layoutFor(next.kind, msg.data.layout),
              msg.data.style,
            );
            dressRef.current(next, layoutFor(next.kind, msg.data.layout));
            endTransition();
            if (msg.data.reason === 'visitOver') setSceneError('visitOver');
            else if (msg.data.reason === 'removed' && left) {
              setNoticeOwner(left);
              setSceneError('removed');
            }
          } else if (msg.data.scene === pendingSceneRef.current && next) {
            // Let in: swap scenes behind the fade, then lift it.
            e.setWindowLit(msg.data.windowLit ?? false);
            arriveIn(next);
            e.enterScene(
              next.kind,
              msg.data.self,
              layoutFor(next.kind, msg.data.layout),
              msg.data.style,
            );
            dressRef.current(next, layoutFor(next.kind, msg.data.layout));
            endTransition();
            pendingSceneRef.current = null;
          } else if (!cur || msg.data.scene !== townSceneId(cur)) {
            // A late answer for a door we already gave up on — snap the
            // server back to where we really are.
            const p = e.getPosition();
            if (cur) send({ type: 'town_join', scene: townSceneId(cur), ...p });
            break;
          }
          // Otherwise a (re)join confirming the scene we're in: refresh peers,
          // leave any doorway hand-off in flight alone.
          e.setWindowLit(msg.data.windowLit ?? false);
          if (next && !('owner' in next && next.owner === did && saverRef.current.busy())) {
            e.setLayout(layoutFor(next.kind, msg.data.layout), msg.data.style);
            dressRef.current(next, layoutFor(next.kind, msg.data.layout));
          }
          e.setPeers(msg.data.peers);
          setVoiceSupported(msg.data.voice);
          // Warm up DNS/TLS to LiveKit before anyone walks up to you.
          if (msg.data.voiceUrl) voiceRef.current?.prepare(msg.data.voiceUrl);
          break;
        }
        case 'town_denied':
          endTransition('closed');
          break;
        case 'town_gates':
          applyGates(msg.data.gates, msg.data.moreGates);
          break;
        case 'pool_state':
          setPoolTable(msg.data);
          break;
        case 'darts_state':
          setDartsBoard(msg.data);
          break;
        case 'arcade_cabinet_state':
          // The cabinet's wall screen replays the run (the town's engine draws it).
          {
            // Only what's new comes each time: missed one, so ask for the whole run.
            const station = msg.data.station;
            const view = mergeCabinetView(cabinetViewsRef.current.get(station), msg.data);
            if (!view) {
              sendRef.current({ type: 'arcade_cabinet', action: 'look', station });
              break;
            }
            cabinetViewsRef.current.set(station, view);
            for (const fn of cabinetSubsRef.current) fn(view);
            // Someone else playing: walking up offers to watch (nobody, or you: to play).
            const player = view.playing && view.player !== did ? view.player : undefined;
            if (cabinetPlayersRef.current[station] !== player) {
              setCabinetPlayers((p) => ({ ...p, [station]: player }));
            }
          }
          break;
        case 'theater_screen':
          // Only for the room you're in (a late one from the last room is dropped).
          if (sceneRef.current?.kind === msg.data.screen) {
            setFreeScreen({ view: msg.data, receivedAt: performance.now() });
          }
          break;
        case 'town_knock_request': {
          playImNotify();
          const atDoor = tRef.current(
            msg.data.again ? 'town.knock.atDoorAgain' : 'town.knock.atDoor',
            { name: nameOfRef.current(msg.data.from) },
          );
          announce(atDoor);
          setKnocks((ks) =>
            ks.some((k) => k.id === msg.data.knockId)
              ? ks
              : [
                  ...ks,
                  {
                    id: msg.data.knockId,
                    from: msg.data.from,
                    again: msg.data.again,
                    until: Date.now() + TOWN_KNOCK_MS,
                  },
                ],
          );
          // Last: the card is up even if the notification can't be shown.
          notifyKnock(tRef.current('town.knock.tabTitle'), atDoor);
          break;
        }
        case 'town_knock_access':
          canKnockRef.current = msg.data.canKnock;
          if (!msg.data.canKnock) setKnockPrompt((k) => (k?.knocking ? k : null));
          break;
        case 'town_door':
          adoptKnocking(msg.data.open);
          break;
        case 'town_window':
          e.setWindowLit(msg.data.lit);
          break;
        case 'town_layout': {
          const here = sceneRef.current;
          if (!here || sceneSpace(here.kind) !== msg.data.space) break;
          // Your own space with a save still to land: this echo is older
          // than what you see. The last save's echo brings it in line.
          if ('owner' in here && here.owner === did && saverRef.current.busy()) break;
          e.setLayout(msg.data.placements, msg.data.style);
          dressRef.current(here, msg.data.placements);
          break;
        }
        case 'town_join_available':
          setJoinAvailable(msg.data.available);
          if (!msg.data.available) setJoinAnswered(false);
          break;
        case 'town_join_request':
          playImNotify();
          // It's from someone you can't see, so their profile is rarely
          // loaded yet: don't announce a truncated id.
          announce(
            getProfileRef.current(msg.data.from)
              ? tRef.current('town.join.request', { name: nameOfRef.current(msg.data.from) })
              : tRef.current('town.join.requestSomeone'),
          );
          setJoinRequests((rs) =>
            rs.some((r) => r.id === msg.data.requestId)
              ? rs
              : [
                  ...rs,
                  {
                    id: msg.data.requestId,
                    from: msg.data.from,
                    until: Date.now() + TOWN_JOIN_ASK_MS,
                  },
                ],
          );
          break;
        case 'town_join_request_end':
          setJoinRequests((rs) => rs.filter((r) => r.id !== msg.data.requestId));
          break;
        case 'town_join_result':
          setAsking(false);
          setJoinAnswered(true);
          if (msg.data.outcome === 'accepted') {
            announce(tRef.current('town.join.accepted'));
          } else setSceneError('noAnswer');
          break;
        case 'town_knock_end':
          closeKnockNotification();
          setKnocks((ks) => ks.filter((k) => k.id !== msg.data.knockId));
          break;
        case 'town_knock_result':
          setKnockPrompt(null);
          setSceneError('noAnswer');
          break;
        case 'town_guests':
          setGuests(msg.data.guests);
          break;
        case 'town_here':
          setHere(msg.data);
          break;
        case 'town_view':
          // Batched: who appeared/moved in your view, and who left it.
          for (const p of msg.data.upsert) e.peerMove(p);
          for (const peerDid of msg.data.remove) e.peerLeave(peerDid);
          break;
        case 'town_proximity':
          // `?? null`: an older server's assignment has no conversation.
          void voiceRef.current?.setConversation(msg.data.conversation ?? null);
          break;
        case 'town_voice_room':
          void voiceRef.current?.setVoiceRoom(msg.data.voice);
          break;
        case 'town_peer_join':
          e.peerJoin(msg.data);
          break;
        case 'town_peer_move':
          e.peerMove(msg.data);
          break;
        case 'town_peer_leave':
          e.peerLeave(msg.data.did);
          break;
        case 'town_chat':
          e.showChat(msg.data.did, msg.data.text);
          break;
        default:
          break;
      }
    });
    return () => {
      unsub();
      // Socket gone mid-doorway: stay put; the rejoin uses the scene we're in.
      endTransition('timeout');
      // Socket gone: our conversation is over (the server re-forms it after
      // the rejoin), but the voice connection stays up — the rejoin resumes
      // the same identity, so nothing rebuilds.
      void voiceRef.current?.setConversation(null);
    };
  }, [
    connected,
    engineEpoch,
    subscribe,
    send,
    arriveIn,
    endTransition,
    applyGates,
    adoptKnocking,
    did,
  ]);

  useEffect(() => {
    const prev = prevNearbyRef.current;
    prevNearbyRef.current = nearbyCount;
    if (prev === 0 && nearbyCount > 0) announce(t('town.voice.announceJoined'));
    else if (prev > 0 && nearbyCount === 0) {
      announce(t('town.voice.announceEnded'));
      // New conversation, fresh consent: hide everyone's video again.
      setRevealed(new Set());
    }
  }, [nearbyCount, t]);

  // Someone in your conversation can't hear you: say so once each, by name —
  // so wait for their profile rather than reading out a DID.
  const announcedBlockedRef = useRef(new Set<string>());
  useEffect(() => {
    const done = announcedBlockedRef.current;
    for (const d of done) if (!blockedPeers.includes(d)) done.delete(d);
    if (!audioJoined) return;
    const ready = blockedPeers.filter((d) => !done.has(d) && getProfile(d));
    if (ready.length === 0) return;
    for (const d of ready) done.add(d);
    announce(
      blockedPeers.length === 1
        ? t('town.voice.peerBlocked', { name: nameOf(ready[0] ?? '') })
        : t('town.voice.peersBlocked'),
    );
  }, [blockedPeers, audioJoined, namesVersion, getProfile, announce, nameOf, t]);

  useEffect(() => {
    if (!cameraEvent) return;
    const key =
      cameraEvent === 'on'
        ? 'town.voice.camOnAnnounce'
        : cameraEvent === 'joined'
          ? 'town.voice.camAutoOff'
          : 'town.voice.camOffAnnounce';
    announce(t(key));
    if (cameraEvent !== 'joined') return;
    // Keep the visible "someone joined" notice up briefly.
    const timer = setTimeout(() => {
      setCameraEvent(null);
    }, 5000);
    return () => {
      clearTimeout(timer);
    };
  }, [cameraEvent, t]);

  const toggleCamera = useCallback(() => {
    setCameraError(false);
    setCameraEvent(null);
    void voiceRef.current?.toggleCamera();
  }, []);

  // With your own camera on you've opted into a video conversation, so others'
  // feeds show automatically. Otherwise they start hidden until you reveal
  // them — and a newcomer turns your camera off, so they always start hidden.
  const isRevealed = useCallback(
    (v: ProximityVideo) => v.local || cameraOn || revealed.has(v.key),
    [cameraOn, revealed],
  );

  const toggleReveal = useCallback((key: string) => {
    setRevealed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const toggleMic = useCallback(() => {
    const next = !micOn;
    setMicOn(next);
    setMicError(false);
    writeMicPref(next);
    void voiceRef.current?.startAudio();
    void voiceRef.current?.setMicEnabled(next);
  }, [micOn]);

  const enableAudio = useCallback(() => {
    void voiceRef.current?.startAudio();
  }, []);

  /**
   * "Join audio": one click unlocks playback for the whole visit, asks for
   * the mic, and puts you in the scene's voice room — later conversations
   * connect without another click.
   */
  const joinAudio = useCallback(() => {
    unlockTownAudio();
    setAudioJoined(true);
    audioJoinedRef.current = true;
    writeAudioPref(true);
    setMicOn(true);
    setMicError(false);
    writeMicPref(true);
    const voice = voiceRef.current;
    voice?.setJoined(true);
    void voice?.setMicEnabled(true);
    send({ type: 'town_voice_join', on: true });
  }, [send]);

  const leaveAudio = useCallback(() => {
    setAudioJoined(false);
    audioJoinedRef.current = false;
    writeAudioPref(false);
    voiceRef.current?.setJoined(false);
    send({ type: 'town_voice_join', on: false });
  }, [send]);

  const reconnectVoice = useCallback(() => {
    voiceRef.current?.reconnect();
  }, []);

  const dismissSpriteTip = useCallback(() => {
    setSpriteTipDismissed(true);
    try {
      localStorage.setItem(SPRITE_TIP_KEY, '1');
    } catch {
      // localStorage unavailable
    }
  }, []);

  const toggleStay = useCallback(() => {
    send({ type: 'town_stay', on: !stayOn });
  }, [send, stayOn]);

  // Relabel signs when the language, the scene or a resolved name changes.
  useEffect(() => {
    if (engineEpoch === 0) return;
    engineRef.current?.refreshSigns();
  }, [t, engineEpoch, scene, namesVersion]);

  // In your own yard (and not sent to the square), the guide is there too.
  const inOwnYard = scene?.kind === 'neighborhood' && scene.owner === did;
  useEffect(() => {
    if (engineEpoch === 0) return;
    engineRef.current?.setGuideInYard(inOwnYard && guideInYard);
  }, [inOwnYard, guideInYard, engineEpoch, scene]);

  const moveGuide = useCallback(
    (toYard: boolean) => {
      try {
        localStorage.setItem(GUIDE_YARD_KEY, toYard ? 'on' : 'off');
      } catch {
        // localStorage unavailable: it lasts this visit, which is fine
      }
      const line = t(toYard ? 'town.guide.comingHome' : 'town.guide.bye');
      engineRef.current?.guideSay(line);
      announce(line);
      // Leaving your yard ends the chat; in the square you keep talking.
      if (!toYard) setGuideOpen(false);
      setGuideInYard(toYard);
    },
    [t, announce],
  );

  // The guide's name and greeting follow the language too.
  useEffect(() => {
    if (engineEpoch === 0) return;
    engineRef.current?.setGuide(t('town.guide.name'), t('town.guide.greeting'));
  }, [t, engineEpoch]);

  const toggleFof = useCallback(() => {
    const next = !fof;
    setFof(next);
    writeFofPref(next);
    fofRef.current = next;
    send({ type: 'town_fof', on: next });
    if (sceneRef.current) {
      send({
        type: 'status_change',
        ...getCurrentStatus(),
        visibleTo: sceneVisibility(sceneRef.current.kind, next),
      });
    }
    announce(t(next ? 'town.fof.announceOn' : 'town.fof.announceOff'));
  }, [fof, send, t]);

  const dismissPublicNotice = useCallback(() => {
    setPublicNoticeSeen(true);
    try {
      localStorage.setItem(PUBLIC_NOTICE_KEY, '1');
    } catch {
      // localStorage unavailable — it shows again next time, which is fine
    }
  }, []);

  const turnOnFofFromNotice = useCallback(() => {
    // The ref, not state: a double tap must never toggle it back off.
    if (!fofRef.current) toggleFof();
    dismissPublicNotice();
  }, [toggleFof, dismissPublicNotice]);

  // Out of the arcade: the pool table and dartboard are no longer yours to see (or play at).
  useEffect(() => {
    if (scene?.kind === 'arcade') return;
    setPoolTable(null);
    setDartsBoard(null);
    setPlaying(null);
    setWatching(null);
  }, [scene]);

  // Out of a shop: its window closes with it.
  useEffect(() => {
    if (!townShopIn(scene?.kind ?? 'square')) setShopOpen(null);
  }, [scene]);

  // Out of a screening room: its remote's no longer yours to see.
  const sceneKind = scene?.kind;
  useEffect(() => {
    setFreeScreen((f) => (f && f.view.screen === sceneKind ? f : null));
  }, [sceneKind]);

  // The chalkboard by the pool table: the waitlist, or who's playing, or "open".
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (!poolTable) {
      engine.setPoolBoard([]);
      return;
    }
    const lines = [t('town.pool.live.board')];
    if (poolTable.queue.length > 0) {
      poolTable.queue.slice(0, 3).forEach((d, i) => {
        lines.push(`${String(i + 1)}. ${poolNameOf(d)}`);
      });
    } else if (poolTable.seats.length > 0) {
      lines.push(...poolTable.seats.slice(0, 3).map(poolNameOf));
    } else {
      lines.push(t('town.pool.live.boardOpen'));
    }
    engine.setPoolBoard(lines);
  }, [poolTable, poolNameOf, t, engineEpoch]);

  // At a game, the town sits still: its keys (arrows, E) belong to the game.
  const atGame = playing !== null || watching !== null || shopOpen !== null;
  useEffect(() => {
    if (!atGame) return;
    const engine = engineRef.current;
    engine?.setGamePaused(true);
    return () => {
      engine?.setGamePaused(false);
    };
  }, [atGame, engineEpoch]);

  const showPublicNotice =
    !!scene && townScenePublic(scene.kind) && !publicNoticeSeen && !signpostOpen && !guideOpen;
  // Safety copy: make sure screen readers hear it appear, not just sighted users.
  useEffect(() => {
    if (showPublicNotice) announce(tRef.current('town.publicNotice.title'));
  }, [showPublicNotice, announce]);

  const knock = useCallback(() => {
    send({ type: 'town_knock' });
    setKnockPrompt((k) => k && { ...k, knocking: true });
    announce(t('town.knock.knocking'));
  }, [send, t]);

  // Safety net: if the answer never arrives (it's sent after TOWN_KNOCK_MS),
  // don't leave "Knocking…" up forever.
  const knocking = knockPrompt?.knocking ?? false;
  useEffect(() => {
    if (!knocking) return;
    const timer = setTimeout(() => {
      setKnockPrompt(null);
      setSceneError('noAnswer');
    }, TOWN_KNOCK_MS + 5000);
    return () => {
      clearTimeout(timer);
    };
  }, [knocking]);

  // Request cards expire with the request on the server.
  useEffect(() => {
    const all = [...knocks, ...joinRequests];
    if (all.length === 0) return;
    const next = Math.min(...all.map((r) => r.until));
    const timer = setTimeout(
      () => {
        const now = Date.now();
        // Same array when nothing expired, so the other list doesn't re-render.
        const live = (rs: PendingRequest[]) =>
          rs.some((r) => r.until <= now) ? rs.filter((r) => r.until > now) : rs;
        setKnocks(live);
        setJoinRequests(live);
      },
      Math.max(0, next - Date.now()),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [knocks, joinRequests]);

  const inNeighborhood = scene?.kind === 'neighborhood';
  const canAskToJoin = inNeighborhood && joinAvailable && !joinAnswered;

  const askToJoin = useCallback(() => {
    if (asking) return; // aria-disabled, not disabled: focus stays put
    send({ type: 'town_join_ask' });
    setAsking(true);
    announce(t('town.join.asking'));
  }, [asking, send, t]);

  // Safety net: the answer comes within TOWN_JOIN_ASK_MS; don't spin forever.
  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(() => {
      setAsking(false);
      setJoinAnswered(true);
      setSceneError('noAnswer');
    }, TOWN_JOIN_ASK_MS + 5000);
    return () => {
      clearTimeout(timer);
    };
  }, [asking]);

  const answerJoin = useCallback(
    (requestId: string, accept: boolean) => {
      send({ type: 'town_join_answer', requestId, accept });
      setJoinRequests((rs) => rs.filter((r) => r.id !== requestId));
    },
    [send],
  );

  const answerKnock = useCallback(
    (knockId: string, letIn: boolean) => {
      send({ type: 'town_knock_answer', knockId, letIn });
      setKnocks((ks) => ks.filter((k) => k.id !== knockId));
    },
    [send],
  );

  const askToLeave = useCallback(
    (guest: string) => {
      send({ type: 'town_kick', did: guest });
    },
    [send],
  );

  const askNotify = useCallback(() => {
    // Older Safari takes a callback and returns nothing; newer browsers
    // return a promise. Either way, re-read the permission afterwards.
    const done = (): void => {
      setCanAskNotify(Notification.permission === 'default');
    };
    try {
      const pending = Notification.requestPermission(done) as Promise<unknown> | undefined;
      void pending?.then(done, done);
    } catch {
      done();
    }
  }, []);

  const toggleKnocking = useCallback(() => {
    const next = !knockingOpen;
    adoptKnocking(next);
    send({ type: 'town_knocking', open: next });
  }, [knockingOpen, send, adoptKnocking]);

  // Another tab changed the door (same browser): follow it.
  useEffect(() => {
    const onStorage = (e: StorageEvent): void => {
      if (e.key === KNOCKING_STORAGE_KEY) setKnockingOpen(readKnockingOpen());
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Coming back to the tab: the system notification has done its job.
  useEffect(() => {
    const onVisible = (): void => {
      if (!document.hidden) closeKnockNotification();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // A knock while you're in another tab: say so in the tab title until you look.
  useEffect(() => {
    if (knocks.length === 0) return;
    const base = document.title;
    const flag = (): void => {
      document.title = document.hidden ? `${t('town.knock.tabTitle')} · ${base}` : base;
    };
    flag();
    document.addEventListener('visibilitychange', flag);
    return () => {
      document.removeEventListener('visibilitychange', flag);
      document.title = base;
    };
  }, [knocks.length, t]);

  /** Ride the train from Downtown Station to a stop. */
  const rideFromStation = useCallback(
    (stop: TownRouteStop) => {
      if (!did) return;
      const riding = t('town.station.riding', { stop: t(`town.station.${stop}`) });
      const engine = engineRef.current;
      if (!engine) return;
      setRouteOpen(false);
      announce(riding);
      const target: TownScene =
        stop === 'downtown'
          ? { kind: 'station' }
          : stop === 'oldTown'
            ? { kind: 'oldTown' }
            : { kind: 'neighborhood', owner: did };
      // You step aboard and the train pulls out; then the ride itself. At a
      // stop with a platform the train pulls in (home, you walk in at your
      // gate). If the ride can't start after all, you step back off.
      engine.departByTrain(() => {
        if (target.kind !== 'neighborhood') engine.expectTrainArrival();
        if (!startTransition(target, riding)) engine.leaveDoorway();
      });
    },
    [did, t, announce, startTransition],
  );

  const visitFromSignpost = useCallback(
    (owner: string) => {
      engineRef.current?.freeze();
      startTransition({ kind: 'neighborhood', owner });
    },
    [startTransition],
  );

  // Your own home or yard is yours to design; only with a session that can
  // save it (otherwise the button asks for that permission first).
  const ownSpace = scene && 'owner' in scene && scene.owner === did ? sceneSpace(scene.kind) : null;
  useEffect(() => {
    if (engineEpoch === 0) return;
    // B works without the permission too: it opens the prompt for it.
    engineRef.current?.setBuildable(ownSpace);
  }, [ownSpace, canSave, engineEpoch]);
  useEffect(() => {
    setConsentOpen(false);
  }, [ownSpace]);

  /**
   * Begin designing your own space, from your own record read fresh from
   * your repo (or a save of yours that hasn't landed yet) — never from what
   * the server happened to show, which may be the default after a hiccup.
   */
  const startBuilding = useCallback(async () => {
    const space: TownSpace | null = ownSpace;
    const engine = engineRef.current;
    if (!space || !engine || engine.isBuilding() || buildLoadingRef.current) return;
    if (!canSave || !agent || !did) {
      setConsentOpen(true);
      return;
    }
    buildLoadingRef.current = true;
    try {
      let design = saver.pendingFor(space);
      if (!design) {
        try {
          const res = await agent.com.atproto.repo.getRecord({
            repo: did,
            collection: TOWN_LAYOUT_COLLECTION,
            rkey: space,
          });
          // What you've collected, and the packs your design uses, before the
          // rules read it: otherwise your items would look unknown, be left
          // out, and your next save would lose them.
          // Couldn't read it: don't guess (a save would drop what's placed).
          const owned = await collectionRef.current.whenLoaded();
          if (!owned) throw new Error('collection');
          // The engine knows what you own before your first edit is checked.
          engineRef.current?.setCollection(owned);
          const placed = Array.isArray((res.data.value as { placements?: unknown }).placements)
            ? ((res.data.value as { placements: unknown[] }).placements as { builtin?: unknown }[])
            : [];
          const ids = placed.map((p) => (typeof p.builtin === 'string' ? p.builtin : undefined));
          await townCatalog.ensure(ids);
          // A pack that didn't load: its items would be left out, and lost.
          if (ids.some((id) => isTownItemId(id) && !townCatalog.ready(id))) {
            throw new Error('packs');
          }
          const value = res.data.value as {
            space?: unknown;
            placements?: unknown;
            style?: unknown;
            version?: unknown;
            updatedAt?: unknown;
          };
          // A home saved before open plan gets the new rooms' starter
          // furniture (once: your next save is current).
          design =
            value.space === space
              ? {
                  placements: validateTownLayout(
                    space,
                    upgradeTownLayout(
                      space,
                      value.placements,
                      townLayoutVersion(value.version),
                      value.updatedAt,
                    ),
                    did,
                    new Set(owned),
                  ),
                  style: townHouseStyle(value.style),
                }
              : { placements: TOWN_DEFAULT_LAYOUT[space], style: TOWN_DEFAULT_STYLE };
        } catch (err: unknown) {
          // Never designed: start from the default. Anything else: don't guess.
          if ((err as { error?: unknown }).error !== 'RecordNotFound') throw err;
          design = { placements: TOWN_DEFAULT_LAYOUT[space], style: TOWN_DEFAULT_STYLE };
        }
      }
      const { placements } = design;
      // You may have walked out while it loaded.
      if (
        engineRef.current !== engine ||
        sceneSpace(sceneRef.current?.kind ?? 'square') !== space
      ) {
        return;
      }
      engine.beginBuild(placements, design.style);
      const here = sceneRef.current;
      if (here) dressRef.current(here, placements);
    } catch {
      setSceneError('buildLoad');
    } finally {
      buildLoadingRef.current = false;
    }
  }, [ownSpace, canSave, agent, did, saver, announce, t]);
  const startBuildingRef = useRef(startBuilding);
  startBuildingRef.current = startBuilding;

  // Done designing: any wardrobe choice in progress goes with it.
  useEffect(() => {
    if (!buildView) setWardrobeEdit(null);
  }, [buildView]);

  // Choosing wardrobe items: nothing in hand meanwhile (no ghost of a bed).
  const choosingItems = wardrobeEdit !== null;
  useEffect(() => {
    engineRef.current?.setBuildPaused(choosingItems);
  }, [choosingItems]);

  const chooseWardrobeItems = useCallback(() => {
    setWardrobeEdit(engineRef.current?.wardrobe() ?? null);
  }, []);

  const saveWardrobe = useCallback(
    (display: TownDisplayed[]) => {
      const saved = !!wardrobeEdit && !!engineRef.current?.setDisplay(wardrobeEdit, display);
      setWardrobeEdit(null);
      if (saved) announce(t('town.build.wardrobe.saved'));
    },
    [wardrobeEdit, announce, t],
  );

  const toggleBuild = useCallback(() => {
    const engine = engineRef.current;
    if (engine?.isBuilding()) engine.endBuild();
    else if (!canSave) setConsentOpen((open) => !open);
    else void startBuilding();
  }, [canSave, startBuilding]);

  /**
   * Your own design of a space as your repo has it (or a save of yours still
   * on its way), as written: nothing dropped, so writing it back keeps it.
   */
  const ownDesign = useCallback(
    async (
      space: TownSpace,
    ): Promise<{ placements: TownPlacement[]; style: TownHouseStyle } | null> => {
      const pending = saver.pendingFor(space);
      if (pending) return pending;
      if (!agent || !did) return null;
      try {
        const res = await agent.com.atproto.repo.getRecord({
          repo: did,
          collection: TOWN_LAYOUT_COLLECTION,
          rkey: space,
        });
        const value = res.data.value as { space?: unknown; placements?: unknown; style?: unknown };
        if (value.space !== space || !Array.isArray(value.placements)) return null;
        return {
          placements: value.placements as TownPlacement[],
          style: townHouseStyle(value.style),
        };
      } catch (err: unknown) {
        // Never designed: nothing placed. Anything else: the caller can't know.
        if ((err as { error?: unknown }).error === 'RecordNotFound') return null;
        throw err;
      }
    },
    [agent, did, saver],
  );

  /** Whether you've placed an item in your home or yard. */
  const isPlaced = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        for (const space of ['home', 'yard'] as const) {
          if ((await ownDesign(space))?.placements.some((p) => p.builtin === id)) return true;
        }
        return false;
      } catch {
        // Couldn't tell: ask first, as if it were.
        return true;
      }
    },
    [ownDesign],
  );

  /** Take an item out of your collection, and out of your home and yard where it's placed. */
  const removeCollected = useCallback(
    async (id: string): Promise<void> => {
      collectionRef.current.remove(id);
      for (const space of ['home', 'yard'] as const) {
        // Couldn't read it: it stays placed, hidden (not yours any more) until re-collected.
        const design = await ownDesign(space).catch(() => null);
        if (!design?.placements.some((p) => p.builtin === id)) continue;
        saverRef.current.queue(
          space,
          design.placements.filter((p) => p.builtin !== id),
          design.style,
        );
      }
    },
    [ownDesign],
  );

  const allowSaving = useCallback(() => {
    void requestScopes().catch(() => {
      setConsentOpen(false);
    });
  }, [requestScopes]);

  // Where you are, in words: the chip and the arrival note.
  const visitingName =
    scene?.kind === 'neighborhood' && scene.owner !== did ? nameOf(scene.owner) : null;
  const hostName = scene?.kind === 'home' && scene.owner !== did ? nameOf(scene.owner) : null;
  const atOwnHome = scene?.kind === 'home' && scene.owner === did;
  const chipText = !scene
    ? ''
    : hostName
      ? t('town.scenes.guestHome.chip', { name: hostName })
      : visitingName
        ? t('town.scenes.visiting.chip', { name: visitingName })
        : townScenePublic(scene.kind) && fof
          ? t(`town.scenes.${scene.kind}.chipFof`)
          : t(`town.scenes.${scene.kind}.chip`);
  const noteText = sceneError
    ? sceneError === 'buildLoad'
      ? t('town.build.loadFailed')
      : NOTICE_KEYS.has(sceneError)
        ? t(`town.scenes.notice.${sceneError as NoticeKey}`, {
            name: noticeOwner ? nameOf(noticeOwner) : '…',
          })
        : t(`town.scenes.error.${sceneError as 'closed' | 'timeout' | 'outdated'}`)
    : sceneNote
      ? visitingName && sceneNote === 'neighborhood'
        ? t('town.scenes.visiting.enter', { name: visitingName })
        : hostName && sceneNote === 'home'
          ? t('town.scenes.guestHome.enter', { name: hostName })
          : t(`town.scenes.${sceneNote}.enter`)
      : '';
  const tipText = (id: SignId): { label: string; tip: string } => {
    const label = signText(id);
    if (id.startsWith('gate:')) {
      const owner = id.slice('gate:'.length);
      return {
        label,
        tip:
          owner === did
            ? t('town.doors.neighborhood.tooltip')
            : t('town.doors.gateOf.tooltip', { name: nameOf(owner) }),
      };
    }
    if (id === 'door:neighborhood' && hostName) {
      return { label, tip: t('town.doors.neighborhoodOf.tooltip', { name: hostName }) };
    }
    if (id === 'door:home' && visitingName) {
      return { label, tip: t('town.doors.houseOf.tooltip', { name: visitingName }) };
    }
    if (id === 'door:square' && scene && scene.kind !== 'neighborhood') {
      return { label, tip: t('town.doors.leaveArcade.tooltip') };
    }
    if (id === 'door:arcade') return { label, tip: t('town.doors.arcade.tooltip') };
    if (id === 'door:oldTown') return { label, tip: t('town.doors.oldTown.tooltip') };
    if (id === 'door:theater') return { label, tip: t('town.doors.lobby.tooltip') };
    if (id === 'door:theaterHall' && scene?.kind !== 'theater') {
      return { label, tip: t('town.doors.hallway.tooltip') };
    }
    const screen = screenNumber(id);
    if (screen) {
      const show = theaterShows?.find((s) => s.screen === `screen${String(screen)}`);
      return {
        label,
        tip: show
          ? t('town.doors.screenShowing.tooltip', {
              n: screen,
              title: show.title || t('town.screen.untitled'),
              handle: show.handle,
            })
          : t('town.doors.screen.tooltip', { n: screen }),
      };
    }
    if (id.startsWith('door:')) {
      const to = id.slice('door:'.length) as
        | 'home'
        | 'neighborhood'
        | 'square'
        | 'arcade'
        | 'theaterHall';
      return { label, tip: t(`town.doors.${to}.tooltip`) };
    }
    if (id === 'signpost') return { label, tip: t('town.signpost.tooltip') };
    if (id.startsWith('shop:')) {
      return { label, tip: t('town.collect.prompt', { shop: label }) };
    }
    if (id.startsWith('station:')) {
      return {
        label,
        tip: t(id === 'station:restrooms' ? 'town.arcade.restrooms' : 'town.arcade.soon'),
      };
    }
    return { label, tip: t('town.buildings.tooltip') };
  };

  // The "you're in…" note (or why a door didn't open) fades after a few seconds.
  useEffect(() => {
    // "Reload shortly" stays up — there's nothing else to do until you do.
    if ((!sceneNote && !sceneError) || sceneError === 'outdated') return;
    const timer = setTimeout(() => {
      setSceneNote(null);
      setSceneError(null);
    }, 5000);
    return () => {
      clearTimeout(timer);
    };
  }, [sceneNote, sceneError]);

  const sendChat = useCallback(() => {
    const input = inputRef.current;
    if (!input) return;
    const text = input.value.trim();
    if (text) send({ type: 'town_chat', text: text.slice(0, 280) });
    input.value = '';
    input.blur();
  }, [send]);

  return (
    <div className={styles.panel} data-town-root>
      <div className={styles.world} ref={containerRef} />
      <div ref={audioHostRef} hidden />
      <div className={styles.srOnly} aria-live="polite">
        {announcement}
      </div>
      <div
        className={`${styles.fade} ${fade?.to && fade.to !== 'neighborhood' && fade.to !== 'square' ? styles.fadeIndoors : ''} ${fade?.ride ? styles.fadeRide : ''} ${fade?.on ? styles.fadeOn : ''}`}
        aria-hidden="true"
      >
        {fade?.ride && <span className={styles.rideNote}>{fade.ride}</span>}
      </div>
      <TownBetaNotice onBannerChange={setBannerShown} />
      {signTip && (
        <div className={styles.areaTip} role="tooltip" style={{ left: signTip.x, top: signTip.y }}>
          <strong>{tipText(signTip.sign).label}</strong>
          <span>{tipText(signTip.sign).tip}</span>
        </div>
      )}
      {/* Always mounted so screen readers announce changes; hidden visually when empty. */}
      <div className={noteText ? styles.zoneNote : styles.srOnly} role="status">
        {noteText}
      </div>
      <div ref={topBarRef} className={`${styles.topBar} ${bannerShown ? styles.belowBanner : ''}`}>
        <div className={styles.hudGroup}>
          {scene && <div className={styles.sceneChip}>{chipText}</div>}
          {scene && (
            <TownHere
              here={here}
              open={hereOpen}
              onOpenChange={setHereOpen}
              nameOf={nameOf}
              buttonClassName={`${styles.voiceButton} ${styles.fofToggle}`}
            />
          )}
          <div className={styles.hud}>
            {t(touchFirst ? 'town.hud.controlsTouch' : 'town.hud.controls')}
          </div>
          {spriteBorrowed && !spriteTipDismissed && (
            <div className={styles.spriteTip}>
              <span>
                {t('town.sprite.borrowed')}{' '}
                <a href="https://rpg.actor" target="_blank" rel="noopener noreferrer">
                  {t('town.sprite.create')}
                </a>
              </span>
              <button
                type="button"
                className={styles.spriteTipClose}
                aria-label={t('town.sprite.dismiss')}
                title={t('town.sprite.dismiss')}
                onClick={dismissSpriteTip}
              >
                ✕
              </button>
            </div>
          )}
          {scene && townScenePublic(scene.kind) && (
            <button
              type="button"
              className={`${styles.voiceButton} ${styles.fofToggle} ${fof ? styles.micOn : ''}`}
              aria-describedby="town-fof-hint"
              title={t('town.fof.hint')}
              onClick={toggleFof}
            >
              {/* The label carries the state ("…: on"), so no aria-pressed. */}
              {t(fof ? 'town.fof.on' : 'town.fof.off')}
            </button>
          )}
          {scene && townScenePublic(scene.kind) && (
            <span id="town-fof-hint" className={styles.srOnly}>
              {t('town.fof.hint')}
            </span>
          )}
          {atOwnHome && (
            <button
              type="button"
              className={`${styles.voiceButton} ${styles.fofToggle} ${knockingOpen ? '' : styles.micOn}`}
              aria-describedby="town-door-hint"
              title={t('town.door.hint')}
              onClick={toggleKnocking}
            >
              {t(knockingOpen ? 'town.door.open' : 'town.door.closed')}
            </button>
          )}
          {atOwnHome && (
            <span id="town-door-hint" className={styles.srOnly}>
              {t('town.door.hint')}
            </span>
          )}
          {ownSpace && (
            <button
              ref={designButtonRef}
              data-town-build
              type="button"
              className={`${styles.voiceButton} ${styles.fofToggle} ${buildView ? styles.micOn : ''}`}
              aria-keyshortcuts="B"
              aria-expanded={canSave ? undefined : consentOpen}
              title={t('town.build.buttonHint')}
              onClick={toggleBuild}
            >
              {t(buildView ? 'town.build.stop' : 'town.build.start')}
            </button>
          )}
          {/* Out of build mode with a save that failed: still say so. */}
          {!buildView && saver.status === 'error' && (
            <button
              type="button"
              className={`${styles.voiceButton} ${styles.fofToggle}`}
              onClick={saver.flush}
            >
              {`${t('town.build.saveFailed')} · ${t('town.build.retry')}`}
            </button>
          )}
          {atOwnHome && canAskNotify && knockingOpen && (
            <button
              type="button"
              className={`${styles.voiceButton} ${styles.fofToggle}`}
              onClick={askNotify}
            >
              {t('town.knock.notifyMe')}
            </button>
          )}
        </div>
        {voiceSupported && (
          <div className={styles.voiceBar}>
            {!audioJoined ? (
              <button
                type="button"
                className={`${styles.voiceButton} ${styles.joinAudio}`}
                aria-describedby="town-join-audio-hint"
                onClick={joinAudio}
              >
                {t('town.voice.join')}
              </button>
            ) : (
              <span
                className={`${styles.nearby} ${styles.voiceStatus} ${styles[`status-${voiceStatus}`] ?? ''}`}
              >
                {/* Not a live region: trouble is announced separately (onStatusChange). */}
                {t(`town.voice.status.${voiceStatus}`)}
              </span>
            )}
            {!audioJoined && (
              <span id="town-join-audio-hint" className={styles.srOnly}>
                {t('town.voice.joinHint')}
              </span>
            )}
            {audioJoined && voiceStatus === 'failed' && (
              <button type="button" className={styles.voiceButton} onClick={reconnectVoice}>
                {t('town.voice.reconnect')}
              </button>
            )}
            {audioJoined && networkBlocked && (
              <span className={styles.voiceWarning}>{t('town.voice.networkBlocked')}</span>
            )}
            {nearbyCount > 0 && (
              <span className={`${styles.nearby} ${micLive ? styles.live : ''}`}>
                {/* Only people who can actually hear you count as hearing you. */}
                {micLive && nearbyCount > blockedPeers.length
                  ? t('town.voice.live', { count: nearbyCount - blockedPeers.length })
                  : t('town.voice.nearby', { count: nearbyCount })}
              </span>
            )}
            {audioJoined && blockedPeers.length > 0 && (
              <span className={styles.voiceWarning}>
                {blockedPeers.length === 1
                  ? t('town.voice.peerBlocked', { name: nameOf(blockedPeers[0] ?? '') })
                  : t('town.voice.peersBlocked')}
              </span>
            )}
            {audioJoined && audioBlocked && nearbyCount > 0 && (
              <button
                type="button"
                className={`${styles.voiceButton} ${styles.tapToHear}`}
                onClick={enableAudio}
              >
                {t('town.voice.enableAudio')}
              </button>
            )}
            {/* First, so appearing never shifts mic/camera under a finger. */}
            {(canAskToJoin || asking) && (
              <button
                type="button"
                className={styles.voiceButton}
                aria-describedby="town-join-hint"
                title={t('town.join.askHint')}
                aria-disabled={asking}
                onClick={askToJoin}
              >
                {asking ? t('town.join.asking') : t('town.join.ask')}
              </button>
            )}
            {(canAskToJoin || asking) && (
              <span id="town-join-hint" className={styles.srOnly}>
                {t('town.join.askHint')}
              </span>
            )}
            {audioJoined && (
              <button
                type="button"
                className={`${styles.voiceButton} ${micOn ? styles.micOn : ''}`}
                onClick={toggleMic}
              >
                {micOn ? t('town.voice.micOn') : t('town.voice.micOff')}
              </button>
            )}
            {/* Never hide the off switch while the camera is live or starting. */}
            {((audioJoined && nearbyCount > 0) || cameraOn || cameraPending) && (
              <button
                type="button"
                className={`${styles.voiceButton} ${cameraOn ? styles.micOn : ''}`}
                aria-busy={cameraPending}
                onClick={toggleCamera}
              >
                {cameraPending
                  ? t('town.voice.camStarting')
                  : cameraOn
                    ? t('town.voice.camOn')
                    : t('town.voice.camOff')}
              </button>
            )}
            {cameraOn && (
              <span className={`${styles.nearby} ${styles.camLive}`}>
                {t('town.voice.camLive')}
              </span>
            )}
            {cameraEvent === 'joined' && (
              <span className={styles.nearby}>{t('town.voice.camAutoOff')}</span>
            )}
            {/* A house is one conversation already — nothing to hold on to there. */}
            {audioJoined && nearbyCount > 0 && scene?.kind !== 'home' && (
              <button
                type="button"
                className={`${styles.voiceButton} ${stayOn ? styles.micOn : ''}`}
                aria-pressed={stayOn}
                title={t('town.voice.stayHint')}
                onClick={toggleStay}
              >
                {t('town.voice.stay')}
              </button>
            )}
            {audioJoined && (
              <button type="button" className={styles.voiceButton} onClick={leaveAudio}>
                {t('town.voice.leave')}
              </button>
            )}

            {micError && (
              <span className={styles.micError} role="alert">
                {t('town.voice.micDenied')}
              </span>
            )}
            {cameraError && (
              <span className={styles.micError} role="alert">
                {t('town.voice.camDenied')}
              </span>
            )}
          </div>
        )}
      </div>
      {knockPrompt && scene?.kind === 'neighborhood' && (
        <KnockPrompt
          ownerName={nameOf(knockPrompt.owner)}
          knocking={knockPrompt.knocking}
          onKnock={knock}
          onCancel={() => {
            setKnockPrompt(null);
          }}
        />
      )}
      {atOwnHome && knocks.length > 0 && (
        <RequestCards
          requests={knocks}
          textOf={(r) =>
            t(r.again ? 'town.knock.atDoorAgain' : 'town.knock.atDoor', { name: nameOf(r.from) })
          }
          acceptLabel={t('town.knock.letIn')}
          declineLabel={t('town.knock.notNow')}
          onAnswer={answerKnock}
        />
      )}
      {inNeighborhood && joinRequests.length > 0 && (
        <RequestCards
          abovePrompt={knockPrompt !== null}
          requests={joinRequests}
          textOf={(r) => t('town.join.request', { name: nameOf(r.from) })}
          acceptLabel={t('town.join.accept')}
          declineLabel={t('town.join.decline')}
          onAnswer={answerJoin}
        />
      )}
      {atOwnHome && guests.length > 0 && (
        <GuestList guests={guests} nameOf={nameOf} onAskToLeave={askToLeave} />
      )}
      {showPublicNotice && (
        <TownPublicNotice
          fof={fof}
          onTurnOnFof={turnOnFofFromNotice}
          onDismiss={dismissPublicNotice}
        />
      )}
      {routeOpen && (scene?.kind === 'station' || scene?.kind === 'oldTown') && (
        <TownRouteMap
          here={scene.kind === 'station' ? 'downtown' : 'oldTown'}
          onRide={rideFromStation}
          onClose={() => {
            setRouteOpen(false);
          }}
        />
      )}
      {signpostOpen && moreGates.length > 0 && (
        <TownSignpost
          owners={moreGates}
          nameOf={nameOf}
          onVisit={visitFromSignpost}
          onClose={() => {
            setSignpostOpen(false);
          }}
        />
      )}
      {guideOpen ? (
        <TownGuide
          move={inOwnYard ? 'toSquare' : !guideInYard && scene?.kind === 'square' ? 'toYard' : null}
          onMove={() => {
            moveGuide(!inOwnYard);
          }}
          onAsk={(answer) => {
            // He answers in a speech bubble; screen readers hear it too.
            engineRef.current?.guideSay(answer);
            announce(answer);
          }}
          onClose={() => {
            setGuideOpen(false);
          }}
        />
      ) : (
        guideNear &&
        !signpostOpen &&
        !showPublicNotice && (
          <TownGuidePrompt
            onTalk={() => {
              setGuideOpen(true);
            }}
          />
        )
      )}
      {screenPresent && scene?.kind === 'neighborhood' && engineRef.current && (
        <TownScreen
          key={scene.owner}
          engine={engineRef.current}
          owner={scene.owner}
          ownerName={nameOf(scene.owner)}
          mine={scene.owner === did}
          near={screenNear && !buildView && !guideNear}
        />
      )}
      {scene && screenRoom(scene.kind) !== null && engineRef.current && (
        <TownTheater
          engine={engineRef.current}
          room={screenRoom(scene.kind) ?? 1}
          show={
            theater.data
              ? (theater.data.find((s) => s.screen === scene.kind) ?? null)
              : theater.isError
                ? null
                : undefined
          }
          free={freeScreen}
          onRemote={(m) => {
            send(m);
          }}
          others={(here?.dids ?? []).filter((d) => d !== did)}
          nameOf={nameOf}
        />
      )}
      {shopNear && !shopOpen && !guideNear && (
        <TownGuidePrompt
          label={t('town.collect.prompt', { shop: t(`town.collect.shops.${shopNear}`) })}
          hint={t('town.arcade.playHint')}
          onTalk={() => {
            setShopOpen(shopNear);
          }}
        />
      )}
      {shopOpen && (
        <Suspense fallback={null}>
          <TownShop
            shop={shopOpen}
            owned={collection.ids}
            saveFailed={collection.status === 'error'}
            collectionReady={collection.status !== 'loading' && collection.status !== 'unreadable'}
            collectionUnreadable={collection.status === 'unreadable'}
            needsConsent={!canCollect}
            onCollect={(id) => {
              collection.add(id, `oldTown.${shopOpen}`);
            }}
            onRemove={(id) => {
              void removeCollected(id);
            }}
            isPlaced={isPlaced}
            onConsent={allowSaving}
            onClose={() => {
              setShopOpen(null);
            }}
          />
        </Suspense>
      )}
      {stationNear && PLAYABLE.has(stationNear) && !atGame && !guideNear && (
        <TownGuidePrompt
          label={
            cabinetPlayerIn(cabinetPlayers, stationNear) === undefined
              ? t('town.arcade.play', { name: t(`town.arcade.stations.${stationNear}`) })
              : t('town.arcade.watch.prompt', {
                  name: poolNameOf(cabinetPlayerIn(cabinetPlayers, stationNear) ?? null),
                  game: t(`town.arcade.stations.${stationNear}`),
                })
          }
          hint={t('town.arcade.playHint')}
          onTalk={() => {
            if (
              cabinetPlayerIn(cabinetPlayers, stationNear) !== undefined &&
              (stationNear === 'hopper' || stationNear === 'hurdles')
            ) {
              setWatching(stationNear);
            } else setPlaying(stationNear);
          }}
        />
      )}
      {watching && (
        <Suspense fallback={null}>
          <TownCabinetWatch
            key={watching}
            game={watching}
            current={() => cabinetViewsRef.current.get(watching) ?? null}
            subscribe={(fn) => {
              const subs = cabinetSubsRef.current;
              const only = (view: ArcadeCabinetView) => {
                if (view.station === watching) fn(view);
              };
              subs.add(only);
              return () => {
                subs.delete(only);
              };
            }}
            nameOf={poolNameOf}
            onClose={() => {
              setWatching(null);
            }}
          />
        </Suspense>
      )}
      {(playing === 'hopper' || playing === 'hurdles') && did && (
        <Suspense fallback={null}>
          <TownCabinet
            key={playing}
            game={playing}
            send={send}
            onClose={() => {
              setPlaying(null);
            }}
          />
        </Suspense>
      )}
      {playing === 'pool' && did && (
        <PoolGame
          table={poolTable}
          did={did}
          nameOf={poolNameOf}
          send={send}
          onClose={() => {
            setPlaying(null);
          }}
        />
      )}
      {playing === 'darts' && did && (
        <DartsGame
          board={dartsBoard}
          did={did}
          nameOf={poolNameOf}
          send={send}
          onClose={() => {
            setPlaying(null);
          }}
        />
      )}
      {playing === 'skeeBall' && did && (
        <SkeeBallGame
          did={did}
          onClose={() => {
            setPlaying(null);
          }}
        />
      )}
      {playing === 'basketball' && did && (
        <BasketballGame
          did={did}
          onClose={() => {
            setPlaying(null);
          }}
        />
      )}
      {/* A knock outranks the tray (they share a spot): answer, then carry on. */}
      {buildView && wardrobeEdit && agent && did && !(atOwnHome && knocks.length > 0) && (
        <WardrobePicker
          agent={agent}
          did={did}
          slots={townDisplaySlots(wardrobeEdit.builtin)}
          chosen={wardrobeEdit.display ?? []}
          onSave={saveWardrobe}
          onCancel={() => {
            setWardrobeEdit(null);
          }}
        />
      )}
      {buildView && !(atOwnHome && knocks.length > 0) && (
        <BuildTray
          view={buildView}
          status={saver.status}
          thumbnail={thumbnail}
          onInset={setViewInset}
          onSelect={(id) => engineRef.current?.selectBuildItem(id)}
          onPlace={() => engineRef.current?.placeAtCursor()}
          onRotate={() => engineRef.current?.rotateBuildItem()}
          onPickUp={() => engineRef.current?.pickUpAtCursor()}
          onRemove={() => engineRef.current?.removeAtCursor()}
          onRetry={saver.flush}
          onDone={() => engineRef.current?.endBuild()}
          onChooseItems={chooseWardrobeItems}
          onStyle={(style) => engineRef.current?.chooseHouseStyle(style)}
        />
      )}
      {buildView && buildSelection && !buildView.carrying && (
        <SelectionToolbar
          selection={buildSelection}
          thumbnail={thumbnail(buildSelection.builtin)}
          toolbarRef={toolbarRef}
          onMove={() => engineRef.current?.moveSelected()}
          onRotate={() => engineRef.current?.rotateSelected()}
          onRemove={() => engineRef.current?.removeSelected()}
        />
      )}
      {consentOpen && ownSpace && !canSave && (
        <BuildConsent
          onAllow={allowSaving}
          onCancel={() => {
            setConsentOpen(false);
          }}
        />
      )}
      {/* Walking on a touch screen; out of the way while the build tray is up. */}
      {/* Off while the public notice is up: it sits where the stick does on phones. */}
      {/* The guide's card covers the stick's spot on phones, like the notice. */}
      {/* And at a game, the game has the controls. */}
      {touchFirst && !buildView && !showPublicNotice && !guideOpen && !playing && (
        <TownJoystick onMove={(x, y) => engineRef.current?.setStick(x, y)} />
      )}
      {videos.length > 0 && (
        <TownVideoWindow videos={videos} isRevealed={isRevealed} onToggleReveal={toggleReveal} />
      )}
      <form
        className={styles.chatBar}
        onSubmit={(e) => {
          e.preventDefault();
          sendChat();
        }}
      >
        <input
          ref={inputRef}
          className={styles.chatInput}
          aria-label={t('town.chat.placeholder')}
          placeholder={t('town.chat.placeholder')}
          maxLength={280}
          onFocus={() => engineRef.current?.setInputEnabled(false)}
          onBlur={() => engineRef.current?.setInputEnabled(true)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') e.currentTarget.blur();
          }}
        />
        <button type="submit" className={styles.chatSend}>
          {t('town.chat.send')}
        </button>
      </form>
    </div>
  );
}
