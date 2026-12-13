import { CLOCK, CONFIG, z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import type { OpsStatusConfig } from '../config.mts';
import { OPS_STATUS_EVENTS } from '../tokens.mts';

const DAY_MS = 86_400_000;

/** Deletes the `ops_status_event` rows older than `opsStatus.retentionDays`. A daily schedule runs it on one replica. */
export const statusRetentionJob = job({
  kind: 'ops.status.retention',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const { retentionDays } = ctx.container.get(CONFIG).section<OpsStatusConfig>('opsStatus');
    const before = new Date(ctx.container.get(CLOCK).now() - retentionDays * DAY_MS);
    const deleted = await ctx.container.get(OPS_STATUS_EVENTS).prune(before);
    ctx.log.info('ops.status.retention.pruned', { deleted, before: before.toISOString() });
  },
});
