import { describe, expect, it } from 'vitest';
import { safeEqual } from '../../../src/index.mts';

describe('safeEqual', () => {
  it('returns true for equal strings and equal bytes', () => {
    expect(safeEqual('sig-abc', 'sig-abc')).toBe(true);
    expect(safeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(safeEqual('abc', new TextEncoder().encode('abc'))).toBe(true);
  });

  it('returns false for different values of the same length', () => {
    expect(safeEqual('sig-abc', 'sig-abd')).toBe(false);
  });

  it('returns false on a length mismatch', () => {
    expect(safeEqual('sig', 'sig-abc')).toBe(false);
    expect(safeEqual('', 'a')).toBe(false);
  });
});
