// The analytics service: one object for events, series, presence, counters and pixels.
import type { CacheDriver } from '@launchwrighthq/cache';
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError, systemClock, type z } from '@launchwrighthq/kernel';
import type { StatsEngine } from '@launchwrighthq/stats';
import type { AnalyticsConfig } from '../config.mts';
import { CacheCounters } from './counters.mts';
import { eventSeries } from './event-rollup.mts';
import type { AdPixelManager } from './pixels.mts';
import { CachePresence } from './presence.mts';
import { Tracking } from './tracking.mts';
import type { Actor, Analytics, Counters, Presence, PropsSchema, SeriesPoint, SeriesQuery, TrackedEvent, TrackedRow } from './types.mts';

export interface AnalyticsDeps {
  db: Db;
  /** The cache driver for presence and counters. */
  cache: CacheDriver;
  pixels: AdPixelManager;
  /** The time in Unix milliseconds. The provider passes `CLOCK`; the default is `systemClock`. */
  now?: () => number;
  /** The engine that holds the event rollup `analytics-events`, for `series`. */
  stats?: StatsEngine;
}

/** The `Analytics` of the app. The provider binds it to `ANALYTICS`. */
export class AnalyticsService implements Analytics {
  readonly presence: Presence;
  readonly counters: Counters;
  readonly pixels: AdPixelManager;
  private readonly tracking: Tracking;
  private readonly eventDims: readonly string[];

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
    this.eventDims = cfg.eventDims;
  }

  defineTrackedEvent<S extends PropsSchema>(name: string, schema: S, opts?: { dims?: string[] }): TrackedEvent<z.input<S>> {
    return this.tracking.define(name, schema, opts);
  }

  track(name: string, props: Record<string, unknown>, actor: Actor, at?: Date): Promise<TrackedRow> {
    return this.tracking.track(name, props, actor, at);
  }

  /** Throws `analytics.series.stats` when the service has no stats engine. */
  async series(q: SeriesQuery): Promise<SeriesPoint[]> {
    if (this.deps.stats === undefined) {
      throw new LaunchwrightError('analytics.series.stats', 'series() reads the event rollup of the stats module. Add the stats module to the app.', { context: { name: q.name } });
    }
    return eventSeries(this.deps.stats, q, this.eventDims);
  }
}
