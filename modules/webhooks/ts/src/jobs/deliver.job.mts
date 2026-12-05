// The job of one delivery attempt. `WebhookService` dispatches it; each retry is a new job.
import { z } from '@launchwrighthq/kernel';
import { job, PermanentJobError } from '@launchwrighthq/queue';
import { WEBHOOKS } from '../tokens.mts';

/** The job kind. */
export const DELIVER_JOB = 'webhooks.deliver';

/**
 * Runs attempt `attempt` of delivery `deliveryId`. The webhook retry rules (`Retry-After`, the
 * backoff of `webhooks.backoff`, `webhooks.maxAttempts`) are in the service: a failed HTTP attempt
 * does not throw, it schedules the next job with `runAt`. So the job needs the `delay` capability.
 * The queue retries the job itself only when the service throws, for example when the database
 * does not answer.
 */
export const deliverJob = job({
  kind: DELIVER_JOB,
  schema: z.object({ deliveryId: z.string().uuid(), attempt: z.number().int().min(1) }),
  maxAttempts: 5,
  needs: ['delay'],
  async handle({ deliveryId, attempt }, ctx) {
    if (ctx.tenantId === null) {
      throw new PermanentJobError(`Job ${DELIVER_JOB} for delivery ${deliveryId} has no tenant.`, { context: { deliveryId } });
    }
    await ctx.container.get(WEBHOOKS).deliver(ctx.tenantId, deliveryId, attempt);
  },
});
