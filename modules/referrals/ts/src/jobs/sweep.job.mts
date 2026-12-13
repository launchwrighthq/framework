// Job `referrals.sweep`. The provider schedules it on `referrals.sweepCron` (every minute by
// default). The scheduler of `queue` dispatches each slot from one leader, so one replica runs it.
import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { REFERRAL_CLAIMS } from '../tokens.mts';

/** Confirms each pending claim of a user link whose qualifier now holds, inside the claim window. */
export const sweepJob = job({
  kind: 'referrals.sweep',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const confirmed = await ctx.container.get(REFERRAL_CLAIMS).sweep();
    if (confirmed > 0) ctx.log.info('referrals.sweep.done', { confirmed });
  },
});
