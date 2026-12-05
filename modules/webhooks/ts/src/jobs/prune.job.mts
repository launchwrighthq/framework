// The retention job of the delivery log. The provider schedules it on `webhooks.pruneCron`.
import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { WEBHOOKS } from '../tokens.mts';

/** The job kind and the schedule name. */
export const PRUNE_JOB = 'webhooks.prune';

/** Deletes the delivered rows older than `webhooks.retentionDays` in every tenant. */
export const pruneJob = job({
  kind: PRUNE_JOB,
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const deleted = await ctx.container.get(WEBHOOKS).prune();
    ctx.log.info('webhooks.prune.done', { deleted });
  },
});
