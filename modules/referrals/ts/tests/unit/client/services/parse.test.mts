import { describe, expect, it } from 'vitest';
import { parseCapture } from '../../../../src/client/index.mts';

describe('parseCapture', () => {
  it('gives the target of the link with its position', () => {
    const target = { kind: 'podcast', key: 'p2', position: 30 };
    expect(parseCapture({ outcome: 'captured', target })).toEqual({ outcome: 'captured', target });
    expect(parseCapture({ outcome: 'taken', target: { ...target, position: null } }).target).toEqual({ kind: 'podcast', key: 'p2' });
  });

  it('gives a null target when the answer names none', () => {
    expect([parseCapture({ outcome: 'none' }).target, parseCapture({ outcome: 'none', target: null }).target]).toEqual([null, null]);
  });

  it('refuses a target without a key', () => {
    expect(() => parseCapture({ outcome: 'captured', target: { kind: 'podcast' } })).toThrow(expect.objectContaining({ code: 'referrals.client.answer' }));
  });
});
