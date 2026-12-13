// Job `audience.snapshots`. The provider schedules it with the `queue` package when the queue is
// installed; the scheduler runs it on one replica, the holder of the leader lock.
import { type PeerJobDef, z } from '@launchwrighthq/kernel';
import { AUDIENCE } from '../tokens.mts';

/** Computes the due snapshots of devices, reach and languages. The provider schedules it on `audience.snapshotsCron`. */
export const snapshotsJob: PeerJobDef<void> = {
  kind: 'audience.snapshots',
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    const computed = await ctx.container.get(AUDIENCE).refreshSnapshots();
    ctx.log.info('audience.snapshots.done', { computed });
  },
};
