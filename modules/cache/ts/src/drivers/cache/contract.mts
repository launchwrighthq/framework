import type { Driver } from '@launchwrighthq/kernel';

/** The version of the CacheDriver interface. A breaking change bumps it. */
export const CACHE_SPEC_VERSION = '1';

/**
 * Capabilities of a cache driver.
 * - `store`: the driver keeps values. The `none` driver does not.
 * - `shared`: other processes see the same values (for example Redis).
 */
export type CacheCapability = 'store' | 'shared';

/**
 * A cache driver. Values pass as JSON, so `get` returns a copy.
 * `ttlMs` is a positive integer of milliseconds. A key without `ttlMs` does not expire.
 * A driver throws `LaunchwrightError('cache.invalid')` for a value or argument that it cannot take,
 * and any other error for an outage. The manager turns an outage into a miss.
 */
export interface CacheDriver extends Driver {
  /** The value of `key`, or undefined for a miss. */
  get<T = unknown>(key: string): Promise<T | undefined>;
  /** Stores `value`. Without `ttlMs`, an earlier expiry of the key is removed. */
  set(key: string, value: unknown, ttlMs?: number): Promise<void>;
  /** Removes `key`. A missing key is not an error. */
  del(key: string): Promise<void>;
  /** Removes every key that starts with `prefix`. Glob characters in `prefix` are literal. */
  delPrefix(prefix: string): Promise<void>;
  /**
   * Adds `by` (default 1) to the integer at `key` and returns the new value. A missing key starts at 0.
   * `ttlMs` sets the expiry only when the key has none, so a counter window does not move.
   * Returns null when the driver keeps no values (`none`) or the cache is unavailable.
   */
  incr(key: string, by?: number, ttlMs?: number): Promise<number | null>;
  /** Releases connections. */
  close?(): Promise<void>;
}
