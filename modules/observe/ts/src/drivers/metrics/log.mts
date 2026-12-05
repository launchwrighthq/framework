import { z } from '@launchwrighthq/kernel';
import { BufferedMetricsDriver, type Series } from '../../services/aggregate.mts';
import type { LogDriver } from '../log/contract.mts';

export const logMetricsConfig = z.strictObject({
  /** The log driver to write to. The default is the default log driver. */
  driver: z.string().min(1).optional(),
  /** Milliseconds between two timed flushes. 0 turns the timer off. */
  intervalMs: z.number().int().nonnegative().default(60_000),
});

/**
 * Writes each series as one `info` line `metric` through a log driver. The `metric` field holds
 * `type`, `name`, `tags` and the value (`value`, or `count`, `sum`, `min` and `max`).
 */
export class LogMetricsDriver extends BufferedMetricsDriver {
  constructor(
    cfg: Record<string, unknown>,
    private readonly log: LogDriver,
  ) {
    super('log', ['export'], logMetricsConfig.parse(cfg).intervalMs);
  }

  protected async send(series: Series[]): Promise<void> {
    for (const s of series) {
      const metric =
        s.type === 'histogram'
          ? { type: s.type, name: s.name, tags: s.tags, count: s.count, sum: s.sum, min: s.min, max: s.max }
          : { type: s.type, name: s.name, tags: s.tags, value: s.value };
      await this.log.write({ level: 'info', msg: 'metric', time: new Date(s.end), fields: { metric } });
    }
    await this.log.flush();
  }
}
