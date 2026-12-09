// Job `analytics.snapshots`. The provider registers it with the `queue` package when the queue is installed.
import { type PeerJobDef, z } from '@launchwrighthq/kernel';
import { SNAPSHOTS } from '../tokens.mts';

/** Computes the due snapshots. The provider schedules it on `analytics.stats.snapshotsCron`. */
export const snapshotsJob: PeerJobDef<void> = {
  kind: 'analytics.snapshots',
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    const computed = await ctx.container.get(SNAPSHOTS).refresh();
    ctx.log.info('analytics.snapshots.done', { computed });
  },
};
