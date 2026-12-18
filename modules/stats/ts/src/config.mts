import { z } from '@launchwrighthq/kernel';

/**
 * Config section `stats`.
 * - `driver`: the storage driver of every declared rollup that names none. A custom source always
 *   uses `postgres`.
 * - `drivers.<name>`: the config of a driver. A key `driver` picks the factory, so a second entry
 *   can reuse a built-in driver under another name.
 * - `cron`, `snapshotsCron`: with the `queue` module, the provider schedules the jobs `stats.run`
 *   and `stats.snapshots` on these crons. Null schedules nothing.
 * - `maxDimValues`: a run warns in the status when one dimension has more distinct values in one
 *   hour.
 */
export const statsConfig = z.strictObject({
  driver: z.string().min(1).default('postgres'),
  drivers: z.record(z.string(), z.record(z.string(), z.unknown())).prefault({}),
  cron: z.string().min(1).nullable().default('*/5 * * * *'),
  snapshotsCron: z.string().min(1).nullable().default('* * * * *'),
  maxDimValues: z.number().int().min(1).default(1000),
});
export type StatsConfig = z.infer<typeof statsConfig>;
