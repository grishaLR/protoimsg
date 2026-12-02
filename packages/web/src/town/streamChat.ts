// A live stream's chat on stream.place, for the theater's screening rooms.
//
// Reading: stream.place's public websocket for a streamer
// (wss://stream.place/api/websocket/<did>) opens with the latest messages
// (up to 100, the last day's) and then sends each new one. It has already
// left out what the streamer's moderation hides: authors they block,
// messages they've hidden, deleted or labelled ones. Later hides arrive as
// updates (a gate naming the message, a block naming the author, a message
// re-sent as deleted) and are applied here.
//
// Writing: a chat message is a `place.stream.chat.message` record in the
// chatter's own repo; stream.place picks it up from the network. Posting
// needs the `repo:place.stream.chat.message` OAuth scope.

import type { Agent } from '@atproto/api';

const SOCKET = 'wss://stream.place/api/websocket/';
export const STREAM_CHAT_COLLECTION = 'place.stream.chat.message';
/** The OAuth scope that lets protoimsg post chat for you. */
export const STREAM_CHAT_SCOPE = `repo:${STREAM_CHAT_COLLECTION}`;
/** The lexicon's limit (graphemes; characters are a safe stand-in). */
export const STREAM_CHAT_MAX = 300;
/** Messages kept on hand (stream.place's own burst is 100). */
const KEEP = 150;
/** Reconnect after a drop: 2s, then doubling, to at most 30s. */
const RETRY_MIN_MS = 2000;
const RETRY_MAX_MS = 30_000;

const DID_RE = /^did:[a-z]+:[a-zA-Z0-9._:%-]{1,2000}$/;
/** Characters that override text direction (U+202A–202E, U+2066–2069). */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;

export interface StreamChatMessage {
  uri: string;
  did: string;
  handle: string;
  displayName: string;
  text: string;
  /** ms since epoch, for ordering. */
  at: number;
}

function obj(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

/** Whether a session's granted scopes let it post stream.place chat. */
export function canPostStreamChat(grantedScopes: readonly string[]): boolean {
  return grantedScopes.some(
    (s) => s === STREAM_CHAT_SCOPE || s.startsWith(`${STREAM_CHAT_SCOPE}?`),
  );
}

/** A chat message from the socket, if it's one we can show. */
function parseMessage(
  m: Record<string, unknown>,
): (StreamChatMessage & { deleted: boolean }) | null {
  const uri = str(m.uri, 300);
  const author = obj(m.author);
  const record = obj(m.record);
  const did = str(author?.did, 2048);
  if (!uri.startsWith('at://') || !DID_RE.test(did) || !record) return null;
  const at = Date.parse(str(record.createdAt, 40));
  return {
    uri,
    did,
    handle: str(author?.handle, 253) || did,
    displayName: str(author?.displayName, 64).replace(BIDI_CONTROLS, ''),
    // Control characters out, and the ones that turn text around (they could
    // make a message read as something else); the lexicon caps it at 3000 bytes.
    text: str(record.text, 3000)
      .replace(/\p{Cc}+/gu, ' ')
      .replace(BIDI_CONTROLS, ''),
    at: Number.isFinite(at) ? at : Date.now(),
    deleted: m.deleted === true,
  };
}

/**
 * One streamer's chat, live, while it's open: calls `onChange` with the
 * messages (oldest first) whenever they change. Reconnects after a drop.
 */
export class StreamChat {
  private socket: WebSocket | null = null;
  private messages: StreamChatMessage[] = [];
  private retryMs = RETRY_MIN_MS;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(
    private readonly streamer: string,
    private readonly onChange: (messages: readonly StreamChatMessage[]) => void,
  ) {
    this.connect();
  }

  private connect(): void {
    if (this.closed) return;
    const ws = new WebSocket(`${SOCKET}${encodeURIComponent(this.streamer)}`);
    this.socket = ws;
    ws.onopen = () => {
      this.retryMs = RETRY_MIN_MS;
    };
    ws.onmessage = (e: MessageEvent) => {
      if (typeof e.data !== 'string' || e.data.length > 200_000) return;
      let data: unknown;
      try {
        data = JSON.parse(e.data);
      } catch {
        return;
      }
      this.receive(obj(data));
    };
    ws.onclose = () => {
      if (this.socket !== ws || this.closed) return;
      this.socket = null;
      this.retryTimer = setTimeout(() => {
        this.connect();
      }, this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, RETRY_MAX_MS);
    };
  }

  private receive(m: Record<string, unknown> | null): void {
    if (!m) return;
    const type = str(m.$type, 100);
    if (type === 'place.stream.chat.defs#messageView') {
      const msg = parseMessage(m);
      if (!msg) return;
      const rest = this.messages.filter((x) => x.uri !== msg.uri);
      if (msg.deleted) {
        if (rest.length !== this.messages.length) this.set(rest);
        return;
      }
      const { deleted: _, ...keep } = msg;
      rest.push(keep);
      rest.sort((a, b) => a.at - b.at);
      this.set(rest.slice(-KEEP));
    } else if (type === 'place.stream.chat.gate') {
      // The streamer (or their moderators) hid a message.
      const hidden = str(m.hiddenMessage, 300);
      if (hidden) this.set(this.messages.filter((x) => x.uri !== hidden));
    } else if (type === 'place.stream.defs#blockView' || type === 'app.bsky.graph.block') {
      // The streamer blocked someone: their messages go.
      const record = obj(m.record) ?? m;
      const subject = str(record.subject, 2048);
      if (subject) this.set(this.messages.filter((x) => x.did !== subject));
    }
  }

  private set(messages: StreamChatMessage[]): void {
    this.messages = messages;
    this.onChange(messages);
  }

  close(): void {
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const ws = this.socket;
    this.socket = null;
    ws?.close();
  }
}

/** Post a chat message to a streamer's chat, as you (a record in your own repo). */
export async function postStreamChat(
  agent: Agent,
  repo: string,
  streamer: string,
  text: string,
): Promise<void> {
  await agent.com.atproto.repo.createRecord({
    repo,
    collection: STREAM_CHAT_COLLECTION,
    record: {
      $type: STREAM_CHAT_COLLECTION,
      text: text.slice(0, STREAM_CHAT_MAX),
      streamer,
      createdAt: new Date().toISOString(),
    },
  });
}
