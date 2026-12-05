import { z } from '@launchwrighthq/kernel';

/**
 * Config section `cache`. `default` names the driver that the manager uses without a name.
 * `drivers.<name>` holds the config of each driver: see `redisConfig` and `memoryConfig`.
 */
export const cacheConfig = z.strictObject({
  default: z.string().default('memory'),
  drivers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  /** The shortest time between two outage warnings of one driver. */
  warnIntervalMs: z.number().int().positive().default(60_000),
});
export type CacheConfig = z.infer<typeof cacheConfig>;
