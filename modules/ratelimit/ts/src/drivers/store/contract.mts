import type { Db } from '@launchwrighthq/db';
import type { Driver } from '@launchwrighthq/kernel';
import type { BucketState, Step, StepResult } from '../../services/algorithm.mts';

/** The version of the RateStore interface. A breaking change bumps it. */
export const RATE_STORE_SPEC_VERSION = '1';

/**
 * Capabilities of a rate store.
 * - `fixed-window`, `sliding-window`, `token-bucket`: the algorithms that the store runs atomically.
 * - `list`: the store lists the buckets of a key prefix (`list`).
 * - `shared`: other processes see the same buckets.
 * - `anchored`: the store runs a fixed window that starts at the first take (`anchor: 'first-hit'`).
 * - `refund`: the store gives back a passed take (`refund`).
 * - `transaction`: the store runs in the database transaction of a caller (`inTransaction`).
 */
export type RateStoreCapability = 'fixed-window' | 'sliding-window' | 'token-bucket' | 'list' | 'shared' | 'anchored' | 'refund' | 'transaction';

/** The options of `sweep`. */
export interface SweepOptions {
  batch?: number;
  signal?: AbortSignal;
}

/** One bucket of `list`. */
export interface StoredBucket {
  key: string;
  state: BucketState;
}

/**
 * A rate store. `take` runs one step of the algorithm of `step` (see
 * `services/algorithm.mts`) atomically: N parallel takes on one key never pass more than the
 * limit. A refused take changes no count. A store throws on an outage; the limiter applies the
 * `onStoreError` rule of the policy.
 */
export interface RateStoreDriver extends Driver {
  /** One step on the bucket `key` at `now` (milliseconds since the epoch). */
  take(key: string, step: Step, now: number): Promise<StepResult>;
  /** The state of the bucket at `now` without a change. Undefined for a missing bucket. */
  peek(key: string, step: Step, now: number): Promise<BucketState | undefined>;
  /** Removes the bucket. */
  reset(key: string): Promise<void>;
  /**
   * Gives back `step.cost` of a passed take. A window gives it back only while the bucket is still
   * in the window that starts at `start`, so a refund never erases a take of a later window. A
   * token bucket gets the tokens back, up to its capacity. Gives true when the store gave it back.
   * Needs the `refund` capability.
   */
  refund?(key: string, step: Step, start: number, now: number): Promise<boolean>;
  /**
   * The same store on the transaction `tx`: its writes commit or roll back with the transaction.
   * Needs the `transaction` capability.
   */
  inTransaction?(tx: Db): RateStoreDriver;
  /** The live buckets whose key starts with `prefix`, at most `limit`. Needs the `list` capability. */
  list?(prefix: string, limit: number, now: number): Promise<StoredBucket[]>;
  /**
   * Deletes the buckets that expired at `now`, at most `batch` per step, and stops between steps
   * when `signal` aborts. Gives the count. A store that keeps expired buckets until a sweep has
   * it, and the `ratelimit.sweep` job then runs for that store.
   */
  sweep?(now: number, opts?: SweepOptions): Promise<number>;
  /** Releases connections. */
  close?(): Promise<void>;
}
