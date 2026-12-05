import { DB } from '@launchwrighthq/db';
import { LOGGER, z } from '@launchwrighthq/kernel';
import { job, leader } from '@launchwrighthq/queue';
import { PAYMENTS } from '../tokens.mts';

/** The leader lock and the schedule name of the reconcile pass. */
export const RECONCILE_LOCK = 'payments.reconcile';

/**
 * One reconcile pass (`PaymentService.reconcile`) under leader lock `payments.reconcile`: a second
 * run at the same time returns at once, so one replica polls the providers. The provider schedules
 * it on config `payments.reconcile.cron`.
 */
export const reconcileJob = job({
  kind: 'payments.reconcile',
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    const lock = leader(RECONCILE_LOCK, ctx.container.get(DB));
    if (!(await lock.acquire())) return;
    try {
      const summary = await ctx.container.get(PAYMENTS).reconcile();
      if (ctx.container.has(LOGGER)) ctx.container.get(LOGGER).info('payments.reconcile.done', { ...summary });
    } finally {
      await lock.release();
    }
  },
});
