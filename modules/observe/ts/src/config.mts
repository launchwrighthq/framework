import { z } from '@launchwrighthq/kernel';

const driverMap = z.record(z.string(), z.record(z.string(), z.unknown())).prefault({});

/** Config section `observe`: one driver set per kind. Each kind has its default driver. */
export const observeConfig = z.strictObject({
  logs: z
    .strictObject({
      default: z.string().min(1).default('stdout'),
      drivers: driverMap,
      /** The lowest level that a logger from LogManager.logger() writes. */
      level: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
      /** Python only: the level per stdlib logger name, which `observe.setup` applies. */
      levels: z.record(z.string(), z.enum(['debug', 'info', 'warn', 'error'])).default({}),
      /** A log budget for LogManager.logger(): at most `perKey` lines per message per window. */
      budget: z.strictObject({ perKey: z.number().int().positive(), windowMs: z.number().int().positive() }).optional(),
    })
    .prefault({}),
  metrics: z.strictObject({ default: z.string().min(1).default('none'), drivers: driverMap }).prefault({}),
  errors: z
    .strictObject({
      default: z.string().min(1).default('none'),
      drivers: driverMap,
      /** Python only: the longest wait at stop for the error records that the capture holds. */
      drainSeconds: z.number().positive().default(5),
    })
    .prefault({}),
  /**
   * The most batches that wait for a send per HTTP driver. A new batch over the cap drops the oldest
   * and adds 1 to the metric `observe_batches_dropped_total`.
   */
  maxPendingBatches: z.number().int().positive().default(10),
  /** The per-process vitals line. `intervalMs` 0 writes no line. */
  vitals: z.strictObject({ intervalMs: z.number().int().min(0).default(0) }).prefault({}),
});
export type ObserveConfig = z.infer<typeof observeConfig>;
