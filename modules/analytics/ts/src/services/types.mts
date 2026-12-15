// The public types of the analytics module.
import type { Actor, z } from '@launchwrighthq/kernel';
import type { AdPixelManager } from './pixels.mts';

/**
 * Who acts: `Actor` of the kernel. `userId` can also be a visitor id for a person without an
 * account. Analytics reads only `userId` and `tenantId`.
 */
export type { Actor };

/** A props schema: a zod schema whose input and output are objects. */
export type PropsSchema = z.ZodType<Record<string, unknown>, Record<string, unknown>>;

/** A tracked event definition from `defineTrackedEvent`. `T` is the input type of the props. */
export interface TrackedEvent<T extends Record<string, unknown> = Record<string, unknown>> {
  readonly name: string;
  readonly schema: PropsSchema;
  /** The prop names that `rollup` counts by. Empty: one count per bucket. */
  readonly dims: readonly string[];
  /** `track(name, props, actor, at)` with typed props. */
  track(props: T, actor: Actor, at?: Date): Promise<TrackedRow>;
}

/** The stored row of one `track`. */
export interface TrackedRow {
  id: string;
  name: string;
  tenantId: string;
  actorId: string;
  props: Record<string, unknown>;
  at: Date;
}

export type Bucket = 'hour' | 'day';

/** What one `rollup` run wrote. `from` and `to` are aligned to the bucket. */
export interface RollupResult {
  bucket: Bucket;
  from: Date;
  to: Date;
  /** The rollup rows written or updated. */
  rows: number;
}

/** A filter of `series`. `from` is included, `to` is excluded. */
export interface SeriesQuery {
  tenantId: string;
  name: string;
  bucket: Bucket;
  from: Date;
  to: Date;
  /** Only rows whose dims hold these values, for example `{ plan: 'pro' }`. */
  dims?: Record<string, unknown>;
}

export interface SeriesPoint {
  bucketStart: Date;
  count: number;
}

/** One online actor. */
export interface PresenceEntry {
  actorId: string;
  meta: Record<string, unknown>;
  lastBeatAt: Date;
  expiresAt: Date;
}

/** The actors that beat in one roster slot. */
export interface PresenceSlot {
  /** The start of the slot. */
  start: Date;
  actorIds: string[];
}

export interface Presence {
  /**
   * Marks the actor online for `ttlMs` (default `presence.slotMs`, at most `presence.maxTtlMs`).
   * Returns false when the cache keeps no values or is down.
   */
  beat(actor: Actor, meta?: Record<string, unknown>, ttlMs?: number): Promise<boolean>;
  /** The actors of the tenant whose last beat has not expired, newest beat first. */
  online(tenantId: string): Promise<PresenceEntry[]>;
  count(tenantId: string): Promise<number>;
  /**
   * The actors of each slot from the slot of `since` through the current slot, oldest first. An
   * actor counts in each slot where it beat. `since` reaches back `presence.historyMs` at most.
   */
  slots(tenantId: string, since: Date): Promise<PresenceSlot[]>;
  /** Marks the actor offline at once. */
  leave(actor: Actor): Promise<void>;
}

export type CounterWindow = 'minute' | 'hour' | 'day';

export interface CounterOptions {
  /** The tenant of the counter. Absent: a counter of the whole app. */
  tenantId?: string;
  /** For `get` and `series`: the time in the window. Default now. */
  at?: Date;
}

export interface Counters {
  /** Adds `by` (default 1) in each window of `counters.windows`. Gives the new count per window, null on a cache outage. */
  incr(name: string, opts?: CounterOptions & { by?: number }): Promise<Partial<Record<CounterWindow, number | null>>>;
  /** The count of the window that holds `at`. 0 for a missing key. */
  get(name: string, window: CounterWindow, opts?: CounterOptions): Promise<number>;
  /** The counts of the last `size` windows up to the one that holds `at`, oldest first. */
  series(name: string, window: CounterWindow, size: number, opts?: CounterOptions): Promise<SeriesPoint[]>;
}

/** The analytics service of the app (token `ANALYTICS`). */
export interface Analytics {
  /** Registers a zod schema and the rollup dims for one event name. */
  defineTrackedEvent<S extends PropsSchema>(name: string, schema: S, opts?: { dims?: string[] }): TrackedEvent<z.input<S>>;
  /** Stores one event of the actor's tenant. `at` defaults to now. */
  track(name: string, props: Record<string, unknown>, actor: Actor, at?: Date): Promise<TrackedRow>;
  /** Counts the events of `[from, to)` per tenant, name, bucket and dims, with an upsert. */
  rollup(from: Date, to: Date, bucket: Bucket, opts?: { tenantId?: string }): Promise<RollupResult>;
  /** The rollup counts of one event name per bucket, summed over the dims that match. */
  series(q: SeriesQuery): Promise<SeriesPoint[]>;
  readonly presence: Presence;
  readonly counters: Counters;
  readonly pixels: AdPixelManager;
}
