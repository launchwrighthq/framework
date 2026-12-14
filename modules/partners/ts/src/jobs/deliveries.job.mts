// The job of one delivery attempt. The fact hook, a resend and reconcile queue it; each retry is a
// new job with `runAt`. The job carries the delivery id alone and the attempt reads the row, so a
// job of a delivery that is closed, not due or held by another worker sends nothing.
import { z } from '@launchwrighthq/kernel';
import { job, PermanentJobError, type QueueManager } from '@launchwrighthq/queue';
import type { DeliveryQueue } from '../services/integrations-tokens.mts';
import { PARTNER_DELIVERIES } from '../services/integrations-tokens.mts';

export const DELIVER_JOB = 'partners.deliver';

/**
 * A failed HTTP attempt does not throw: the service writes it and queues the next job. The queue
 * retries the job itself only when the service throws, such as when the database does not answer.
 */
export const deliverJob = job({
  kind: DELIVER_JOB,
  schema: z.object({ deliveryId: z.uuid() }),
  maxAttempts: 5,
  needs: ['delay'],
  async handle({ deliveryId }, ctx) {
    if (ctx.tenantId === null) throw new PermanentJobError(`Job ${DELIVER_JOB} for delivery ${deliveryId} has no tenant.`, { context: { deliveryId } });
    await ctx.container.get(PARTNER_DELIVERIES).attempt(deliveryId);
  },
});

/** The delivery queue on the jobs of `queue`: one tenant job per delivery, in the transaction when given. */
export function jobQueue(queue: () => QueueManager): DeliveryQueue {
  return {
    async enqueue(jobs, tx) {
      if (jobs.length === 0) return;
      const items = jobs.map((j) => ({ payload: { deliveryId: j.deliveryId }, tenantId: j.tenantId, ...(j.runAt !== undefined ? { runAt: j.runAt } : {}) }));
      await queue().dispatchMany(deliverJob, items, tx === undefined ? {} : { tx });
    },
  };
}
