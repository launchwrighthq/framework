// Job `llm.ledger.purge`. `llmProvider` schedules it through the queue peer, so this file does not
// import `@launchwrighthq/queue`.
import { DB } from '@launchwrighthq/db';
import { CLOCK, CONFIG, z } from '@launchwrighthq/kernel';
import type { LlmConfig } from '../../config.mts';
import { DbLedger } from '../services/ledger.mts';
import type { PeerJobDef } from '../services/peers.mts';

const DAY = 86_400_000;

/** The schedule of job `llm.ledger.purge`: daily at 03:29 UTC. The scheduler leader dispatches it, so one replica runs it. */
export const LEDGER_PURGE_SCHEDULE = 'llm.ledger.purge';
export const LEDGER_PURGE_CRON = '29 3 * * *';

/** Deletes the `llm_calls` rows older than `llm.ledger.retentionDays`. */
export const ledgerPurgeJob: PeerJobDef = {
  kind: 'llm.ledger.purge',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const c = ctx.container;
    const days = c.get(CONFIG).section<LlmConfig>('llm').ledger.retentionDays;
    const deleted = await new DbLedger(c.get(DB)).purge(new Date(c.get(CLOCK).now() - days * DAY));
    ctx.log.info('llm.ledger.purge.done', { deleted, retentionDays: days });
  },
};
