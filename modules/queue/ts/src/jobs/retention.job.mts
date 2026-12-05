import { DB } from '@launchwrighthq/db';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { pruneInbound } from '../services/inbound.mts';
import { job } from '../services/job.mts';
import { OUTBOX, QUEUE } from '../tokens.mts';

/**
 * Deletes old rows: `confirmed` and `failed` effects with their terminal job (never an `uncertain`
 * one), terminal jobs (contracts/jobs/states.json, `deadLetter` rule), delivered or dead outbox
 * events, and inbound ids. The ages come from config `queue.retention`.
 */
export const retentionJob = job({
  kind: 'queue.retention',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const q = ctx.container.get(QUEUE);
    const r = q.settings.retention;
    const now = ctx.container.get(CLOCK).now();
    const driver = q.driver();
    const effects = (await driver.effects?.prune(new Date(now - r.effectsDays * 86_400_000), { chunk: r.chunk })) ?? 0;
    const jobs = (await driver.prune?.(new Date(now - r.jobsMs), r.chunk)) ?? 0;
    const events = await ctx.container.get(OUTBOX).prune(new Date(now - r.outboxMs), { chunk: r.chunk });
    const ids = await pruneInbound(ctx.container.get(DB), new Date(now - r.inboundMs), r.chunk);
    ctx.log.info('queue.retention.pruned', { jobs, effects, events, inbound: ids });
  },
});
