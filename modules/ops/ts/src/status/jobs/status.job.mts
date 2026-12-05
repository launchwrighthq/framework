import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { OPS_STATUS_APP } from '../tokens.mts';

/** One run of the status app. The `opsStatus` provider schedules it on `opsStatus.cron`. */
export const statusAppJob = job({
  kind: 'ops.status_app',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    await ctx.container.get(OPS_STATUS_APP).run();
  },
});
