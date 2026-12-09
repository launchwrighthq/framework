// Job `modals.prune`. The provider registers it with `schedule` of the `queue` package when the queue is installed.
import { CONFIG, type PeerJobDef, z } from '@launchwrighthq/kernel';
import type { ModalsConfig } from '../config.mts';
import { MODAL_EVENTS } from '../tokens.mts';

/** Deletes the show records older than `modals.keepDays`. `modalsProvider` schedules it daily. */
export const pruneJob: PeerJobDef<void> = {
  kind: 'modals.prune',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const c = ctx.container;
    const deleted = await c.get(MODAL_EVENTS).prune(c.get(CONFIG).section<ModalsConfig>('modals').keepDays);
    ctx.log.info('modals.prune.done', { deleted });
  },
};
