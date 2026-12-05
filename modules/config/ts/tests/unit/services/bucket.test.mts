import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashBucket, pickWeighted } from '../../../src/index.mts';

const KEYS = Array.from({ length: 200 }, (_, i) => `test:subject-${i}`);

describe('hashBucket', () => {
  it('reads the first 4 bytes of SHA-256 of the key modulo the size', () => {
    for (const key of KEYS) {
      expect(hashBucket(key, 10_000)).toBe(createHash('sha256').update(key, 'utf8').digest().readUInt32BE(0) % 10_000);
    }
  });

  it('refuses a size that is not a positive integer', () => {
    for (const size of [0, -1, 1.5]) {
      expect(() => hashBucket('k', size)).toThrow(expect.objectContaining({ code: 'config.bucket.size' }));
    }
  });
});

describe('pickWeighted', () => {
  const items = [
    { name: 'a', weight: 30 },
    { name: 'b', weight: 0 },
    { name: 'c', weight: 70 },
  ];

  it('gives the item whose share holds the bucket of the key', () => {
    for (const key of KEYS) {
      const bucket = hashBucket(key, 100);
      expect(pickWeighted(items, key).name).toBe(bucket < 30 ? 'a' : 'c');
    }
  });

  it('never gives an item of weight zero or less', () => {
    const picked = new Set(KEYS.map((key) => pickWeighted([...items, { name: 'd', weight: -5 }], key).name));
    expect(picked).toEqual(new Set(['a', 'c']));
  });

  it('gives the first item when every weight is zero', () => {
    expect(pickWeighted([{ name: 'x', weight: 0 }, { name: 'y', weight: 0 }], 'k').name).toBe('x');
  });

  it('refuses an empty list of items', () => {
    expect(() => pickWeighted([], 'k')).toThrow(expect.objectContaining({ code: 'config.bucket.empty' }));
  });
});
