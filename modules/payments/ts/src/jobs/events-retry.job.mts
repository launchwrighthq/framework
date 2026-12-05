import { DB } from '@launchwrighthq/db';
import { LOGGER, z } from '@launchwrighthq/kernel';
import { job, leader } from '@launchwrighthq/queue';
import { PAYMENTS } from '../tokens.mts';

/** The leader lock and the schedule name of the stored event retry pass. */
export const EVENTS_RETRY_LOCK = 'payments.events.retry';

/**
 * One pass of `PaymentService.retryEvents` under leader lock `payments.events.retry`: each stored
 * event that waits for its payment is applied again. The provider schedules it on config
 * `payments.events.cron` when `payments.events.store` is on.
 */
export const eventsRetryJob = job({
  kind: 'payments.events.retry',
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    const lock = leader(EVENTS_RETRY_LOCK, ctx.container.get(DB));
    if (!(await lock.acquire())) return;
    try {
      const summary = await ctx.container.get(PAYMENTS).retryEvents();
      if (ctx.container.has(LOGGER)) ctx.container.get(LOGGER).info('payments.events.retried', { ...summary });
    } finally {
      await lock.release();
    }
  },
});
