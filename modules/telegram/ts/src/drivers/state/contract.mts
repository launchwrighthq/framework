// The `state` driver kind: a keyed store for short-lived state behind a button. A value has an
// optional expiry (`ttlMs`) and an optional use count (`uses`), so an offer can expire and a tap can
// spend one use. Every driver passes one contract suite.
import { type Driver, LaunchwrightError } from '@launchwrighthq/kernel';

export const STATE_SPEC_VERSION = '1';

/**
 * - `shared`: two processes see the same values (redis, db).
 * - `durable`: values survive a restart of every process (db).
 */
export const STATE_CAPABILITIES = ['shared', 'durable'] as const;
export type StateCapability = (typeof STATE_CAPABILITIES)[number];

/** How a `set` limits a value: a TTL in ms and a number of `consume`/`take` uses. */
export interface StateOptions {
  ttlMs?: number;
  uses?: number;
}

export interface StateStore extends Driver {
  /** Stores a JSON value. `ttlMs` undefined never expires; `uses` undefined is unlimited. */
  set(key: string, value: unknown, opts?: StateOptions): Promise<void>;
  /** The value, or undefined when it is absent or expired. */
  get<T = unknown>(key: string): Promise<T | undefined>;
  /** Reads and deletes the value in one atomic step. */
  take<T = unknown>(key: string): Promise<T | undefined>;
  /** Spends one use atomically. True when a use was left, false when absent, expired or spent. */
  consume(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
  /** Removes the expired entries. Returns the count. The `db` driver needs it; the others expire natively. */
  prune(): Promise<number>;
}

/** Throws `telegram.state.invalid` for an empty key, a bad `ttlMs` or `uses`, or an undefined value. */
export function checkStateWrite(key: string, value: unknown, opts: StateOptions = {}): void {
  if (key === '') throw new LaunchwrightError('telegram.state.invalid', 'A state key cannot be empty.');
  if (value === undefined) throw new LaunchwrightError('telegram.state.invalid', 'A state value cannot be undefined. Use delete().', { context: { key } });
  if (opts.ttlMs !== undefined && (!Number.isInteger(opts.ttlMs) || opts.ttlMs <= 0)) {
    throw new LaunchwrightError('telegram.state.invalid', `A state TTL must be a positive integer of ms, not ${String(opts.ttlMs)}.`, { context: { key } });
  }
  if (opts.uses !== undefined && (!Number.isInteger(opts.uses) || opts.uses <= 0)) {
    throw new LaunchwrightError('telegram.state.invalid', `A state use count must be a positive integer, not ${String(opts.uses)}.`, { context: { key } });
  }
}
