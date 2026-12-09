// Job `abtests.prune`. The provider registers it with `schedule` of the `queue` package when the queue is installed.
import { CONFIG, type PeerJobDef, z } from '@launchwrighthq/kernel';
import type { AbtestsConfig } from '../config.mts';
import { ABTESTS } from '../tokens.mts';

/** Deletes the exposures and actions older than `abtests.keepDays`. The provider schedules it on `abtests.pruneCron`. */
export const pruneJob: PeerJobDef<void> = {
  kind: 'abtests.prune',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const { keepDays } = ctx.container.get(CONFIG).section<AbtestsConfig>('abtests');
    const deleted = await ctx.container.get(ABTESTS).prune(keepDays);
    ctx.log.info('abtests.prune.done', { deleted });
  },
};
