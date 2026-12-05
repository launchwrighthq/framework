// Job `broadcasts.resume`: the repair pass. It queues a lost page job or a lost row again and marks a
// finished campaign `done`. `broadcastsProvider` schedules it on config `broadcasts.cron`.
import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { BROADCASTS } from '../tokens.mts';

export const resumeJob = job({
  kind: 'broadcasts.resume',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const repaired = await ctx.container.get(BROADCASTS).repair();
    if (repaired.pages + repaired.rows + repaired.done > 0) ctx.log.info('broadcasts.resume.done', repaired);
  },
});
