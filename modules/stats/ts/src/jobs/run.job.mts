// Job `stats.run`. The provider registers it with the `queue` package when the queue is installed.
import { type PeerJobDef, z } from '@launchwrighthq/kernel';
import { STATS } from '../tokens.mts';

/** One run of every registered source. The provider schedules it on `stats.cron`. */
export const statsRunJob: PeerJobDef<void> = {
  kind: 'stats.run',
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    const reports = await ctx.container.get(STATS).runAll();
    ctx.log.info('stats.run.done', { sources: reports.length, rows: reports.reduce((n, r) => n + r.rows, 0) });
  },
};
