import type { CacheDriver } from '@launchwrighthq/cache';
import { BaseDriver, LaunchwrightError } from '@launchwrighthq/kernel';
import { type BucketState, type Step, type StepResult, slidingUsed, windowStart } from '../../services/algorithm.mts';
import { RATE_STORE_SPEC_VERSION, type RateStoreDriver } from './contract.mts';

/**
 * Buckets as counters of the `cache` module, through `incr`. One counter per key and window:
 * `<key>:<window start>`. It runs the fixed window and the sliding window. A token bucket needs a
 * read and a write in one step, which `incr` cannot give, so the store lacks `token-bucket` and
 * boot refuses a token bucket policy on it.
 *
 * A take adds `cost` first. When the new count is over the limit, it subtracts `cost` again and
 * refuses. Parallel takes get distinct counts, so they never pass more than the limit. A cache
 * outage (`incr` gives null) throws, and the `onStoreError` rule of the policy decides.
 */
export class CacheRateStoreDriver extends BaseDriver implements RateStoreDriver {
  constructor(private readonly cache: CacheDriver) {
    super('cache', RATE_STORE_SPEC_VERSION, ['fixed-window', 'sliding-window', 'refund', ...(cache.supports('shared') ? ['shared'] : [])]);
  }

  /**
   * Subtracts the cost from the counter of the window `start` while that window lives. A count
   * that a race takes below 0 goes back to 0.
   */
  async refund(key: string, s: Step, start: number, now: number): Promise<boolean> {
    this.check(s);
    const ttl = start + (s.algorithm === 'sliding-window' ? 2 : 1) * s.windowMs - now;
    if (ttl <= 0) return false;
    const counter = `${key}:${start}`;
    if ((await this.read(counter)) <= 0) return false;
    const n = await this.incr(counter, -s.cost, ttl);
    if (n < 0) await this.incr(counter, -n, ttl);
    return true;
  }

  async take(key: string, s: Step, now: number): Promise<StepResult> {
    this.check(s);
    const ws = windowStart(now, s.windowMs);
    const sliding = s.algorithm === 'sliding-window';
    const prev = sliding ? await this.read(`${key}:${ws - s.windowMs}`) : 0;
    const counted = await this.incr(`${key}:${ws}`, s.cost, (sliding ? 2 : 1) * s.windowMs - (now - ws));
    const used = sliding ? slidingUsed(prev, counted, now, s.windowMs) : counted;
    if (used <= s.limit || s.cost === 0) return { ok: true, state: { count: counted, prev, start: ws } };
    const back = await this.incr(`${key}:${ws}`, -s.cost);
    return { ok: false, state: { count: back, prev, start: ws } };
  }

  async peek(key: string, s: Step, now: number): Promise<BucketState | undefined> {
    this.check(s);
    const ws = windowStart(now, s.windowMs);
    const count = await this.read(`${key}:${ws}`);
    const prev = s.algorithm === 'sliding-window' ? await this.read(`${key}:${ws - s.windowMs}`) : 0;
    return count === 0 && prev === 0 ? undefined : { count, prev, start: ws };
  }

  /** Removes nothing: the counters end with their window. */
  async reset(_key: string): Promise<void> {
    throw new LaunchwrightError('ratelimit.store.cache', 'The cache rate store cannot reset a bucket. Its counters end with their window.');
  }

  private check(s: Step): void {
    if (s.algorithm === 'token-bucket') {
      throw new LaunchwrightError('ratelimit.store.capability', 'The cache rate store has no token bucket. Use the redis or database store.');
    }
  }

  private async read(key: string): Promise<number> {
    const v = await this.cache.get<unknown>(key);
    return typeof v === 'number' ? v : 0;
  }

  private async incr(key: string, by: number, ttlMs?: number): Promise<number> {
    const n = await this.cache.incr(key, by, ttlMs === undefined ? undefined : Math.max(1, Math.ceil(ttlMs)));
    if (n === null) throw new LaunchwrightError('ratelimit.store.cache', 'The cache gave no count. The cache is unavailable or its driver keeps no values.');
    return n;
  }
}
