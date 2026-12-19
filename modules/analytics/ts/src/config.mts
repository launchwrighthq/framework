import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { ga4Config } from './ga4/config.mts';

const HOUR = 3_600_000;
const PROP = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;

/** Throws `stats.config.moved` for the keys of the rollup engine, which moved to section `stats`. */
function refuseMoved(input: unknown): unknown {
  if (input !== null && typeof input === 'object' && Object.hasOwn(input, 'stats')) {
    throw new LaunchwrightError(
      'stats.config.moved',
      'Key "analytics.stats" moved to section "stats". Rename "analytics.stats.cron" to "stats.cron" and "analytics.stats.snapshotsCron" to "stats.snapshotsCron".',
      { context: { key: 'analytics.stats', moved: { 'analytics.stats.cron': 'stats.cron', 'analytics.stats.snapshotsCron': 'stats.snapshotsCron' } } },
    );
  }
  return input;
}

/**
 * Config section `analytics`.
 * - `strict`: `track` refuses an event name that `defineTrackedEvent` did not register.
 * - `maxPropsBytes`: the largest props object of one event, as JSON.
 * - `cache`: the cache driver for presence, counters and pixel dedupe. Absent: the default driver.
 * - `presence.slotMs`: the length of one roster slot. `presence.maxTtlMs`: the longest beat TTL.
 *   `presence.historyMs`: how far back `presence.slots` reads.
 * - `counters.windows`: the windows that `counters.incr` counts in. `counters.keep`: how many
 *   windows of each length the cache keeps.
 * - `eventDims`: up to 3 prop names. The event rollup `analytics-events` counts by them, so
 *   `series` can filter by their values.
 * - `pixels.default` and `pixels.drivers.<name>`: the AdPixel drivers. `pixels.dedupeTtlMs`: how
 *   long the manager remembers an event id that a driver took.
 * - `ga4`: GA4 in the page and on the server (`ga4Config` of `./ga4/config.mts`).
 *
 * The old key `analytics.stats` throws `stats.config.moved` before the keys are checked.
 */
export const analyticsConfig = z.preprocess(refuseMoved, z.strictObject({
  strict: z.boolean().default(false),
  maxPropsBytes: z.number().int().min(256).default(16_384),
  cache: z.string().min(1).optional(),
  presence: z
    .strictObject({
      slotMs: z.number().int().min(1_000).default(60_000),
      maxTtlMs: z.number().int().min(1_000).default(300_000),
      historyMs: z.number().int().min(60_000).max(86_400_000).default(1_800_000),
    })
    .prefault({}),
  counters: z
    .strictObject({
      windows: z.array(z.enum(['minute', 'hour', 'day'])).min(1).default(['minute', 'hour', 'day']),
      keep: z.number().int().min(1).max(1_000).default(48),
    })
    .prefault({}),
  eventDims: z.array(z.string().regex(PROP)).max(3).default([]),
  pixels: z
    .strictObject({
      default: z.string().min(1).default('fake'),
      drivers: z.record(z.string(), z.record(z.string(), z.unknown())).prefault({}),
      dedupeTtlMs: z.number().int().min(1_000).default(48 * HOUR),
    })
    .prefault({}),
  ga4: ga4Config.prefault({}),
}));
export type AnalyticsConfig = z.infer<typeof analyticsConfig>;
