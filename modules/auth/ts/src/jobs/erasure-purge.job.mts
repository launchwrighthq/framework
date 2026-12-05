// Job `auth.erasure_purge`. `queue.schedule` registers it when the queue is installed, so this
// file does not import `@launchwrighthq/queue`.
import { z } from '@launchwrighthq/kernel';
import type { PeerJobDef } from '../services/peers.mts';
import { USER_DATA_SERVICE } from '../tokens.mts';

/** Hard-deletes the soft-deleted rows and the erased users past `db.softDelete.graceDays`. `authProvider` schedules it daily. */
export const erasurePurgeJob: PeerJobDef = {
  kind: 'auth.erasure_purge',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const report = await ctx.container.get(USER_DATA_SERVICE).purge();
    ctx.log.info('auth.erasure_purge.done', { ...report });
  },
};
