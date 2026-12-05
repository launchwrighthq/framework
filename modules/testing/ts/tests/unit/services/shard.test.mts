import { describe, expect, it } from 'vitest';
import { parseShard, shardFiles } from '../../../src/services/shard.mts';

const FILES = Array.from({ length: 23 }, (_, i) => `modules/m${i % 5}/ts/tests/unit/f${i}.test.mts`);
const WEIGHTS = new Map(FILES.map((f, i) => [f, ((i * 7919) % 13) * 100 + 50]));

describe('shardFiles', () => {
  it('covers every planned file exactly once across 4 shards', () => {
    const shards = [1, 2, 3, 4].map((index) => shardFiles(FILES, WEIGHTS, { index, total: 4 }));
    expect(shards.reduce((sum, s) => sum + s.length, 0)).toBe(FILES.length);
    expect(new Set(shards.flat())).toEqual(new Set(FILES));
  });

  it('gives the same split for the same files and weights', () => {
    expect(shardFiles(FILES, WEIGHTS, { index: 2, total: 4 })).toEqual(shardFiles([...FILES].reverse(), WEIGHTS, { index: 2, total: 4 }).sort((a, b) => FILES.indexOf(a) - FILES.indexOf(b)));
  });

  it('balances the shard weights within the heaviest file', () => {
    const loads = [1, 2, 3].map((index) => shardFiles(FILES, WEIGHTS, { index, total: 3 }).reduce((sum, f) => sum + (WEIGHTS.get(f) ?? 0), 0));
    expect(Math.max(...loads) - Math.min(...loads)).toBeLessThanOrEqual(Math.max(...WEIGHTS.values()));
  });

  it('keeps the plan order inside a shard', () => {
    const shard = shardFiles(FILES, WEIGHTS, { index: 1, total: 2 });
    expect(shard).toEqual(FILES.filter((f) => shard.includes(f)));
  });
});

describe('parseShard', () => {
  it('reads an index and a total', () => {
    expect(parseShard('3/4')).toEqual({ index: 3, total: 4 });
  });

  it('refuses an index outside the total', () => {
    expect(() => parseShard('5/4')).toThrow('--shard 5/4 is not <i>/<n> with 1 <= i <= n');
    expect(() => parseShard('0/4')).toThrow(expect.objectContaining({ code: 'testing.plan' }));
    expect(() => parseShard('a/b')).toThrow('--shard a/b');
  });
});
