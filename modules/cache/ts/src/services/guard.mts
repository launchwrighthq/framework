import { LaunchwrightError, type Logger, messageOf } from '@launchwrighthq/kernel';
import type { CacheDriver } from '../drivers/cache/contract.mts';

export interface GuardOptions {
  log: Logger;
  /** The shortest time between two outage warnings. Default 60,000 ms. */
  warnIntervalMs?: number;
  now?: () => number;
}

/**
 * Wraps a cache driver so that an outage never reaches the caller:
 * get returns undefined, set, del and delPrefix resolve, and incr returns null.
 * It logs one warning per `warnIntervalMs` at most, with the count of failures it did not log.
 * A `cache.invalid` error is a caller bug, so it still throws.
 */
export class GuardedCacheDriver implements CacheDriver {
  private lastWarnAt: number | undefined;
  private skipped = 0;
  private readonly log: Logger;
  private readonly warnIntervalMs: number;
  private readonly now: () => number;

  constructor(
    readonly inner: CacheDriver,
    opts: GuardOptions,
  ) {
    this.log = opts.log;
    this.warnIntervalMs = opts.warnIntervalMs ?? 60_000;
    this.now = opts.now ?? Date.now;
  }

  get name(): string {
    return this.inner.name;
  }

  get specVersion(): string {
    return this.inner.specVersion;
  }

  get capabilities(): ReadonlySet<string> {
    return this.inner.capabilities;
  }

  supports(cap: string): boolean {
    return this.inner.supports(cap);
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    try {
      return await this.inner.get<T>(key);
    } catch (err) {
      this.outage('get', err);
      // eslint-disable-next-line no-restricted-syntax -- a cache outage is a miss; outage() logs it.
      return undefined;
    }
  }

  async set(key: string, value: unknown, ttlMs?: number): Promise<void> {
    try {
      await this.inner.set(key, value, ttlMs);
    } catch (err) {
      this.outage('set', err);
    }
  }

  async del(key: string): Promise<void> {
    try {
      await this.inner.del(key);
    } catch (err) {
      this.outage('del', err);
    }
  }

  async delPrefix(prefix: string): Promise<void> {
    try {
      await this.inner.delPrefix(prefix);
    } catch (err) {
      this.outage('delPrefix', err);
    }
  }

  async incr(key: string, by?: number, ttlMs?: number): Promise<number | null> {
    try {
      return await this.inner.incr(key, by, ttlMs);
    } catch (err) {
      this.outage('incr', err);
      // eslint-disable-next-line no-restricted-syntax -- a cache outage gives no counter; outage() logs it.
      return null;
    }
  }

  async close(): Promise<void> {
    await this.inner.close?.();
  }

  /** Rethrows a caller bug. Otherwise logs a warning when the interval has passed since the last one. */
  private outage(op: string, err: unknown): void {
    if (err instanceof LaunchwrightError && err.code === 'cache.invalid') throw err;
    const t = this.now();
    if (this.lastWarnAt !== undefined && t - this.lastWarnAt < this.warnIntervalMs) {
      this.skipped += 1;
      return;
    }
    this.log.warn('cache unavailable, serving a miss', {
      module: 'cache',
      driver: this.inner.name,
      op,
      code: err instanceof LaunchwrightError ? err.code : 'cache.unavailable',
      error: messageOf(err),
      skipped: this.skipped,
    });
    this.lastWarnAt = t;
    this.skipped = 0;
  }
}
