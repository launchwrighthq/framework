// Job `userbots.sweep`: removes the sign-ins that nobody finished. `userbotsProvider` schedules it
// each hour, and the queue scheduler runs it on one server.
import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { USERBOT_SIGN_IN } from '../tokens.mts';

export const sweepJob = job({
  kind: 'userbots.sweep',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const removed = await ctx.container.get(USERBOT_SIGN_IN).sweep();
    if (removed > 0) ctx.log.info('userbots.sweep.done', { removed });
  },
});
