// Job `analytics.fold`. The provider registers it with the `queue` package when the queue is installed.
import { DB } from '@launchwrighthq/db';
import type { PeerJobDef } from '@launchwrighthq/kernel';
import { type FoldPayload, foldPayload, moveEvents } from '../services/fold.mts';

/** Moves the events of a folded user to the kept user. The fold hook of `analytics` queues it in the merge transaction. */
export const foldJob: PeerJobDef<FoldPayload> = {
  kind: 'analytics.fold',
  schema: foldPayload,
  async handle(payload, ctx) {
    const moved = await moveEvents(ctx.container.get(DB), payload);
    ctx.log.info('analytics.fold.done', { moved });
  },
};
