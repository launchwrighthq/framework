// The concurrency cap of a profile across processes, through `cache.incr` slot keys.
import { type Logger, systemClock } from '@launchwrighthq/kernel';

/** The part of the cache that the cap needs. `CACHE` from @launchwrighthq/cache has it. */
export interface SlotCache {
  incr(key: string, by?: number, ttlMs?: number): Promise<number | null>;
  del(key: string): Promise<void>;
}

/** A held slot. `release()` frees it; a second call does nothing. */
export interface Slot {
  release(): Promise<void>;
}

const NO_SLOT: Slot = { release: async () => undefined };

/**
 * A semaphore of `max` slots per profile. Slot `i` is the cache key `llm:inflight:<profile>:<i>`.
 * A call owns a slot when its `incr` gives 1. `release` deletes the key. Each key has a TTL
 * (`leaseMs`), so a crashed process frees its slot after the TTL. A call waits up to `waitMs`,
 * polling every `pollMs`. When the cache keeps no values (`none` driver or an outage, `incr` gives
 * null), the cap is not enforced and the cap logs one warning per profile.
 */
export class ConcurrencyCap {
  private readonly warned = new Set<string>();

  constructor(
    private readonly cache: SlotCache,
    private readonly opts: { waitMs: number; pollMs: number; log?: Logger; sleep?: (ms: number) => Promise<void>; now?: () => number },
  ) {}

  /**
   * Takes a slot of `profile`, or gives null after the wait (the caller fails over with `capacity`).
   * The wait is the shorter of `opts.waitMs` and `waitMs`, the budget left of the call.
   */
  async acquire(profile: string, max: number, leaseMs: number, signal?: AbortSignal, waitMs?: number): Promise<Slot | null> {
    const now = this.opts.now ?? systemClock.now;
    const sleep = this.opts.sleep ?? ((ms: number) => systemClock.sleep(ms));
    const until = now() + Math.min(this.opts.waitMs, waitMs ?? Number.POSITIVE_INFINITY);
    for (;;) {
      for (let i = 0; i < max; i++) {
        const key = `llm:inflight:${profile}:${i}`;
        const n = await this.cache.incr(key, 1, leaseMs);
        if (n === null) {
          if (!this.warned.has(profile)) {
            this.warned.add(profile);
            this.opts.log?.warn('llm concurrency cap not enforced: the cache keeps no values', { profile });
          }
          return NO_SLOT;
        }
        if (n === 1) {
          let done = false;
          return {
            release: async () => {
              if (done) return;
              done = true;
              await this.cache.del(key);
            },
          };
        }
      }
      const left = until - now();
      if (signal?.aborted || left < 1) return null;
      // The last poll sleeps only to the end of the wait, so the wait never outlasts the budget.
      await sleep(Math.min(this.opts.pollMs, left));
    }
  }
}
