import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { NOTIFY } from '../tokens.mts';

/** Reads the push receipts of sent messages and deletes the gone tokens (config `notify.receipts`). */
export const receiptsJob = job<void>({
  kind: 'notify.push_receipts',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_p, ctx) {
    await ctx.container.get(NOTIFY).readReceipts();
  },
});
