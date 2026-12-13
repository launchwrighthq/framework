import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { mailPullFrom } from '../services/inbound-from.mts';

/**
 * Pulls the unread alert mail of `opsStatus.mail.inbox` and routes each one. A schedule runs it
 * every minute on one replica, so two replicas never read one mailbox at once.
 */
export const statusMailPullJob = job({
  kind: 'ops.status.mail_pull',
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    await mailPullFrom(ctx.container)?.run();
  },
});
