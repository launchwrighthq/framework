// The schema of `lab/<slug>/runs/<run id>/run.json`. The TS runner and the Python runner both
// write it, and Python mirrors it in `services/models.py`.
import { z } from '@launchwrighthq/kernel';
import { ISO_TIME_RE, SHA256_RE, variantId } from './names.mts';

/** The start time to the minute or the second, then the short or full commit. */
export const RUN_ID_RE = /^\d{8}-\d{4}(\d{2})?-[0-9a-f]{7,40}$/;
export const COMMIT_RE = /^[0-9a-f]{7,40}$/;

const runId = z.string().regex(RUN_ID_RE);

const flags = z.strictObject({
  allowNetwork: z.boolean().optional(),
  rent: z.boolean().optional(),
  maxUsd: z.number().min(0).optional(),
  concurrency: z.array(z.number().int().min(1)).min(1).optional(),
  baseline: runId.optional(),
});

const baseline = z.strictObject({
  runId,
  regressed: z.array(z.strictObject({ case: z.string().min(1), variant: variantId })),
});

const result = z.strictObject({
  /** The metrics of each variant by name. Null is a metric with no value, such as p95 of no case. */
  variants: z.record(variantId, z.record(z.string().min(1), z.number().nullable())),
  totalUsd: z.number().min(0),
  baseline: baseline.optional(),
});

export const runRecord = z
  .strictObject({
    id: runId,
    commit: z.string().regex(COMMIT_RE),
    startedAt: z.string().regex(ISO_TIME_RE),
    finishedAt: z.string().regex(ISO_TIME_RE).optional(),
    variants: z.array(variantId).min(1),
    /** The sha256 of each input file, by path in the experiment folder. */
    inputs: z.record(z.string().min(1), z.string().regex(SHA256_RE)),
    flags,
    result,
  })
  .superRefine((run, ctx) => {
    const unknown = Object.keys(run.result.variants).filter((id) => !run.variants.includes(id));
    if (unknown.length > 0) ctx.addIssue({ code: 'custom', path: ['result', 'variants'], message: `result names unknown variant ${unknown.join(', ')}` });
  });
export type RunRecord = z.infer<typeof runRecord>;
