import { describe, expect, it } from 'vitest';
import { Backoff, DEFAULT_BACKOFF } from '../../../src/index.mts';

describe('Backoff', () => {
  it('waits 1 s, doubles to 30 s, and starts again after 60 s of healthy run', () => {
    const b = new Backoff(DEFAULT_BACKOFF);
    expect([0, 0, 0, 0, 0, 0, 0].map(() => b.next(100))).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
    expect(b.next(60_000)).toBe(1000);
    expect(b.next(10)).toBe(2000);
  });
});
