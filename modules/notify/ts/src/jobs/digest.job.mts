import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { NOTIFY } from '../tokens.mts';

/** Rolls each due hourly group (user, channel, address) into one digest delivery. */
export const hourlyDigestJob = job<void>({
  kind: 'notify.digest_hourly',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_p, ctx) {
    await ctx.container.get(NOTIFY).sweep('hourly');
  },
});

/** Rolls each due daily group into one digest delivery, at the daily hour of each user's time zone. */
export const dailyDigestJob = job<void>({
  kind: 'notify.digest_daily',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_p, ctx) {
    await ctx.container.get(NOTIFY).sweep('daily');
  },
});
