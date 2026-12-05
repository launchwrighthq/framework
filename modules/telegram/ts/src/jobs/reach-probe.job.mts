import { DB } from '@launchwrighthq/db';
import { LOGGER, z } from '@launchwrighthq/kernel';
import { job, leader } from '@launchwrighthq/queue';
import { TELEGRAM_REACH } from '../tokens.mts';

/** The leader lock and the schedule name of the reach probe: at most one runs. */
export const REACH_PROBE_LOCK = 'telegram.reach_probe';

/** One pass of `ReachProbe.run` under leader lock `telegram.reach_probe`. Config `telegram.reach` schedules it. */
export const reachProbeJob = job({
  kind: 'telegram.reach_probe',
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    const lock = leader(REACH_PROBE_LOCK, ctx.container.get(DB));
    if (!(await lock.acquire())) return;
    try {
      const summary = await ctx.container.get(TELEGRAM_REACH).run(ctx.signal);
      if (ctx.container.has(LOGGER)) ctx.container.get(LOGGER).info('telegram.reach.done', { ...summary });
    } finally {
      await lock.release();
    }
  },
});
