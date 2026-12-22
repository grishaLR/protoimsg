/** WebSocket message types — shared contract between server and client */
import type { PoolCloth, PoolShotWire, PoolTableView } from './pool.js';
import type { DartsBoardView, DartsStartScore, DartThrowWire } from './darts.js';
import type {
  BasketballShotWire,
  BasketballView,
  SkeeBallRollWire,
  SkeeBallView,
} from './arcadeRace.js';
import type { ArcadeCabinetMessage, ArcadeCabinetView } from './arcadeCabinet.js';
import type { TownGate, TownTheaterScreenView } from './town.js';
import type { TownHouseStyle, TownPlacement, TownSpace } from './town-build.js';

/** Portable ICE candidate — mirrors browser RTCIceCandidateInit without DOM dep */
export interface IceCandidateInit {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

/** ICE server config returned by /api/ice-servers (subset of RTCIceServer) */
export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface WsMessageBase {
  type: string;
}

// Client → Server messages

export interface StatusChangeMessage extends WsMessageBase {
  type: 'status_change';
  status: 'online' | 'away' | 'idle';
  awayMessage?: string;
  visibleTo?: string;
}

export interface PingMessage extends WsMessageBase {
  type: 'ping';
}

export interface RequestCommunityPresenceMessage extends WsMessageBase {
  type: 'request_community_presence';
  dids: string[];
}

export interface AuthMessage extends WsMessageBase {
  type: 'auth';
  token: string;
}

// DM Client → Server messages

export interface DmOpenMessage extends WsMessageBase {
  type: 'dm_open';
  recipientDid: string;
}

export interface DmCloseMessage extends WsMessageBase {
  type: 'dm_close';
  conversationId: string;
}

export interface DmRejectMessage extends WsMessageBase {
  type: 'dm_reject';
  conversationId: string;
}

// IM signaling (P2P data channels — separate from video call signaling)

export interface ImOfferMessage extends WsMessageBase {
  type: 'im_offer';
  conversationId: string;
  offer: string;
}

export interface ImAnswerMessage extends WsMessageBase {
  type: 'im_answer';
  conversationId: string;
  answer: string;
}

export interface ImIceCandidateMessage extends WsMessageBase {
  type: 'im_ice_candidate';
  conversationId: string;
  candidate: IceCandidateInit;
}

export interface SyncBlocksMessage extends WsMessageBase {
  type: 'sync_blocks';
  blockedDids: string[];
}

export interface SyncCommunityMessage extends WsMessageBase {
  type: 'sync_community';
  groups: Array<{
    name: string;
    isInnerCircle?: boolean;
    members: Array<{ did: string; addedAt: string }>;
  }>;
}

export interface CallInitMessage extends WsMessageBase {
  type: 'call_init';
  recipientDid: string;
}

export interface MakeCallMessage extends WsMessageBase {
  type: 'make_call';
  conversationId: string;
  offer: string;
}

export interface AcceptCallMessage extends WsMessageBase {
  type: 'accept_call';
  conversationId: string;
  answer: string;
}

export interface RejectCallMessage extends WsMessageBase {
  type: 'reject_call';
  conversationId: string;
}

export interface NewIceCandidateMessage extends WsMessageBase {
  type: 'new_ice_candidate';
  conversationId: string;
  candidate: IceCandidateInit;
}

// Bot Client → Server messages

export interface BotDmOpenMessage extends WsMessageBase {
  type: 'bot_dm_open';
}

export interface BotDmSendMessage extends WsMessageBase {
  type: 'bot_dm_send';
  text: string;
}

export interface BotDmCloseMessage extends WsMessageBase {
  type: 'bot_dm_close';
}

// Group call Client → Server messages

export interface GroupCallCreateStandaloneMessage extends WsMessageBase {
  type: 'group_call_create_standalone';
  access?: 'anyone' | 'community' | 'inner-circle' | 'allowlist';
  allowedDids?: string[];
}

export interface GroupCallJoinByCodeMessage extends WsMessageBase {
  type: 'group_call_join_by_code';
  meetCode: string;
}

export interface GroupCallJoinMessage extends WsMessageBase {
  type: 'group_call_join';
  callId: string;
}

export interface GroupCallLeaveMessage extends WsMessageBase {
  type: 'group_call_leave';
  callId: string;
}

// Pool (the arcade's table) Client → Server messages

/**
 * Ask something of the arcade's pool table. Only from inside the arcade.
 * `join` sits you down (or puts you on the waitlist), `leave` gets up (or
 * off the list), `start` racks with whoever's seated (seat 0 only), `cloth`
 * changes the table's colour (seat 0, between games), `team` names your
 * side (teams of two against one or two; checked for slurs), `shot` takes your
 * shot (your turn; `seq` is the shot number it follows).
 */
export type PoolMessage = WsMessageBase & { type: 'pool' } & (
    | { action: 'join' }
    | { action: 'leave' }
    | { action: 'start' }
    | { action: 'cloth'; cloth: PoolCloth }
    | { action: 'team'; name: string }
    | { action: 'shot'; seq: number; shot: PoolShotWire }
  );

// Darts (the arcade's board) Client → Server messages

/**
 * Ask something of the arcade's dartboard. Only from inside the arcade.
 * `join` takes a seat (or puts you on the waitlist), `leave` gives it up (or
 * takes you off the list), `start` starts a leg with whoever's seated (seat
 * 0, or anyone once they've waited too long), `startScore` picks 301 or 501
 * (seat 0, between games), `throw` throws a dart (your turn; `seq` is the
 * dart number it follows).
 */
export type DartsMessage = WsMessageBase & { type: 'darts' } & (
    | { action: 'join' }
    | { action: 'leave' }
    | { action: 'start' }
    | { action: 'startScore'; startScore: DartsStartScore }
    | { action: 'throw'; seq: number; throw: DartThrowWire }
  );

// Race machines (the arcade's skee-ball lanes and basketball hoops) Client → Server messages

/**
 * Ask something of the arcade's skee-ball lanes. Only from inside the arcade.
 * `look` asks how they stand (opening the game), `join` steps up to a free
 * lane (or onto the waitlist), `leave` steps away (or off the list), `start`
 * counts down to a round (anyone at a lane, between rounds), `roll` rolls
 * your next ball (in the round you're playing; `round` is its number).
 */
export type SkeeBallMessage = WsMessageBase & { type: 'skee_ball' } & (
    | { action: 'look' }
    | { action: 'join' }
    | { action: 'leave' }
    | { action: 'start' }
    | { action: 'roll'; round: number; roll: SkeeBallRollWire }
  );

/** The arcade's basketball hoops, as SkeeBallMessage; `shot` takes a shot. */
export type BasketballMessage = WsMessageBase & { type: 'basketball' } & (
    | { action: 'look' }
    | { action: 'join' }
    | { action: 'leave' }
    | { action: 'start' }
    | { action: 'shot'; round: number; shot: BasketballShotWire }
  );

/**
 * A free screen's remote, from someone in that screening room. `pick` plays a
 * past stream (its at-uri; the server checks it's one the picker offers),
 * `play` / `pause` / `seek` (to `position` seconds) drive it, `offer` hands
 * the remote to someone in the room (`to`, a DID), `answer` takes or turns
 * down what you were offered, and `take` grabs a remote nobody has. All but
 * `answer` and `take` are the holder's alone.
 */
export type TheaterMessage = WsMessageBase & { type: 'theater' } & (
    | { action: 'pick'; uri: string }
    | { action: 'play' }
    | { action: 'pause' }
    | { action: 'seek'; position: number }
    | { action: 'offer'; to: string }
    | { action: 'answer'; accept: boolean }
    | { action: 'take' }
  );

// Town (spatial world) Client → Server messages

/**
 * Enter a scene (also re-sent on reconnect). `scene` is a `townSceneId`; the
 * server checks admission and answers `town_state` or `town_denied`. Missing
 * `scene` means your own home — fail closed, never somewhere public.
 */
export interface TownJoinMessage extends WsMessageBase {
  type: 'town_join';
  scene?: string;
  /** Friends-of-friends mode, applied before your first view is built. */
  fof?: boolean;
  /** You've joined audio: put this socket in the scene's voice room. */
  voice?: boolean;
  /**
   * Reconnecting: the voice identity you still hold (`town_voice_room`
   * selfPid). Resumed if it's yours and still parked, so the voice
   * connection carries on instead of rebuilding.
   */
  voicePid?: string;
  x: number;
  y: number;
  dir: number;
}

export interface TownMoveMessage extends WsMessageBase {
  type: 'town_move';
  x: number;
  y: number;
  dir: number;
  /** Running (Space held) — others draw faster legs. */
  sprint?: boolean;
}

export interface TownChatMessage extends WsMessageBase {
  type: 'town_chat';
  text: string;
}

export interface TownLeaveMessage extends WsMessageBase {
  type: 'town_leave';
}

/**
 * Friends-of-friends mode (square only): while on, you see and are seen only
 * by people within two steps of you on the mutual graph.
 */
export interface TownFofMessage extends WsMessageBase {
  type: 'town_fof';
  on: boolean;
}

/**
 * Knock on the door of the neighborhood you're visiting. Only the owner's
 * inner circle can; the answer is `town_state` (let in) or
 * `town_knock_result` (no answer — the same for declined, away or anything
 * else, after the same wait).
 */
export interface TownKnockMessage extends WsMessageBase {
  type: 'town_knock';
}

/** The owner answers a knock (`town_knock_request`). */
export interface TownKnockAnswerMessage extends WsMessageBase {
  type: 'town_knock_answer';
  knockId: string;
  letIn: boolean;
}

/** The owner asks a guest to leave their home (they stay in the inner circle). */
export interface TownKickMessage extends WsMessageBase {
  type: 'town_kick';
  did: string;
}

/** The owner opens or closes their door to knocks. */
export interface TownKnockingMessage extends WsMessageBase {
  type: 'town_knocking';
  open: boolean;
}

/**
 * Ask to join the conversation you're standing next to (in a neighborhood),
 * when some of its people aren't your mutuals. They're asked; if all of them
 * agree you get temporary passes for as long as you stay in it.
 */
export interface TownJoinAskMessage extends WsMessageBase {
  type: 'town_join_ask';
}

/** Answer someone's request to join your conversation (`town_join_request`). */
export interface TownJoinAnswerMessage extends WsMessageBase {
  type: 'town_join_answer';
  requestId: string;
  accept: boolean;
}

/** You just saved one of your designed spaces to your repo: show it to everyone there. */
export interface TownLayoutSavedMessage extends WsMessageBase {
  type: 'town_layout_saved';
  space: TownSpace;
}

/** You just saved your collection to your repo: your home and yard show it. */
export interface TownCollectionSavedMessage extends WsMessageBase {
  type: 'town_collection_saved';
}

/** Client lost (or never made) its voice connection — ask for a fresh token. */
export interface TownVoiceRefreshMessage extends WsMessageBase {
  type: 'town_voice_refresh';
}

/** Join or leave audio (the scene's voice room) for this socket. */
export interface TownVoiceJoinMessage extends WsMessageBase {
  type: 'town_voice_join';
  on: boolean;
}

/**
 * Your voice reaches the server but media can't get through — the network
 * blocks it (campus, work, guest Wi-Fi). Shown to your conversation so
 * people know you can't hear them. Re-sent with each new voice assignment.
 * (A network problem — unrelated to user blocks.)
 */
export interface TownVoiceStatusMessage extends WsMessageBase {
  type: 'town_voice_status';
  netBlocked: boolean;
}

/**
 * "Stay together": while on, your links to the people in your current
 * conversation who also chose to stay hold at any distance in the scene.
 * Resets when the conversation ends.
 */
export interface TownStayMessage extends WsMessageBase {
  type: 'town_stay';
  on: boolean;
}

export type ClientMessage =
  | AuthMessage
  | StatusChangeMessage
  | PingMessage
  | RequestCommunityPresenceMessage
  | SyncBlocksMessage
  | SyncCommunityMessage
  | DmOpenMessage
  | DmCloseMessage
  | DmRejectMessage
  | ImOfferMessage
  | ImAnswerMessage
  | ImIceCandidateMessage
  | CallInitMessage
  | MakeCallMessage
  | AcceptCallMessage
  | RejectCallMessage
  | NewIceCandidateMessage
  | BotDmOpenMessage
  | BotDmSendMessage
  | BotDmCloseMessage
  | GroupCallCreateStandaloneMessage
  | GroupCallJoinMessage
  | GroupCallJoinByCodeMessage
  | GroupCallLeaveMessage
  | TownJoinMessage
  | TownMoveMessage
  | TownChatMessage
  | TownLeaveMessage
  | TownVoiceRefreshMessage
  | TownVoiceJoinMessage
  | TownStayMessage
  | TownVoiceStatusMessage
  | TownFofMessage
  | TownKnockMessage
  | TownKnockAnswerMessage
  | TownKickMessage
  | TownKnockingMessage
  | TownJoinAskMessage
  | TownJoinAnswerMessage
  | TownLayoutSavedMessage
  | TownCollectionSavedMessage
  | PoolMessage
  | DartsMessage
  | SkeeBallMessage
  | BasketballMessage
  | ArcadeCabinetMessage
  | TheaterMessage;

// Server → Client messages

export interface PresenceUpdateEvent extends WsMessageBase {
  type: 'presence';
  data: {
    did: string;
    status: string;
    awayMessage?: string;
  };
}

export interface CommunityPresenceEvent extends WsMessageBase {
  type: 'community_presence';
  data: Array<{
    did: string;
    status: string;
    awayMessage?: string;
  }>;
}

export interface PongEvent extends WsMessageBase {
  type: 'pong';
}

export interface ErrorEvent extends WsMessageBase {
  type: 'error';
  message: string;
  errorCode?: string;
}

// DM Server → Client events

export interface DmOpenedEvent extends WsMessageBase {
  type: 'dm_opened';
  data: {
    conversationId: string;
    recipientDid: string;
  };
}

export interface DmPartnerLeftEvent extends WsMessageBase {
  type: 'dm_partner_left';
  data: {
    conversationId: string;
  };
}

export interface DmRejectedEvent extends WsMessageBase {
  type: 'dm_rejected';
  data: {
    conversationId: string;
  };
}

// IM signaling Server → Client events

export interface ImOfferEvent extends WsMessageBase {
  type: 'im_offer';
  data: {
    conversationId: string;
    senderDid: string;
    offer: string;
  };
}

export interface ImAnswerEvent extends WsMessageBase {
  type: 'im_answer';
  data: {
    conversationId: string;
    answer: string;
  };
}

export interface ImIceCandidateEvent extends WsMessageBase {
  type: 'im_ice_candidate';
  data: {
    conversationId: string;
    candidate: IceCandidateInit;
  };
}

export interface CallReadyEvent extends WsMessageBase {
  type: 'call_ready';
  data: {
    conversationId: string;
    recipientDid: string;
  };
}

export interface AcceptCallEvent extends WsMessageBase {
  type: 'accept_call';
  data: {
    conversationId: string;
    answer: string;
  };
}

export interface RejectCallEvent extends WsMessageBase {
  type: 'reject_call';
  data: {
    conversationId: string;
  };
}

export interface IncomingCallEvent extends WsMessageBase {
  type: 'incoming_call';
  data: {
    conversationId: string;
    senderDid: string;
    offer: string;
  };
}

export interface NewIceCandidateEvent extends WsMessageBase {
  type: 'new_ice_candidate';
  data: {
    conversationId: string;
    candidate: IceCandidateInit;
  };
}

export interface AuthSuccessEvent extends WsMessageBase {
  type: 'auth_success';
}

// Bot Server → Client events

export interface BotDmResponseEvent extends WsMessageBase {
  type: 'bot_dm_response';
  data: {
    text: string;
    i18nKey?: string;
    createdAt: string;
  };
}

// Group call Server → Client events

export interface GroupCallTokenEvent extends WsMessageBase {
  type: 'group_call_token';
  data: {
    callId: string;
    token: string;
    url: string;
    meetCode: string | null;
  };
}

export interface GroupCallErrorEvent extends WsMessageBase {
  type: 'group_call_error';
  data: {
    message: string;
    errorCode?: string;
  };
}

// Town (spatial world) Server → Client events

export interface TownPeer {
  did: string;
  x: number;
  y: number;
  dir: number;
  sprint?: boolean;
  /**
   * When the server received this position (ms since epoch). Moves reach
   * viewers in batches, so arrival times are uneven; clients replay peers by
   * this instead to keep their motion steady. Absent from older servers.
   */
  t?: number;
}

export interface TownStateEvent extends WsMessageBase {
  type: 'town_state';
  /**
   * `voice` is false when the server has no LiveKit — no proximity audio.
   * `voiceUrl` lets the client warm up its LiveKit connection early.
   */
  data: {
    /** The scene you're now in (`townSceneId`). */
    scene: string;
    /** Your position, as the server placed it (clamped to the scene). */
    self: { x: number; y: number; dir: number };
    peers: TownPeer[];
    voice: boolean;
    voiceUrl?: string;
    /** Square only: the gate row, and owners beyond it (listed on the signpost). */
    gates?: TownGate[];
    moreGates?: string[];
    /**
     * Visiting someone's neighborhood: whether you may knock on their door
     * (you're in their inner circle).
     */
    canKnock?: boolean;
    /** A home or neighborhood: its owner's design (validated), or the default. */
    layout?: TownPlacement[];
    /** A home or neighborhood: how it looks (its owner's chosen style, or the default). */
    style?: TownHouseStyle;
    /** Your own home: whether your door takes knocks (shared by all your tabs). */
    knockingOpen?: boolean;
    /**
     * Someone's neighborhood: whether their window glows — they're home, and
     * their own visibility setting already shows them online to you.
     */
    windowLit?: boolean;
    /**
     * Set when the server moved you without being asked: `removed` (the owner
     * took you off their list, or a block), `letIn` (your knock was answered),
     * `visitOver` (the owner asked you to leave, or left home themselves).
     */
    reason?: 'removed' | 'letIn' | 'visitOver';
  };
}

/** Someone is knocking on your door (you're home). */
export interface TownKnockRequestEvent extends WsMessageBase {
  type: 'town_knock_request';
  /** `again`: you said "not now" to them recently — they're back. */
  data: { knockId: string; from: string; again?: boolean };
}

/** A knock card can go: answered (maybe in another tab), withdrawn or expired. */
export interface TownKnockEndEvent extends WsMessageBase {
  type: 'town_knock_end';
  data: { knockId: string };
}

/** Your knock went unanswered (declined, away, or closed — indistinguishable). */
export interface TownKnockResultEvent extends WsMessageBase {
  type: 'town_knock_result';
  data: { outcome: 'noAnswer' };
}

/**
 * Whether "ask to join" applies right now: a conversation next to you has
 * people you can't see, and there's room for you. Server-computed — only it
 * knows who's in which conversation.
 */
export interface TownJoinAvailableEvent extends WsMessageBase {
  type: 'town_join_available';
  data: { available: boolean };
}

/** Someone you can't see would like to join your conversation. */
export interface TownJoinRequestEvent extends WsMessageBase {
  type: 'town_join_request';
  data: { requestId: string; from: string };
}

/** A join request card can go (answered elsewhere, withdrawn or expired). */
export interface TownJoinRequestEndEvent extends WsMessageBase {
  type: 'town_join_request_end';
  data: { requestId: string };
}

/**
 * How your request to join went: `accepted` (you'll be connected), or
 * `noAnswer` — declined, timed out or not possible look the same.
 */
export interface TownJoinResultEvent extends WsMessageBase {
  type: 'town_join_result';
  data: { outcome: 'accepted' | 'noAnswer' };
}

/** The space you're in was redesigned by its owner. */
export interface TownLayoutEvent extends WsMessageBase {
  type: 'town_layout';
  data: { space: TownSpace; placements: TownPlacement[]; style: TownHouseStyle };
}

/** Whether you may knock here changed (the owner edited their inner circle). */
export interface TownKnockAccessEvent extends WsMessageBase {
  type: 'town_knock_access';
  data: { canKnock: boolean };
}

/** The window of the house you're outside started or stopped glowing. */
export interface TownWindowEvent extends WsMessageBase {
  type: 'town_window';
  data: { lit: boolean };
}

/** Your door was opened or closed to knocks (maybe from another tab). */
export interface TownDoorEvent extends WsMessageBase {
  type: 'town_door';
  data: { open: boolean };
}

/** Who's visiting your home right now (sent to you while you're home). */
export interface TownGuestsEvent extends WsMessageBase {
  type: 'town_guests';
  data: { guests: string[] };
}

/** The arcade's pool table as you see it — sent to everyone in the arcade when it changes. */
export interface PoolStateEvent extends WsMessageBase {
  type: 'pool_state';
  data: PoolTableView;
}

/** The arcade's dartboard as you see it — sent to everyone in the arcade when it changes. */
export interface DartsStateEvent extends WsMessageBase {
  type: 'darts_state';
  data: DartsBoardView;
}

/** The arcade's skee-ball lanes as you see them — sent to everyone in the arcade when they change. */
export interface SkeeBallStateEvent extends WsMessageBase {
  type: 'skee_ball_state';
  data: SkeeBallView;
}

/** The arcade's basketball hoops as you see them — sent to everyone in the arcade when they change. */
export interface BasketballStateEvent extends WsMessageBase {
  type: 'basketball_state';
  data: BasketballView;
}

/** A Hopper or Hurdles cabinet as you see it — sent to everyone in the arcade when it changes. */
export interface ArcadeCabinetStateEvent extends WsMessageBase {
  type: 'arcade_cabinet_state';
  data: ArcadeCabinetView;
}

/** A free screen's state — sent to everyone in that screening room when it changes. */
export interface TheaterScreenEvent extends WsMessageBase {
  type: 'theater_screen';
  data: TownTheaterScreenView;
}

/** Your gate row changed (someone added or removed you from their community). */
export interface TownGatesEvent extends WsMessageBase {
  type: 'town_gates';
  data: { gates: TownGate[]; moreGates: string[] };
}

/** You weren't let into `scene` — you stay where you were. */
export interface TownDeniedEvent extends WsMessageBase {
  type: 'town_denied';
  data: { scene: string };
}

/**
 * Batched changes to what you can see (sent at most every ~100ms): avatars
 * that appeared or moved within your view, and DIDs that left it (walked
 * out of view, went home, or left town). Replaces per-move broadcasts.
 */
export interface TownViewEvent extends WsMessageBase {
  type: 'town_view';
  data: { upsert: TownPeer[]; remove: string[] };
}

export interface TownPeerJoinEvent extends WsMessageBase {
  type: 'town_peer_join';
  data: TownPeer;
}

export interface TownPeerMoveEvent extends WsMessageBase {
  type: 'town_peer_move';
  data: TownPeer;
}

export interface TownPeerLeaveEvent extends WsMessageBase {
  type: 'town_peer_leave';
  data: { did: string };
}

export interface TownChatEvent extends WsMessageBase {
  type: 'town_chat';
  data: { did: string; text: string };
}

/** One avatar in your conversation, with its anonymous LiveKit identity. */
export interface TownVoiceMember {
  did: string;
  /**
   * LiveKit participant identity in the scene's voice room (random, carries
   * no DID) — empty when they haven't joined audio.
   */
  pid: string;
  /** They chose "stay together". */
  stay?: boolean;
  /**
   * Their network blocks voice media: they can't hear you, nor you them.
   * A network problem — unrelated to user blocks.
   */
  netBlocked?: boolean;
}

/**
 * Your scene voice connection: one LiveKit room per scene, joined once when
 * you join audio or walk in, left when you walk out. A same `room` +
 * `selfPid` while connected needs nothing; anything else means (re)connect
 * with `token`. Null: leave the voice room.
 */
export interface TownVoiceRoomEvent extends WsMessageBase {
  type: 'town_voice_room';
  data: {
    voice: {
      room: string;
      url: string;
      token: string;
      /** Your own LiveKit identity in this room. */
      selfPid: string;
    } | null;
  };
}

/**
 * Your conversation — who you may hear and be heard by right now. Null when
 * nobody is near you. Clients must grant (and request) track subscriptions to
 * `members` only; the voice room itself is shared by the whole scene.
 */
export interface TownProximityEvent extends WsMessageBase {
  type: 'town_proximity';
  data: {
    conversation: {
      id: string;
      members: TownVoiceMember[];
    } | null;
  };
}

/**
 * Who else is in your scene right now, wherever they stand — your view only
 * carries nearby avatars. Same rule as seeing them: blocks, neighborhood
 * mutuals and friends-of-friends mode all apply. Sent when it changes, never
 * for movement. `dids` is capped; `total` is the full count.
 */
export interface TownHereEvent extends WsMessageBase {
  type: 'town_here';
  data: { dids: string[]; total: number };
}

export type ServerMessage =
  | AuthSuccessEvent
  | PresenceUpdateEvent
  | CommunityPresenceEvent
  | PongEvent
  | ErrorEvent
  | DmOpenedEvent
  | DmPartnerLeftEvent
  | DmRejectedEvent
  | ImOfferEvent
  | ImAnswerEvent
  | ImIceCandidateEvent
  | CallReadyEvent
  | IncomingCallEvent
  | RejectCallEvent
  | AcceptCallEvent
  | NewIceCandidateEvent
  | BotDmResponseEvent
  | GroupCallTokenEvent
  | GroupCallErrorEvent
  | TownStateEvent
  | TownPeerJoinEvent
  | TownPeerMoveEvent
  | TownPeerLeaveEvent
  | TownChatEvent
  | TownProximityEvent
  | TownHereEvent
  | TownVoiceRoomEvent
  | TownDeniedEvent
  | TownGatesEvent
  | PoolStateEvent
  | DartsStateEvent
  | SkeeBallStateEvent
  | BasketballStateEvent
  | ArcadeCabinetStateEvent
  | TheaterScreenEvent
  | TownKnockRequestEvent
  | TownKnockEndEvent
  | TownKnockResultEvent
  | TownGuestsEvent
  | TownKnockAccessEvent
  | TownLayoutEvent
  | TownJoinAvailableEvent
  | TownJoinRequestEvent
  | TownJoinRequestEndEvent
  | TownJoinResultEvent
  | TownDoorEvent
  | TownWindowEvent
  | TownViewEvent;
