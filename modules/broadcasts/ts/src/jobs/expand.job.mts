// Job `broadcasts.expand`: one page of the audience of one campaign. The job of the next page is
// queued in the transaction of this page, so a restart continues after the last committed page.
import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { BROADCASTS } from '../tokens.mts';

export const expandJob = job({
  kind: 'broadcasts.expand',
  schema: z.object({ campaignId: z.string().min(1), cursor: z.string().nullable() }),
  maxAttempts: 20,
  backoff: { baseMs: 10_000, maxMs: 600_000 },
  async handle({ campaignId, cursor }, ctx) {
    const outcome = await ctx.container.get(BROADCASTS).expand(campaignId, cursor);
    ctx.log.debug('broadcasts.expand.done', { campaignId, outcome });
  },
});
