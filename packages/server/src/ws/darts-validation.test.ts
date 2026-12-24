import { describe, it, expect } from 'vitest';
import { DARTS_AIM_MAX, DARTS_MAX_POWER } from '@protoimsg/game-sim';
import { parseClientMessage, toDartsMessage } from './validation.js';

// The dartboard's messages: bounded before anything sees them, and each
// action must carry what it needs.

function darts(fields: Record<string, unknown>) {
  const m = parseClientMessage({ type: 'darts', ...fields });
  return m?.type === 'darts' ? toDartsMessage(m) : null;
}

describe('darts messages', () => {
  it('takes join, leave and start, and nothing it doesn’t know', () => {
    for (const action of ['join', 'leave', 'start']) {
      expect(darts({ action, seq: 3, extra: 1 })).toEqual({ type: 'darts', action });
    }
    expect(darts({ action: 'cloth' })).toBeNull();
    expect(darts({})).toBeNull();
  });

  it('takes 301 or 501 to start from', () => {
    for (const startScore of [301, 501]) {
      expect(darts({ action: 'startScore', startScore })).toEqual({
        type: 'darts',
        action: 'startScore',
        startScore,
      });
    }
    for (const startScore of [undefined, 0, 2, 701, '301', null]) {
      expect(darts({ action: 'startScore', startScore })).toBeNull();
    }
  });

  it('takes a throw with its dart number, and only its own fields', () => {
    const dart = { aimX: 0, aimY: -1030, power: 70 };
    expect(darts({ action: 'throw', seq: 0, throw: { ...dart, points: 180 } })).toEqual({
      type: 'darts',
      action: 'throw',
      seq: 0,
      throw: dart,
    });
    expect(darts({ action: 'throw', throw: dart })).toBeNull();
    expect(darts({ action: 'throw', seq: 0 })).toBeNull();
    expect(darts({ action: 'throw', seq: -1, throw: dart })).toBeNull();
    expect(darts({ action: 'throw', seq: 1.5, throw: dart })).toBeNull();
  });

  it('bounds where a throw is aimed and how hard', () => {
    const dart = (over: Record<string, unknown>) =>
      darts({ action: 'throw', seq: 0, throw: { aimX: 0, aimY: 0, power: 70, ...over } });
    for (const aim of ['aimX', 'aimY']) {
      expect(dart({ [aim]: DARTS_AIM_MAX })).not.toBeNull();
      expect(dart({ [aim]: -DARTS_AIM_MAX })).not.toBeNull();
      for (const bad of [DARTS_AIM_MAX + 1, -DARTS_AIM_MAX - 1, 0.5, NaN, Infinity, '0', null]) {
        expect(dart({ [aim]: bad })).toBeNull();
      }
    }
    expect(dart({ power: 1 })).not.toBeNull();
    expect(dart({ power: DARTS_MAX_POWER })).not.toBeNull();
    for (const bad of [0, DARTS_MAX_POWER + 1, 70.5, NaN, undefined]) {
      expect(dart({ power: bad })).toBeNull();
    }
  });
});
