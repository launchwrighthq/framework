// The rollup job. The `queue` module registers `{ kind, schema, handle }` objects; until it is merged,
// a project calls `rollupJob.handle(payload, container)` from its own scheduler.
import { CLOCK, type Container, z } from '@launchwrighthq/kernel';
import { bucketStart } from '../services/rollups.mts';
import type { RollupResult } from '../services/types.mts';
import { ANALYTICS } from '../tokens.mts';

const BUCKET_MS = { hour: 3_600_000, day: 86_400_000 } as const;

/**
 * The payload. Without `from`, the job starts at the previous bucket, so a run every bucket
 * also completes the bucket that closed since the last run. Without `to`, it ends now.
 */
export const rollupPayload = z.object({
  bucket: z.enum(['hour', 'day']).default('hour'),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  tenantId: z.uuid().optional(),
});
export type RollupPayload = z.input<typeof rollupPayload>;

/** A job definition in the shape that the `queue` module registers. */
export interface AnalyticsJob<P, R> {
  kind: string;
  schema: z.ZodType<unknown, P>;
  handle(payload: P, container: Container, now?: Date): Promise<R>;
}

export const rollupJob: AnalyticsJob<RollupPayload, RollupResult> = {
  kind: 'analytics.rollup',
  schema: rollupPayload,
  async handle(payload, container, now = container.get(CLOCK).date()) {
    const p = rollupPayload.parse(payload);
    const to = p.to ?? now;
    const from = p.from ?? new Date(bucketStart(to, p.bucket).getTime() - BUCKET_MS[p.bucket]);
    return container.get(ANALYTICS).rollup(from, to, p.bucket, p.tenantId === undefined ? {} : { tenantId: p.tenantId });
  },
};

export default rollupJob;
