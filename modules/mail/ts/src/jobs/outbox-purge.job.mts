// Job `mail.outbox.purge`. `mailProvider` schedules it through the queue peer, so this file does
// not import `@launchwrighthq/queue`.
import { z } from '@launchwrighthq/kernel';
import type { PeerJobDef } from '../services/peers.mts';
import { MAIL } from '../tokens.mts';

/** The schedule of job `mail.outbox.purge`: daily at 03:53 UTC. The scheduler leader dispatches it, so one replica runs it. */
export const OUTBOX_PURGE_SCHEDULE = 'mail.outbox.purge';
export const OUTBOX_PURGE_CRON = '53 3 * * *';

/** Deletes the `sent` and `failed` outbox rows older than `mail.outbox.retentionDays`. */
export const outboxPurgeJob: PeerJobDef = {
  kind: 'mail.outbox.purge',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const mail = ctx.container.get(MAIL);
    const deleted = await mail.outbox.purge();
    ctx.log.info('mail.outbox.purge.done', { deleted, retentionDays: mail.settings.outbox.retentionDays });
  },
};
