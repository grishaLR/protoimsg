import { describe, it, expect } from 'vitest';
import { parseClientMessage, toBasketballMessage, toSkeeBallMessage } from './validation.js';

// The race machines' messages: bounded before anything sees them, and each
// action must carry what it needs.

function skee(raw: unknown) {
  const m = parseClientMessage(raw);
  return m?.type === 'skee_ball' ? toSkeeBallMessage(m) : null;
}

function hoops(raw: unknown) {
  const m = parseClientMessage(raw);
  return m?.type === 'basketball' ? toBasketballMessage(m) : null;
}

describe('race machine messages', () => {
  it('takes the plain actions', () => {
    for (const action of ['look', 'join', 'leave', 'start']) {
      expect(skee({ type: 'skee_ball', action })).toEqual({ type: 'skee_ball', action });
      expect(hoops({ type: 'basketball', action })).toEqual({ type: 'basketball', action });
    }
  });

  it('takes a roll or shot only with its round and its numbers', () => {
    expect(
      skee({ type: 'skee_ball', action: 'roll', round: 2, roll: { aim: -3, power: 60 } }),
    ).toEqual({ type: 'skee_ball', action: 'roll', round: 2, roll: { aim: -3, power: 60 } });
    expect(skee({ type: 'skee_ball', action: 'roll', roll: { aim: 0, power: 60 } })).toBeNull();
    expect(skee({ type: 'skee_ball', action: 'roll', round: 1 })).toBeNull();
    expect(
      hoops({ type: 'basketball', action: 'shot', round: 1, shot: { angle: 50, power: 40 } }),
    ).toEqual({ type: 'basketball', action: 'shot', round: 1, shot: { angle: 50, power: 40 } });
    expect(
      hoops({ type: 'basketball', action: 'shot', shot: { angle: 50, power: 40 } }),
    ).toBeNull();
  });

  it('turns away anything out of bounds', () => {
    const bad = [
      { type: 'skee_ball', action: 'roll', round: 1, roll: { aim: 21, power: 50 } },
      { type: 'skee_ball', action: 'roll', round: 1, roll: { aim: 0, power: 0 } },
      { type: 'skee_ball', action: 'roll', round: 1, roll: { aim: 0.5, power: 50 } },
      { type: 'skee_ball', action: 'roll', round: -1, roll: { aim: 0, power: 50 } },
      { type: 'skee_ball', action: 'cheat' },
      { type: 'basketball', action: 'shot', round: 1, shot: { angle: 19, power: 50 } },
      { type: 'basketball', action: 'shot', round: 1, shot: { angle: 81, power: 50 } },
      { type: 'basketball', action: 'shot', round: 1, shot: { angle: 50, power: 101 } },
      { type: 'basketball', action: 'shot', round: 1, shot: { angle: '50', power: 50 } },
    ];
    for (const raw of bad) expect(parseClientMessage(raw)).toBeNull();
  });
});
