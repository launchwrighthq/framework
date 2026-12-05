// Job `analytics.snapshots`. This file imports `@launchwrighthq/queue`, so the provider loads it only when the queue is installed.
import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { SNAPSHOTS } from '../tokens.mts';

/** Computes the due snapshots. The provider schedules it on `analytics.stats.snapshotsCron`. */
export const snapshotsJob = job({
  kind: 'analytics.snapshots',
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    const computed = await ctx.container.get(SNAPSHOTS).refresh();
    ctx.log.info('analytics.snapshots.done', { computed });
  },
});
