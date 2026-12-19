// Job `stats.snapshots`. The provider registers it with the `queue` package when the queue is installed.
import { type PeerJobDef, z } from '@launchwrighthq/kernel';
import { SNAPSHOTS } from '../tokens.mts';

/** Computes the due snapshots. The provider schedules it on `stats.snapshotsCron`. */
export const statsSnapshotsJob: PeerJobDef<void> = {
  kind: 'stats.snapshots',
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    const computed = await ctx.container.get(SNAPSHOTS).refresh();
    ctx.log.info('stats.snapshots.done', { computed });
  },
};
