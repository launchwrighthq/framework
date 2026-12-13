// The answers of the audience endpoints in the shared cache. Every replica reads one copy, and one
// replica at a time computes a key: the first `incr` of the lock key wins, the others wait for
// the value, and compute it themselves only when the winner gives none in time.
import type { CacheDriver } from '@launchwrighthq/cache';
import { type Clock, systemClock } from '@launchwrighthq/kernel';

export interface AnswerCacheOptions {
  /** How long an answer holds. */
  ttlMs: number;
  /** How long a lock holds, so a crashed computer frees the key. Default 30 s. */
  lockMs?: number;
  /** How long a loser waits for the winner's value. Default 10 s. */
  waitMs?: number;
  /** The poll step of a waiting loser. Default 100 ms. */
  pollMs?: number;
  clock?: Clock;
}

export class AnswerCache {
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(
    private readonly cache: CacheDriver,
    private readonly opts: AnswerCacheOptions,
  ) {}

  /** The cached answer of `key`, or the answer of `compute`, stored for the next reader. */
  get<T>(key: string, compute: () => Promise<T>): Promise<T> {
    const running = this.inflight.get(key);
    if (running !== undefined) return running as Promise<T>;
    const p = this.load(key, compute);
    this.inflight.set(key, p);
    const clear = (): void => {
      if (this.inflight.get(key) === p) this.inflight.delete(key);
    };
    p.then(clear, clear);
    return p;
  }

  private async load<T>(key: string, compute: () => Promise<T>): Promise<T> {
    const hit = await this.cache.get<T>(key);
    if (hit !== undefined) return hit;
    const lock = `${key}:lock`;
    const held = await this.cache.incr(lock, 1, this.opts.lockMs ?? 30_000);
    if (held === null || held === 1) {
      try {
        return await this.store(key, compute);
      } finally {
        if (held === 1) await this.cache.del(lock);
      }
    }
    const clock = this.opts.clock ?? systemClock;
    const step = this.opts.pollMs ?? 100;
    for (let waited = 0; waited < (this.opts.waitMs ?? 10_000); waited += step) {
      await clock.sleep(step);
      const value = await this.cache.get<T>(key);
      if (value !== undefined) return value;
    }
    return this.store(key, compute);
  }

  /** Computes, stores through JSON and gives the stored shape, so a hit and a miss look the same. */
  private async store<T>(key: string, compute: () => Promise<T>): Promise<T> {
    const value = JSON.parse(JSON.stringify(await compute())) as T;
    await this.cache.set(key, value, this.opts.ttlMs);
    return value;
  }
}
