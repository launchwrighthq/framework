// Job `analytics.fold`. This file imports `@launchwrighthq/queue`, so the provider loads it only when the queue is installed.
import { DB } from '@launchwrighthq/db';
import { job } from '@launchwrighthq/queue';
import { foldPayload, moveEvents } from '../services/fold.mts';

/** Moves the events of a folded user to the kept user. The fold hook of `analytics` queues it in the merge transaction. */
export const foldJob = job({
  kind: 'analytics.fold',
  schema: foldPayload,
  async handle(payload, ctx) {
    const moved = await moveEvents(ctx.container.get(DB), payload);
    ctx.log.info('analytics.fold.done', { moved });
  },
});
