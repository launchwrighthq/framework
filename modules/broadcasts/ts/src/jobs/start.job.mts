// Job `broadcasts.start`: sends each scheduled campaign whose time came. `broadcastsProvider`
// schedules it on config `broadcasts.cron`.
import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { BROADCASTS } from '../tokens.mts';

export const startJob = job({
  kind: 'broadcasts.start',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const started = await ctx.container.get(BROADCASTS).startDue();
    if (started > 0) ctx.log.info('broadcasts.start.done', { started });
  },
});
