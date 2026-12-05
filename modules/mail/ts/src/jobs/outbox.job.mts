// Job `mail.outbox`. `queue.schedule` registers it when the queue is installed, so this file does
// not import `@launchwrighthq/queue`.
import { z } from '@launchwrighthq/kernel';
import type { PeerJobDef } from '../services/peers.mts';
import { MAIL } from '../tokens.mts';

/** Sends the due rows of the mail outbox. `mailProvider` schedules it when `mail.outbox.enabled` is true. */
export const outboxJob: PeerJobDef = {
  kind: 'mail.outbox',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_p, ctx) {
    await ctx.container.get(MAIL).outbox.runDue();
  },
};
