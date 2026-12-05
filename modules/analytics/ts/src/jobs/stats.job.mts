// Job `analytics.stats`. This file imports `@launchwrighthq/queue`, so the provider loads it only when the queue is installed.
import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { STATS } from '../tokens.mts';

/** One run of every registered rollup source. The provider schedules it on `analytics.stats.cron`. */
export const statsJob = job({
  kind: 'analytics.stats',
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    const reports = await ctx.container.get(STATS).runAll();
    ctx.log.info('analytics.stats.done', { sources: reports.length, rows: reports.reduce((n, r) => n + r.rows, 0) });
  },
});
