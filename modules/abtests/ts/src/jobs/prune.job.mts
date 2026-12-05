// Job `abtests.prune`. This file imports `@launchwrighthq/queue`, so the provider loads it only when the queue is installed.
import { CONFIG, z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import type { AbtestsConfig } from '../config.mts';
import { ABTESTS } from '../tokens.mts';

/** Deletes the exposures and actions older than `abtests.keepDays`. The provider schedules it on `abtests.pruneCron`. */
export const pruneJob = job({
  kind: 'abtests.prune',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const { keepDays } = ctx.container.get(CONFIG).section<AbtestsConfig>('abtests');
    const deleted = await ctx.container.get(ABTESTS).prune(keepDays);
    ctx.log.info('abtests.prune.done', { deleted });
  },
});
