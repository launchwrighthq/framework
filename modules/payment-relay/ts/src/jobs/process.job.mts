import { DB } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import { job, leader } from '@launchwrighthq/queue';
import { PAYMENT_RELAY } from '../tokens.mts';
export const PROCESS_LOCK = 'payment-relay.process';
export const processJob = job({
  kind: PROCESS_LOCK,
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    const lock = leader(PROCESS_LOCK, ctx.container.get(DB));
    if (!(await lock.acquire())) return;
    try {
      await ctx.container.get(PAYMENT_RELAY).process();
    } finally {
      await lock.release();
    }
  },
});
