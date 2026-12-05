// Job `modals.prune`. This file imports `@launchwrighthq/queue`, so the provider loads it only when the queue is installed.
import { CONFIG, z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import type { ModalsConfig } from '../config.mts';
import { MODAL_EVENTS } from '../tokens.mts';

/** Deletes the show records older than `modals.keepDays`. `modalsProvider` schedules it daily. */
export const pruneJob = job({
  kind: 'modals.prune',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const c = ctx.container;
    const deleted = await c.get(MODAL_EVENTS).prune(c.get(CONFIG).section<ModalsConfig>('modals').keepDays);
    ctx.log.info('modals.prune.done', { deleted });
  },
});
