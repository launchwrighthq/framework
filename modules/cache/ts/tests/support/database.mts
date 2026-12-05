import { expect } from 'vitest';
import type { CacheDriver } from '../../src/index.mts';

/** Runs `n` incr calls on one key at once and checks that they give each value from 1 to n once. */
export async function parallelIncr(d: CacheDriver, n: number): Promise<void> {
  const results = await Promise.all(Array.from({ length: n }, () => d.incr('race', 1, 60_000)));
  expect([...results].sort((x, y) => (x as number) - (y as number))).toEqual(Array.from({ length: n }, (_, i) => i + 1));
  expect(await d.get('race')).toBe(n);
}
