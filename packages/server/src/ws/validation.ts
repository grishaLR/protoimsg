import { z } from 'zod';
import { LIMITS, BOT, ARCADE_CABINET_MAX_BATCH } from '@protoimsg/shared';
import { CABINET_MAX_INPUTS } from './arcade-cabinet.js';
import type {
  ArcadeCabinetMessage,
  BasketballMessage,
  DartsMessage,
  IceCandidateInit,
  PoolMessage,
  SkeeBallMessage,
  TheaterMessage,
} from '@protoimsg/shared';
import {
  MAX_TICKS,
  BB_ANGLE_MAX,
  BB_ANGLE_MIN,
  BB_MAX_POWER,
  DARTS_AIM_MAX,
  DARTS_MAX_POWER,
  SKEE_AIM_MAX,
  SKEE_MAX_POWER,
} from '@protoimsg/game-sim';

const MAX_BLOCK_LIST_SIZE = 10_000;

const did = z.string().startsWith('did:');

const statusChange = z.object({
  type: z.literal('status_change'),
  status: z.enum(['online', 'away', 'idle']),
  awayMessage: z.string().max(LIMITS.maxAwayMessageLength).optional(),
  visibleTo: z.enum(['everyone', 'community', 'inner-circle', 'no-one']).optional(),
});

const ping = z.object({ type: z.literal('ping') });

const requestCommunityPresence = z.object({
  type: z.literal('request_community_presence'),
  dids: z.array(did).max(100),
});

const syncBlocks = z.object({
  type: z.literal('sync_blocks'),
  blockedDids: z.array(did).max(MAX_BLOCK_LIST_SIZE),
});

const syncCommunity = z.object({
  type: z.literal('sync_community'),
  groups: z
    .array(
      z.object({
        name: z.string().min(1),
        isInnerCircle: z.boolean().optional(),
        members: z
          .array(
            z.object({
              did,
              addedAt: z.string(),
            }),
          )
          .max(LIMITS.maxGroupMembers),
      }),
    )
    .max(LIMITS.maxBuddyGroups),
});

const dmOpen = z.object({
  type: z.literal('dm_open'),
  recipientDid: did,
});

const dmClose = z.object({
  type: z.literal('dm_close'),
  conversationId: z.string().min(1),
});

const dmReject = z.object({
  type: z.literal('dm_reject'),
  conversationId: z.string().min(1),
});

const callInit = z.object({
  type: z.literal('call_init'),
  recipientDid: did,
});

const makeCall = z.object({
  type: z.literal('make_call'),
  conversationId: z.string().min(1),
  offer: z.string().min(1).max(65_536),
});

const rejectCall = z.object({
  type: z.literal('reject_call'),
  conversationId: z.string().min(1),
});

const acceptCall = z.object({
  type: z.literal('accept_call'),
  conversationId: z.string().min(1),
  answer: z.string().min(1).max(65_536),
});

const candidateSchema: z.ZodType<IceCandidateInit> = z.object({
  candidate: z.string().max(2048),
  sdpMid: z.string().nullable().optional(),
  sdpMLineIndex: z.number().nullable().optional(),
  usernameFragment: z.string().nullable().optional(),
});

const newIceCandidate = z.object({
  type: z.literal('new_ice_candidate'),
  conversationId: z.string().min(1),
  candidate: candidateSchema,
});

const imOffer = z.object({
  type: z.literal('im_offer'),
  conversationId: z.string().min(1),
  offer: z.string().min(1).max(65_536),
});

const imAnswer = z.object({
  type: z.literal('im_answer'),
  conversationId: z.string().min(1),
  answer: z.string().min(1).max(65_536),
});

const imIceCandidate = z.object({
  type: z.literal('im_ice_candidate'),
  conversationId: z.string().min(1),
  candidate: candidateSchema,
});

const botDmOpen = z.object({ type: z.literal('bot_dm_open') });

const botDmSend = z.object({
  type: z.literal('bot_dm_send'),
  text: z.string().min(1).max(BOT.maxCommandLength),
});

const botDmClose = z.object({ type: z.literal('bot_dm_close') });

const groupCallCreateStandalone = z.object({
  type: z.literal('group_call_create_standalone'),
  access: z.enum(['anyone', 'community', 'inner-circle', 'allowlist']).optional(),
  allowedDids: z.array(did).max(150).optional(),
});

const groupCallJoin = z.object({
  type: z.literal('group_call_join'),
  callId: z.string().min(1),
});

const groupCallJoinByCode = z.object({
  type: z.literal('group_call_join_by_code'),
  meetCode: z.string().min(1).max(20),
});

const groupCallLeave = z.object({
  type: z.literal('group_call_leave'),
  callId: z.string().min(1),
});

const coord = z.number().finite().min(-1000).max(10_000);
const facing = z.number().int().min(0).max(3);

const townJoin = z.object({
  type: z.literal('town_join'),
  // Parsed and admission-checked by TownRoom; here only bounded.
  scene: z.string().min(1).max(2100).optional(),
  fof: z.boolean().optional(),
  voice: z.boolean().optional(),
  voicePid: z.string().min(1).max(64).optional(),
  x: coord,
  y: coord,
  dir: facing,
});

const townMove = z.object({
  type: z.literal('town_move'),
  x: coord,
  y: coord,
  dir: facing,
  sprint: z.boolean().optional(),
});

const townChat = z.object({
  type: z.literal('town_chat'),
  text: z.string().trim().min(1).max(280),
});

const townLeave = z.object({ type: z.literal('town_leave') });

const townVoiceRefresh = z.object({ type: z.literal('town_voice_refresh') });

const townVoiceJoin = z.object({ type: z.literal('town_voice_join'), on: z.boolean() });

const townStay = z.object({ type: z.literal('town_stay'), on: z.boolean() });

const townVoiceStatus = z.object({ type: z.literal('town_voice_status'), netBlocked: z.boolean() });

const townFof = z.object({ type: z.literal('town_fof'), on: z.boolean() });

const townKnock = z.object({ type: z.literal('town_knock') });

const townKnockAnswer = z.object({
  type: z.literal('town_knock_answer'),
  knockId: z.string().min(1).max(64),
  letIn: z.boolean(),
});

const townKick = z.object({ type: z.literal('town_kick'), did: z.string().min(1).max(2048) });

const townKnocking = z.object({ type: z.literal('town_knocking'), open: z.boolean() });

const townJoinAsk = z.object({ type: z.literal('town_join_ask') });

const townLayoutSaved = z.object({
  type: z.literal('town_layout_saved'),
  space: z.enum(['home', 'yard']),
});

const townCollectionSaved = z.object({ type: z.literal('town_collection_saved') });

const townJoinAnswer = z.object({
  type: z.literal('town_join_answer'),
  requestId: z.string().min(1).max(64),
  accept: z.boolean(),
});

/**
 * The arcade's pool table. Bounded here; `toPoolMessage` checks that each
 * action carries what it needs, and the table checks it's yours to do.
 */
const pool = z.object({
  type: z.literal('pool'),
  action: z.enum(['join', 'leave', 'start', 'cloth', 'team', 'shot']),
  // A team name: tidied, capped and screened by the table; here only bounded.
  name: z.string().max(80).optional(),
  cloth: z.enum(['green', 'blue', 'red']).optional(),
  seq: z.number().int().min(0).max(1_000_000_000).optional(),
  shot: z
    .object({
      aimX: z.number().int().min(-100_000).max(100_000),
      aimY: z.number().int().min(-100_000).max(100_000),
      power: z.number().int().min(1).max(100),
      tipX: z.number().int().min(-4).max(4),
      tipY: z.number().int().min(-4).max(4),
    })
    .optional(),
});

/**
 * The arcade's dartboard. Bounded here; `toDartsMessage` checks that each
 * action carries what it needs, and the board checks it's yours to do.
 */
const darts = z.object({
  type: z.literal('darts'),
  action: z.enum(['join', 'leave', 'start', 'startScore', 'throw']),
  startScore: z.union([z.literal(301), z.literal(501)]).optional(),
  seq: z.number().int().min(0).max(1_000_000_000).optional(),
  throw: z
    .object({
      aimX: z.number().int().min(-DARTS_AIM_MAX).max(DARTS_AIM_MAX),
      aimY: z.number().int().min(-DARTS_AIM_MAX).max(DARTS_AIM_MAX),
      power: z.number().int().min(1).max(DARTS_MAX_POWER),
    })
    .optional(),
});

/**
 * The arcade's race machines (skee-ball lanes, basketball hoops). Bounded
 * here; `toSkeeBallMessage` / `toBasketballMessage` check each action carries
 * what it needs, and the machine checks it's yours to do.
 */
const raceRound = z.number().int().min(0).max(1_000_000_000).optional();

const skeeBall = z.object({
  type: z.literal('skee_ball'),
  action: z.enum(['look', 'join', 'leave', 'start', 'roll']),
  round: raceRound,
  roll: z
    .object({
      aim: z.number().int().min(-SKEE_AIM_MAX).max(SKEE_AIM_MAX),
      power: z.number().int().min(1).max(SKEE_MAX_POWER),
    })
    .optional(),
});

const basketball = z.object({
  type: z.literal('basketball'),
  action: z.enum(['look', 'join', 'leave', 'start', 'shot']),
  round: raceRound,
  shot: z
    .object({
      angle: z.number().int().min(BB_ANGLE_MIN).max(BB_ANGLE_MAX),
      power: z.number().int().min(1).max(BB_MAX_POWER),
    })
    .optional(),
});

/** A validated skee-ball message as its typed action, or null if it's missing a part. */
export function toSkeeBallMessage(m: z.infer<typeof skeeBall>): SkeeBallMessage | null {
  if (m.action !== 'roll') return { type: 'skee_ball', action: m.action };
  return m.roll && m.round !== undefined
    ? { type: 'skee_ball', action: 'roll', round: m.round, roll: m.roll }
    : null;
}

/** A validated basketball message as its typed action, or null if it's missing a part. */
export function toBasketballMessage(m: z.infer<typeof basketball>): BasketballMessage | null {
  if (m.action !== 'shot') return { type: 'basketball', action: m.action };
  return m.shot && m.round !== undefined
    ? { type: 'basketball', action: 'shot', round: m.round, shot: m.shot }
    : null;
}

/**
 * The arcade's Hopper and Hurdles cabinets, from their player. Bounded here;
 * `toArcadeCabinetMessage` checks each action carries what it needs (inputs
 * in its game's format), and the cabinet checks it's yours and in order.
 */
const cabinetTick = z.number().int().min(0).max(MAX_TICKS);

const arcadeCabinet = z.object({
  type: z.literal('arcade_cabinet'),
  action: z.enum(['look', 'start', 'input', 'end']),
  station: z.enum(['hopper', 'hurdles']),
  runId: z.string().min(1).max(64).optional(),
  ticks: cabinetTick.optional(),
  from: z.number().int().min(0).max(CABINET_MAX_INPUTS).optional(),
  inputs: z
    .array(z.union([cabinetTick, z.object({ t: cabinetTick, l: z.boolean(), r: z.boolean() })]))
    .max(ARCADE_CABINET_MAX_BATCH)
    .optional(),
  score: z.number().int().min(0).max(100_000_000).optional(),
});

/** A validated cabinet message as its typed action, or null if it's missing a part. */
export function toArcadeCabinetMessage(
  m: z.infer<typeof arcadeCabinet>,
): ArcadeCabinetMessage | null {
  const type = 'arcade_cabinet';
  const { station } = m;
  switch (m.action) {
    case 'look':
      return { type, action: 'look', station };
    case 'start':
      return m.runId ? { type, action: 'start', station, runId: m.runId } : null;
    case 'end':
      return m.score !== undefined ? { type, action: 'end', station, score: m.score } : null;
    case 'input': {
      if (m.ticks === undefined || m.from === undefined || !m.inputs) return null;
      const { ticks, from } = m;
      if (station === 'hurdles') {
        const jumps: number[] = [];
        for (const e of m.inputs) {
          if (typeof e !== 'number') return null;
          jumps.push(e);
        }
        return { type, action: 'input', ticks, from, station, inputs: jumps };
      }
      const changes: { t: number; l: boolean; r: boolean }[] = [];
      for (const e of m.inputs) {
        if (typeof e === 'number') return null;
        changes.push({ t: e.t, l: e.l, r: e.r });
      }
      return { type, action: 'input', ticks, from, station, inputs: changes };
    }
  }
}

/**
 * A free screen's remote (the theater). Bounded here; `toTheaterMessage`
 * checks each action carries what it needs, and the screens check it's yours.
 */
const theater = z.object({
  type: z.literal('theater'),
  action: z.enum(['pick', 'play', 'pause', 'seek', 'offer', 'answer', 'take']),
  uri: z.string().min(1).max(300).optional(),
  position: z.number().finite().min(0).max(172_800).optional(),
  to: z.string().min(1).max(2048).optional(),
  accept: z.boolean().optional(),
});

/** A validated theater message as its typed action, or null if it's missing a part. */
export function toTheaterMessage(m: z.infer<typeof theater>): TheaterMessage | null {
  switch (m.action) {
    case 'pick':
      return m.uri ? { type: 'theater', action: 'pick', uri: m.uri } : null;
    case 'seek':
      return m.position !== undefined
        ? { type: 'theater', action: 'seek', position: m.position }
        : null;
    case 'offer':
      return m.to ? { type: 'theater', action: 'offer', to: m.to } : null;
    case 'answer':
      return m.accept !== undefined
        ? { type: 'theater', action: 'answer', accept: m.accept }
        : null;
    default:
      return { type: 'theater', action: m.action };
  }
}

/** A validated pool message as its typed action, or null if it's missing a part. */
export function toPoolMessage(m: z.infer<typeof pool>): PoolMessage | null {
  switch (m.action) {
    case 'cloth':
      return m.cloth ? { type: 'pool', action: 'cloth', cloth: m.cloth } : null;
    case 'team':
      return m.name !== undefined ? { type: 'pool', action: 'team', name: m.name } : null;
    case 'shot':
      return m.shot && m.seq !== undefined
        ? { type: 'pool', action: 'shot', seq: m.seq, shot: m.shot }
        : null;
    default:
      return { type: 'pool', action: m.action };
  }
}

/** A validated darts message as its typed action, or null if it's missing a part. */
export function toDartsMessage(m: z.infer<typeof darts>): DartsMessage | null {
  switch (m.action) {
    case 'startScore':
      return m.startScore
        ? { type: 'darts', action: 'startScore', startScore: m.startScore }
        : null;
    case 'throw':
      return m.throw && m.seq !== undefined
        ? { type: 'darts', action: 'throw', seq: m.seq, throw: m.throw }
        : null;
    default:
      return { type: 'darts', action: m.action };
  }
}

const clientMessage = z.discriminatedUnion('type', [
  pool,
  darts,
  skeeBall,
  basketball,
  arcadeCabinet,
  theater,
  statusChange,
  ping,
  requestCommunityPresence,
  syncBlocks,
  syncCommunity,
  dmOpen,
  dmClose,
  dmReject,
  imOffer,
  imAnswer,
  imIceCandidate,
  callInit,
  makeCall,
  rejectCall,
  acceptCall,
  newIceCandidate,
  botDmOpen,
  botDmSend,
  botDmClose,
  groupCallCreateStandalone,
  groupCallJoin,
  groupCallJoinByCode,
  groupCallLeave,
  townJoin,
  townMove,
  townFof,
  townKnock,
  townKnockAnswer,
  townKick,
  townKnocking,
  townJoinAsk,
  townLayoutSaved,
  townCollectionSaved,
  townJoinAnswer,
  townChat,
  townLeave,
  townVoiceRefresh,
  townVoiceJoin,
  townStay,
  townVoiceStatus,
]);

export type ValidatedClientMessage = z.infer<typeof clientMessage>;

/** Parse and validate a raw WS message. Returns null if invalid. */
export function parseClientMessage(raw: unknown): ValidatedClientMessage | null {
  const result = clientMessage.safeParse(raw);
  return result.success ? result.data : null;
}
