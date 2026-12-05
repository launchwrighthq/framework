import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { NOTIFY } from '../tokens.mts';

/**
 * Sends one delivery row. `seq` is the row's job number: a job whose `seq` is not the row's
 * current one is stale and does nothing. The channel result decides the next step, so the job
 * itself fails only for a database error.
 */
export const deliverJob = job({
  kind: 'notify.deliver',
  schema: z.object({ deliveryId: z.string().min(1), seq: z.number().int().min(0) }),
  maxAttempts: 10,
  async handle({ deliveryId, seq }, ctx) {
    await ctx.container.get(NOTIFY).deliver(deliveryId, seq);
  },
});
