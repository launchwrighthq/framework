// Job `analytics.stats`. The provider registers it with the `queue` package when the queue is installed.
import { type PeerJobDef, z } from '@launchwrighthq/kernel';
import { STATS } from '../tokens.mts';

/** One run of every registered rollup source. The provider schedules it on `analytics.stats.cron`. */
export const statsJob: PeerJobDef<void> = {
  kind: 'analytics.stats',
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    const reports = await ctx.container.get(STATS).runAll();
    ctx.log.info('analytics.stats.done', { sources: reports.length, rows: reports.reduce((n, r) => n + r.rows, 0) });
  },
};
