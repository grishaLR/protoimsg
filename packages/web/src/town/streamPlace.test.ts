// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScreenPlayer, type PlayerState } from './streamPlace';

// A stream that fails is tried again a few times, waiting longer each time,
// then given up on (until "Try again"); one that plays forgets its failures.

describe('ScreenPlayer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Plays HLS itself (no hls.js), and play() just resolves.
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe');
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('retries a failing stream, then gives up until asked to try again', async () => {
    const player = new ScreenPlayer();
    const states: PlayerState[] = [];
    player.onState = (s) => states.push(s);
    await player.play({ kind: 'live', did: 'did:plc:x' });
    for (const wait of [2000, 5000, 10_000]) {
      player.video.dispatchEvent(new Event('error'));
      expect(states.at(-1)).toBe('retrying');
      await vi.advanceTimersByTimeAsync(wait);
    }
    player.video.dispatchEvent(new Event('error'));
    expect(states.at(-1)).toBe('failed');
    player.retry();
    expect(states.at(-1)).toBe('loading');
    player.video.dispatchEvent(new Event('playing'));
    expect(states.at(-1)).toBe('playing');
    player.destroy();
  });

  it('has nothing to retry once stopped', async () => {
    const player = new ScreenPlayer();
    const states: PlayerState[] = [];
    player.onState = (s) => states.push(s);
    await player.play({ kind: 'live', did: 'did:plc:x' });
    player.stop();
    player.video.dispatchEvent(new Event('error'));
    expect(states.at(-1)).toBe('idle');
    player.destroy();
  });
});
