import { describe, it, expect } from 'vitest';
import { MAX_TICKS } from '@protoimsg/game-sim';
import { ARCADE_CABINET_MAX_BATCH } from '@protoimsg/shared';
import { parseClientMessage, toArcadeCabinetMessage } from './validation.js';

// A cabinet's messages: bounded before anything sees them, each action must
// carry what it needs, and a batch's inputs must be in its game's format.

function cabinet(raw: unknown) {
  const m = parseClientMessage(raw);
  return m?.type === 'arcade_cabinet' ? toArcadeCabinetMessage(m) : null;
}

describe('arcade cabinet messages', () => {
  it('takes look, start (with a run ticket) and end (with a score)', () => {
    expect(cabinet({ type: 'arcade_cabinet', action: 'look', station: 'hopper' })).toEqual({
      type: 'arcade_cabinet',
      action: 'look',
      station: 'hopper',
    });
    expect(
      cabinet({ type: 'arcade_cabinet', action: 'start', station: 'hurdles', runId: 'r1' }),
    ).toMatchObject({ action: 'start', runId: 'r1' });
    expect(cabinet({ type: 'arcade_cabinet', action: 'start', station: 'hurdles' })).toBeNull();
    expect(
      cabinet({ type: 'arcade_cabinet', action: 'end', station: 'hopper', score: 12 }),
    ).toMatchObject({ action: 'end', score: 12 });
    expect(cabinet({ type: 'arcade_cabinet', action: 'end', station: 'hopper' })).toBeNull();
    expect(cabinet({ type: 'arcade_cabinet', action: 'look', station: 'pool' })).toBeNull();
  });

  it("takes a batch only in its game's format", () => {
    expect(
      cabinet({
        type: 'arcade_cabinet',
        action: 'input',
        from: 0,
        station: 'hurdles',
        ticks: 40,
        inputs: [3, 20],
      }),
    ).toEqual({
      type: 'arcade_cabinet',
      action: 'input',
      from: 0,
      station: 'hurdles',
      ticks: 40,
      inputs: [3, 20],
    });
    expect(
      cabinet({
        type: 'arcade_cabinet',
        action: 'input',
        from: 0,
        station: 'hopper',
        ticks: 40,
        inputs: [{ t: 3, l: true, r: false, extra: 1 }],
      }),
    ).toEqual({
      type: 'arcade_cabinet',
      action: 'input',
      from: 0,
      station: 'hopper',
      ticks: 40,
      inputs: [{ t: 3, l: true, r: false }],
    });
    // Jump ticks at Hopper, left/right changes at Hurdles: refused.
    expect(
      cabinet({
        type: 'arcade_cabinet',
        action: 'input',
        from: 0,
        station: 'hopper',
        ticks: 4,
        inputs: [3],
      }),
    ).toBeNull();
    expect(
      cabinet({
        type: 'arcade_cabinet',
        action: 'input',
        from: 0,
        station: 'hurdles',
        ticks: 4,
        inputs: [{ t: 3, l: true, r: false }],
      }),
    ).toBeNull();
    expect(
      cabinet({ type: 'arcade_cabinet', action: 'input', from: 0, station: 'hurdles', inputs: [] }),
    ).toBeNull();
  });

  it('bounds ticks and batch size', () => {
    const input = (ticks: number, inputs: unknown[]) =>
      cabinet({
        type: 'arcade_cabinet',
        action: 'input',
        from: 0,
        station: 'hurdles',
        ticks,
        inputs,
      });
    expect(input(MAX_TICKS + 1, [])).toBeNull();
    expect(input(-1, [])).toBeNull();
    expect(input(10, [1.5])).toBeNull();
    expect(input(10, [MAX_TICKS + 1])).toBeNull();
    const many = Array.from({ length: ARCADE_CABINET_MAX_BATCH + 1 }, (_, i) => i);
    expect(input(MAX_TICKS, many)).toBeNull();
    expect(input(MAX_TICKS, many.slice(1))).not.toBeNull();
  });
});
