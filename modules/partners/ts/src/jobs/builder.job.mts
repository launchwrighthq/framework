// The job of one landing builder run. It carries the run id alone and the run service reads the
// row, so a second job of one run, or a job of an ended run, does nothing.
import type { Db } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import { job, PermanentJobError, type QueueManager } from '@launchwrighthq/queue';
import type { LandingBuildRunRow } from '../schema.mts';
import { PARTNER_BUILDER_RUNS } from '../services/builder-runs.mts';

export const BUILDER_RUN_JOB = 'partners.builder.run';

/** A model or renderer failure ends the run as failed and does not throw; the queue retries only a failure of the database. */
export const builderRunJob = job({
  kind: BUILDER_RUN_JOB,
  schema: z.object({ runId: z.uuid() }),
  maxAttempts: 3,
  async handle({ runId }, ctx) {
    if (ctx.tenantId === null) throw new PermanentJobError(`Job ${BUILDER_RUN_JOB} for run ${runId} has no tenant.`, { context: { runId } });
    await ctx.container.get(PARTNER_BUILDER_RUNS).execute(runId, ctx.id);
  },
});

/** Queues the job of a run in the transaction of its start: one live job per run. */
export function builderDispatch(queue: () => QueueManager): (tx: Db, run: LandingBuildRunRow) => Promise<void> {
  return async (tx, run) => {
    await queue().dispatch(builderRunJob, { runId: run.id }, { tenantId: run.tenantId, tx });
  };
}
