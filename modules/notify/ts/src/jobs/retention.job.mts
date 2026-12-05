import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { NOTIFY } from '../tokens.mts';

/** Deletes old sent and failed deliveries and old read inbox rows (config `notify.retention`). */
export const retentionJob = job<void>({
  kind: 'notify.retention',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_p, ctx) {
    await ctx.container.get(NOTIFY).prune();
  },
});
