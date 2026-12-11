import { type PeerJobDef, z } from '@launchwrighthq/kernel';
import { RETENTION } from '../tokens.mts';

/**
 * Applies every retention policy once, under leader lock `abuse.retention`. `abuseProvider`
 * schedules it on `abuse.retention.cron` (default `17 3 * * *`, 03:17 UTC). `schedule()` of the
 * optional peer `queue` registers it, so this file holds a plain definition.
 */
export const retentionJob: PeerJobDef<void> = {
  kind: 'abuse.retention',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const report = await ctx.container.get(RETENTION).runExclusive({ signal: ctx.signal });
    ctx.log.info('abuse.retention.done', { ran: report.ran, policies: report.policies.length, deleted: report.policies.reduce((n, p) => n + p.deleted, 0) });
  },
};
