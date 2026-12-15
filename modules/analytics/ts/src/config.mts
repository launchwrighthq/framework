import { z } from '@launchwrighthq/kernel';
import { ga4Config } from './ga4/config.mts';

const HOUR = 3_600_000;

/**
 * Config section `analytics`.
 * - `strict`: `track` refuses an event name that `defineTrackedEvent` did not register.
 * - `maxPropsBytes`: the largest props object of one event, as JSON.
 * - `cache`: the cache driver for presence, counters and pixel dedupe. Absent: the default driver.
 * - `presence.slotMs`: the length of one roster slot. `presence.maxTtlMs`: the longest beat TTL.
 *   `presence.historyMs`: how far back `presence.slots` reads.
 * - `counters.windows`: the windows that `counters.incr` counts in. `counters.keep`: how many
 *   windows of each length the cache keeps.
 * - `stats.cron`, `stats.snapshotsCron`: with the `queue` module, the provider schedules jobs
 *   `analytics.stats` and `analytics.snapshots` on these crons. Null (the default): not scheduled.
 * - `pixels.default` and `pixels.drivers.<name>`: the AdPixel drivers. `pixels.dedupeTtlMs`: how
 *   long the manager remembers an event id that a driver took.
 * - `ga4`: GA4 in the page and on the server (`ga4Config` of `./ga4/config.mts`).
 */
export const analyticsConfig = z.strictObject({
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
  stats: z
    .strictObject({
      cron: z.string().min(1).nullable().default(null),
      snapshotsCron: z.string().min(1).nullable().default(null),
    })
    .prefault({}),
  pixels: z
    .strictObject({
      default: z.string().min(1).default('fake'),
      drivers: z.record(z.string(), z.record(z.string(), z.unknown())).prefault({}),
      dedupeTtlMs: z.number().int().min(1_000).default(48 * HOUR),
    })
    .prefault({}),
  ga4: ga4Config.prefault({}),
});
export type AnalyticsConfig = z.infer<typeof analyticsConfig>;
