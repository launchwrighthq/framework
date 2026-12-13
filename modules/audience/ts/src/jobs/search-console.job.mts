// Job `audience.search-console`. The provider schedules it with the `queue` package on
// `audience.searchConsole.cron`; the scheduler runs it on one replica, the holder of the leader lock.
import { CONFIG, type PeerJobDef, z } from '@launchwrighthq/kernel';
import type { AudienceConfig } from '../config.mts';
import { SEO } from '../tokens.mts';

/**
 * Reads the last `audience.searchConsole.days` days (default 3: a console settles a day over about
 * three days) of each configured site and engine, and upserts the rows. A failed site and engine
 * is logged with its code and does not stop the others.
 */
export const searchConsoleJob: PeerJobDef<void> = {
  kind: 'audience.search-console',
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    const { days } = ctx.container.get(CONFIG).section<AudienceConfig>('audience').searchConsole;
    const report = await ctx.container.get(SEO).import({ days });
    for (const f of report.failed) ctx.log.error('audience.search-console.failed', { tenantId: f.tenantId, engine: f.engine, code: f.code, message: f.message });
    ctx.log.info('audience.search-console.done', { read: report.read, rows: report.rows, changed: report.changed, failed: report.failed.length });
  },
};
