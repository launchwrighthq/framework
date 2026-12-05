// The contract suite of the rate store driver kind. Every store runs it, `fake` included. The case
// names are in fixtures/contract/store.cases.json, and the Python suite runs the same cases.
import { randomUUID } from 'node:crypto';
import { moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { RATE_STORE_SPEC_VERSION, type RateStoreDriver } from '../drivers/store/contract.mts';
import { type Algorithm, outcome, type Step } from '../services/algorithm.mts';

/** A time at the start of a window of 1 s, 10 s and 60 s. */
const T0 = 1_800_000_000_000;

const fixed = (limit: number, windowMs = 1_000): Step => ({ algorithm: 'fixed-window', limit, windowMs, capacity: limit, cost: 1 });
const sliding = (limit: number, windowMs = 1_000): Step => ({ algorithm: 'sliding-window', limit, windowMs, capacity: limit, cost: 1 });
const bucket = (limit: number, capacity: number, windowMs = 1_000): Step => ({ algorithm: 'token-bucket', limit, windowMs, capacity, cost: 1 });

/** A key that no other case and no other run uses. */
const fresh = (): string => `rl:contract:${randomUUID()}`;

async function takes(d: RateStoreDriver, key: string, s: Step, now: number, n: number): Promise<boolean[]> {
  const out: boolean[] = [];
  for (let i = 0; i < n; i += 1) out.push((await d.take(key, s, now)).ok);
  return out;
}

function runs(d: RateStoreDriver, a: Algorithm): boolean {
  return d.supports(a);
}

export const rateStoreContract = defineContract<RateStoreDriver>('ratelimit.store', RATE_STORE_SPEC_VERSION, [
  {
    name: 'runs the fixed and the sliding window',
    run: (d) => {
      expect(d.supports('fixed-window')).toBe(true);
      expect(d.supports('sliding-window')).toBe(true);
    },
  },
  {
    name: 'fixed window: the limit passes, the next take is refused, a new window starts at 0',
    run: async (d) => {
      const key = fresh();
      const s = fixed(3);
      expect(await takes(d, key, s, T0 + 100, 4)).toEqual([true, true, true, false]);
      const refused = await d.take(key, s, T0 + 400);
      expect(refused.ok).toBe(false);
      expect(refused.state.count).toBe(3);
      expect(outcome(s, refused, T0 + 400)).toEqual({ remaining: 0, resetAt: T0 + 1_000, retryAfterMs: 600 });
      const next = await d.take(key, s, T0 + 1_000);
      expect(next.ok).toBe(true);
      expect(outcome(s, next, T0 + 1_000)).toEqual({ remaining: 2, resetAt: T0 + 2_000, retryAfterMs: 0 });
    },
  },
  {
    name: 'fixed window: a cost of 2 takes two units',
    run: async (d) => {
      const key = fresh();
      const s = { ...fixed(3), cost: 2 };
      expect((await d.take(key, s, T0)).ok).toBe(true);
      expect((await d.take(key, s, T0)).ok).toBe(false);
      expect((await d.take(key, fixed(3), T0)).ok).toBe(true);
    },
  },
  {
    name: 'sliding window: the previous window counts with its weight',
    run: async (d) => {
      const key = fresh();
      const s = sliding(4);
      expect(await takes(d, key, s, T0 + 100, 5)).toEqual([true, true, true, true, false]);
      // Half of the previous window (4 takes) counts at T0 + 1500: 2 used, so 2 more pass.
      expect(await takes(d, key, s, T0 + 1_500, 3)).toEqual([true, true, false]);
      const refused = await d.take(key, s, T0 + 1_500);
      expect(refused.state).toEqual({ count: 2, prev: 4, start: T0 + 1_000 });
      expect(outcome(s, refused, T0 + 1_500).retryAfterMs).toBe(250);
      // Two windows later nothing counts.
      expect(await takes(d, key, s, T0 + 3_000, 4)).toEqual([true, true, true, true]);
    },
  },
  {
    name: 'token bucket: the burst passes at once, then one token per refill step',
    run: async (d) => {
      if (!runs(d, 'token-bucket')) return;
      const key = fresh();
      const s = bucket(10, 3);
      expect(await takes(d, key, s, T0, 4)).toEqual([true, true, true, false]);
      const refused = await d.take(key, s, T0 + 50);
      expect(refused.ok).toBe(false);
      expect(outcome(s, refused, T0 + 50).retryAfterMs).toBe(50);
      expect((await d.take(key, s, T0 + 100)).ok).toBe(true);
      expect((await d.take(key, s, T0 + 100)).ok).toBe(false);
      // A long pause fills the bucket to its size, never more.
      expect(await takes(d, key, s, T0 + 60_000, 4)).toEqual([true, true, true, false]);
    },
  },
  {
    name: 'keys are independent',
    run: async (d) => {
      const a = fresh();
      const b = fresh();
      const s = fixed(1);
      expect((await d.take(a, s, T0)).ok).toBe(true);
      expect((await d.take(a, s, T0)).ok).toBe(false);
      expect((await d.take(b, s, T0)).ok).toBe(true);
    },
  },
  {
    name: 'peek reads the state without a take',
    run: async (d) => {
      const key = fresh();
      const s = fixed(2);
      expect(await d.peek(key, s, T0)).toBeUndefined();
      await d.take(key, s, T0);
      const seen = await d.peek(key, s, T0 + 10);
      expect(seen?.count).toBe(1);
      expect(await d.peek(key, s, T0 + 20)).toEqual(seen);
      expect((await d.take(key, s, T0 + 30)).ok).toBe(true);
    },
  },
  {
    name: 'reset removes the bucket (or the store refuses it)',
    run: async (d) => {
      const key = fresh();
      const s = fixed(1);
      await d.take(key, s, T0);
      try {
        await d.reset(key);
      } catch (err) {
        // Only the cache store refuses: its counters end with their window.
        expect(d.name).toBe('cache');
        expect(err).toMatchObject({ code: 'ratelimit.store.cache' });
        return;
      }
      expect((await d.take(key, s, T0)).ok).toBe(true);
    },
  },
  {
    name: 'list gives the live buckets of a prefix',
    run: async (d) => {
      if (!d.supports('list') || d.list === undefined) return;
      const prefix = `${fresh()}:`;
      const s = fixed(5);
      await d.take(`${prefix}a`, s, T0);
      await d.take(`${prefix}b`, s, T0);
      await d.take(`${prefix}b`, s, T0);
      await d.take(`${fresh()}:c`, s, T0);
      const listed = await d.list(prefix, 10, T0 + 10);
      expect(listed.map((b) => [b.key, b.state.count])).toEqual([
        [`${prefix}a`, 1],
        [`${prefix}b`, 2],
      ]);
      expect(await d.list(prefix, 1, T0 + 10)).toHaveLength(1);
    },
  },
  {
    name: 'N parallel takes never pass more than the limit',
    run: async (d) => {
      const steps: Step[] = [fixed(5, 60_000), sliding(5, 60_000)];
      if (runs(d, 'token-bucket')) steps.push(bucket(5, 5, 60_000));
      for (const s of steps) {
        const key = fresh();
        const now = T0 + 7;
        const results = await Promise.all(Array.from({ length: 25 }, () => d.take(key, s, now)));
        expect(results.filter((r) => r.ok)).toHaveLength(5);
      }
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/store.cases.json') });
