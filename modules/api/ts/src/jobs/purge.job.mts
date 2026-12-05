// Job `api.purge`. `apiProvider` schedules it through the queue peer, so this file does not import
// `@launchwrighthq/queue`.
import { DB } from '@launchwrighthq/db';
import { CLOCK, z } from '@launchwrighthq/kernel';
import type { PeerJobDef } from '../services/peers.mts';
import { purgeApi } from '../services/purge.mts';

/** The schedule of job `api.purge`: daily at 03:23 UTC. The scheduler leader dispatches it, so one replica runs it. */
export const API_PURGE_SCHEDULE = 'api.purge';
export const API_PURGE_CRON = '23 3 * * *';

/** Deletes the expired OAuth codes, tokens and requests and the expired idempotency records. */
export const apiPurgeJob: PeerJobDef = {
  kind: 'api.purge',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const report = await purgeApi(ctx.container.get(DB), ctx.container.get(CLOCK).date());
    ctx.log.info('api.purge.done', { ...report });
  },
};
