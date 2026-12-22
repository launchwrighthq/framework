import { describe, expect, it } from 'vitest';
import { frameScale, PHONE_MIN_SCALE } from '../../../src/services/frame-scale.mts';

describe('frameScale', () => {
  it('shrinks to the column, never grows, and stops at the smallest scale', () => {
    expect([frameScale(205, 410), frameScale(900, 410), frameScale(40, 410, PHONE_MIN_SCALE)]).toEqual([0.5, 1, PHONE_MIN_SCALE]);
  });
});
