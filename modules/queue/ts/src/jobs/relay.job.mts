import { CONFIG, z } from '@launchwrighthq/kernel';
import type { QueueConfig } from '../config.mts';
import { job } from '../services/job.mts';
import { leader } from '../services/leader.mts';
import { OUTBOX } from '../tokens.mts';

/** The leader lock that one relay holds while it drains the outbox. */
export const OUTBOX_LOCK = 'queue.outbox';

/**
 * Drains the outbox under leader lock `queue.outbox`: a second relay that runs at the same time
 * returns at once. The queue provider schedules it with config `queue.outbox.relayCron`. One run
 * delivers at most `queue.outbox.relayMaxBatches` batches.
 */
export const outboxRelayJob = job({
  kind: 'queue.outbox_relay',
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    const box = ctx.container.get(OUTBOX);
    const { relayMaxBatches } = ctx.container.get(CONFIG).section<QueueConfig>('queue').outbox;
    const lock = leader(OUTBOX_LOCK, box.db);
    if (!(await lock.acquire())) return;
    try {
      for (let i = 0; i < relayMaxBatches && !ctx.signal.aborted; i++) {
        if ((await box.relay()) === 0) break;
      }
    } finally {
      await lock.release();
    }
  },
});
