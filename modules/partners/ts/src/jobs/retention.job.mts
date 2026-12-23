// The clean-up of the delivery log and of the browser ids. A cron schedule runs it once a day over
// all replicas, also when no process lives for a day. It clears the request and the answer of each
// attempt older than 30 days and deletes the old browser ids of visitors with no user. The attempt
// rows stay, so the Deliveries page still counts and dates every try.
import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { PARTNER_BROWSER_IDS, PARTNER_DELIVERIES } from '../services/integrations-tokens.mts';

/** The job kind and the schedule name. */
export const RETENTION_TASK = 'partners.deliveries.retention';
/** Each day at 03:40 UTC. */
export const RETENTION_CRON = '40 3 * * *';

export const retentionJob = job({
  kind: RETENTION_TASK,
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const bodies = await ctx.container.get(PARTNER_DELIVERIES).clearOldBodies();
    const guests = await ctx.container.get(PARTNER_BROWSER_IDS).clearGuests();
    ctx.log.info('partners.deliveries.retention.done', { bodies, guests });
  },
});
