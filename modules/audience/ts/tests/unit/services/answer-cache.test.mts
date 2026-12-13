import { FakeCacheDriver } from '@launchwrighthq/cache';
import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { AnswerCache } from '../../../src/index.mts';

describe('AnswerCache', () => {
  it('computes a key once when two replicas read it in the same second', async () => {
    // Two AnswerCache objects over one store stand for two replicas that share the cache.
    const clock = fakeClock('2026-12-12T10:00:00Z');
    const shared = new FakeCacheDriver({ now: () => clock.now() });
    const a = new AnswerCache(shared, { ttlMs: 60_000, pollMs: 10, clock });
    const b = new AnswerCache(shared, { ttlMs: 60_000, pollMs: 10, clock });
    let computed = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const compute = async (): Promise<{ users: number }> => {
      computed += 1;
      await gate;
      return { users: 7 };
    };
    const first = a.get('audience:reach:all:', compute);
    const second = b.get('audience:reach:all:', compute);
    await clock.advance(0);
    release();
    expect(await first).toEqual({ users: 7 });
    await clock.advance(10);
    expect(await second).toEqual({ users: 7 });
    expect(computed).toBe(1);
  });

  it('serves a stored answer until its time ends', async () => {
    const clock = fakeClock('2026-12-12T10:00:00Z');
    const cache = new AnswerCache(new FakeCacheDriver({ now: () => clock.now() }), { ttlMs: 60_000, clock });
    let n = 0;
    const compute = async (): Promise<number> => ++n;
    expect(await cache.get('k', compute)).toBe(1);
    await clock.advance(59_000);
    expect(await cache.get('k', compute)).toBe(1);
    await clock.advance(2_000);
    expect(await cache.get('k', compute)).toBe(2);
  });
});
