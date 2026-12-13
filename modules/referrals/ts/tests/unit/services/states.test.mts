import { describe, expect, it } from 'vitest';
import { assertMove, CLAIM_STATES, type ClaimState, canMove, type Mover } from '../../../src/index.mts';

const ALLOWED: Array<[ClaimState, ClaimState, Mover]> = [
  ['pending', 'confirmed', 'system'],
  ['pending', 'rejected', 'operator'],
  ['confirmed', 'rejected', 'operator'],
  ['held', 'pending', 'operator'],
  ['held', 'rejected', 'operator'],
];

describe('canMove', () => {
  it.each(ALLOWED)('allows %s to %s by the %s', (from, to, by) => {
    expect(canMove(from, to, by)).toBe(true);
  });

  it('refuses every move that the state table does not list', () => {
    // Every (from, to, mover) triple outside the five rows above.
    const extra: string[] = [];
    for (const from of CLAIM_STATES) {
      for (const to of CLAIM_STATES) {
        for (const by of ['system', 'operator'] as const) {
          const listed = ALLOWED.some(([f, t, b]) => f === from && t === to && b === by);
          if (!listed && canMove(from, to, by)) extra.push(`${from}>${to}:${by}`);
        }
      }
    }
    expect(extra).toEqual([]);
  });

  it.each([
    ['held', 'confirmed', 'system'],
    ['rejected', 'pending', 'operator'],
    ['confirmed', 'pending', 'operator'],
    ['pending', 'confirmed', 'operator'],
  ] as Array<[ClaimState, ClaimState, Mover]>)('refuses %s to %s by the %s', (from, to, by) => {
    expect(canMove(from, to, by)).toBe(false);
  });
});

describe('assertMove', () => {
  it('throws 409 referrals.claim.transition for a refused move', () => {
    expect(() => assertMove('rejected', 'confirmed', 'system')).toThrow(
      expect.objectContaining({ status: 409, code: 'referrals.claim.transition', context: { from: 'rejected', to: 'confirmed', by: 'system' } }),
    );
  });
});
