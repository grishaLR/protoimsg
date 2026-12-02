import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StreamChat, canPostStreamChat, type StreamChatMessage } from './streamChat';

// The theater's chat shows stream.place's chat as its moderation leaves it:
// what the streamer hides, deletes or blocks later comes off as it happens.

class FakeSocket {
  static last: FakeSocket | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.last = this;
  }
  send(m: unknown): void {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  close(): void {
    this.onclose?.();
  }
}

const A = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb';
const msg = (n: number, did = A, extra: Record<string, unknown> = {}) => ({
  $type: 'place.stream.chat.defs#messageView',
  uri: `at://${did}/place.stream.chat.message/${String(n)}`,
  author: { did, handle: did === A ? 'a.test' : 'b.test' },
  record: { text: `hi ${String(n)}`, createdAt: new Date(1_000_000 + n).toISOString() },
  ...extra,
});

describe('StreamChat', () => {
  let seen: readonly StreamChatMessage[] = [];
  let chat: StreamChat;
  beforeEach(() => {
    seen = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    chat = new StreamChat(B, (m) => {
      seen = m;
    });
  });
  afterEach(() => {
    chat.close();
    vi.unstubAllGlobals();
  });
  const socket = () => FakeSocket.last ?? new FakeSocket('');

  it('listens to the streamer’s chat, oldest first', () => {
    expect(socket().url).toBe(`wss://stream.place/api/websocket/${encodeURIComponent(B)}`);
    socket().send(msg(2));
    socket().send(msg(1));
    expect(seen.map((m) => m.text)).toEqual(['hi 1', 'hi 2']);
  });

  it('takes off what is deleted, hidden, or from someone the streamer blocks', () => {
    for (const m of [msg(1), msg(2), msg(3, B), msg(4)]) socket().send(m);
    socket().send(msg(1, A, { deleted: true }));
    socket().send({ $type: 'place.stream.chat.gate', hiddenMessage: msg(2).uri });
    socket().send({ $type: 'place.stream.defs#blockView', record: { subject: B } });
    expect(seen.map((m) => m.text)).toEqual(['hi 4']);
  });

  it('ignores what isn’t a chat message it can show', () => {
    socket().send({ $type: 'place.stream.livestream#viewerCount', count: 3 });
    socket().send({ ...msg(1), author: { did: 'nope' } });
    socket().onmessage?.({ data: 'not json' });
    expect(seen).toEqual([]);
  });
});

describe('canPostStreamChat', () => {
  it('needs the stream.place chat scope', () => {
    expect(canPostStreamChat(['atproto'])).toBe(false);
    expect(canPostStreamChat(['atproto', 'repo:place.stream.chat.message'])).toBe(true);
    expect(canPostStreamChat(['repo:place.stream.chat.message?action=create'])).toBe(true);
  });
});
