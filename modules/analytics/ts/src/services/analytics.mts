// The analytics service: one object for events, rollups, presence, counters and pixels.
import type { CacheDriver } from '@launchwrighthq/cache';
import type { Db } from '@launchwrighthq/db';
import { systemClock, type z } from '@launchwrighthq/kernel';
import type { AnalyticsConfig } from '../config.mts';
import { CacheCounters } from './counters.mts';
import type { AdPixelManager } from './pixels.mts';
import { CachePresence } from './presence.mts';
import { readSeries, runRollup } from './rollups.mts';
import { Tracking } from './tracking.mts';
import type {
  Actor,
  Analytics,
  Bucket,
  Counters,
  Presence,
  PropsSchema,
  RollupResult,
  SeriesPoint,
  SeriesQuery,
  TrackedEvent,
  TrackedRow,
} from './types.mts';

export interface AnalyticsDeps {
  db: Db;
  /** The cache driver for presence and counters. */
  cache: CacheDriver;
  pixels: AdPixelManager;
  /** The time in Unix milliseconds. The provider passes `CLOCK`; the default is `systemClock`. */
  now?: () => number;
}

/** The `Analytics` of the app. The provider binds it to `ANALYTICS`. */
export class AnalyticsService implements Analytics {
  readonly presence: Presence;
  readonly counters: Counters;
  readonly pixels: AdPixelManager;
  private readonly tracking: Tracking;

  constructor(
    private readonly deps: AnalyticsDeps,
    cfg: AnalyticsConfig,
  ) {
    const now = deps.now ?? systemClock.now;
    const clock = () => new Date(now());
    this.tracking = new Tracking(deps.db, { strict: cfg.strict, maxPropsBytes: cfg.maxPropsBytes, now: clock });
    this.presence = new CachePresence(deps.cache, { ...cfg.presence, now });
    this.counters = new CacheCounters(deps.cache, { ...cfg.counters, now });
    this.pixels = deps.pixels;
  }

  defineTrackedEvent<S extends PropsSchema>(name: string, schema: S, opts?: { dims?: string[] }): TrackedEvent<z.input<S>> {
    return this.tracking.define(name, schema, opts);
  }

  track(name: string, props: Record<string, unknown>, actor: Actor, at?: Date): Promise<TrackedRow> {
    return this.tracking.track(name, props, actor, at);
  }

  rollup(from: Date, to: Date, bucket: Bucket, opts?: { tenantId?: string }): Promise<RollupResult> {
    return runRollup(this.deps.db, from, to, bucket, this.tracking.dimmed(), opts);
  }

  series(q: SeriesQuery): Promise<SeriesPoint[]> {
    return readSeries(this.deps.db, q);
  }
}
