import { LOGGER, z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { TELEGRAM_MANAGED_SYNC } from '../../tokens.mts';

/** The leader lock and the schedule name of the managed bot sync: one pass runs at a time. */
export const MANAGED_SYNC_LOCK = 'telegram.managed_sync';

/** One pass of `ManagedBotSync.run`, which takes leader lock `telegram.managed_sync`. Config `telegram.managed.sync` schedules it. */
export const managedSyncJob = job({
  kind: 'telegram.managed_sync',
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    const summary = await ctx.container.get(TELEGRAM_MANAGED_SYNC).run();
    if (ctx.container.has(LOGGER)) ctx.container.get(LOGGER).info('telegram.managed.synced', { ...summary });
  },
});
