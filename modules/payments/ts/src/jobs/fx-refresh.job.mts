import { DB } from '@launchwrighthq/db';
import { LOGGER, z } from '@launchwrighthq/kernel';
import { job, leader } from '@launchwrighthq/queue';
import { FX } from '../tokens.mts';

/** The leader lock and the schedule name of the rate refresh. */
export const FX_REFRESH_LOCK = 'payments.fx.refresh';

/**
 * One `FxService.refresh` under leader lock `payments.fx.refresh`: a second run at the same time
 * returns at once, so one replica calls the rate sources. The provider schedules it on config
 * `payments.fx.refresh.cron` when `payments.fx.sources` names a source.
 */
export const fxRefreshJob = job({
  kind: 'payments.fx.refresh',
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    const lock = leader(FX_REFRESH_LOCK, ctx.container.get(DB));
    if (!(await lock.acquire())) return;
    try {
      const summary = await ctx.container.get(FX).refresh();
      if (ctx.container.has(LOGGER)) ctx.container.get(LOGGER).info('payments.fx.refreshed', { ...summary });
    } finally {
      await lock.release();
    }
  },
});
