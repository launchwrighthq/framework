// The wire shapes of the queue page: the job and effect rows.
import { z } from '@launchwrighthq/kernel';
import { EFFECT_STATES, JOB_STATES } from './queue-rules.mts';

const at = z.string().nullable();

export const queueJobRowSchema = z.object({
  id: z.string(),
  kind: z.string(),
  state: z.enum(JOB_STATES),
  attempts: z.number().int(),
  maxAttempts: z.number().int(),
  tenantId: z.string().nullable(),
  runAt: at,
  createdAt: at,
  updatedAt: at,
  lastError: z.string().nullable(),
  cancelRequestedAt: at,
});
export type QueueJobRowView = z.infer<typeof queueJobRowSchema>;

export const queueEffectSchema = z.object({
  id: z.string(),
  /** Null for an effect of an outbox listener, or one that a producer reserved before its job. */
  jobId: z.string().nullable(),
  name: z.string(),
  key: z.string(),
  state: z.enum(EFFECT_STATES),
  policy: z.string(),
  payload: z.unknown(),
  result: z.unknown(),
  lastError: z.string().nullable(),
  calls: z.number().int(),
  checks: z.number().int(),
  nextCheckAt: at,
  holder: z.string().nullable(),
  createdAt: at,
  submittedAt: at,
  settledAt: at,
  /** `uncertain` with no check planned: the reconciler gave up, or the policy is `manual`. */
  escalated: z.boolean(),
});
export type QueueEffectView = z.infer<typeof queueEffectSchema>;

export const queueJobSchema = queueJobRowSchema.extend({
  payload: z.unknown(),
  result: z.unknown(),
  priority: z.number().int(),
  dedupeKey: z.string().nullable(),
  leaseOwner: z.string().nullable(),
  leaseUntil: at,
  leaseLosses: z.number().int(),
  pausedFrom: z.string().nullable(),
  effects: z.array(queueEffectSchema),
});
export type QueueJobView = z.infer<typeof queueJobSchema>;

/** An escalated effect with the kind and the state of its job, for the list across jobs. */
export const escalatedEffectSchema = queueEffectSchema.extend({ jobKind: z.string().nullable(), jobState: z.enum(JOB_STATES).nullable() });
export type EscalatedEffectView = z.infer<typeof escalatedEffectSchema>;

export const escalatedEffectPageSchema = z.object({ rows: z.array(escalatedEffectSchema), total: z.number().int() });
export type EscalatedEffectPageView = z.infer<typeof escalatedEffectPageSchema>;

export const queueJobPageSchema = z.object({ rows: z.array(queueJobRowSchema), total: z.number().int() });
export type QueueJobPageView = z.infer<typeof queueJobPageSchema>;

const endedSchema = z.object({ succeeded: z.number().int(), failed: z.number().int(), dead: z.number().int() });

/** The jobs that wait or run now, and the jobs that ended in the last `hours` hours and in the `hours` hours before. */
export const queueFiguresSchema = z.object({
  hours: z.number().int(),
  queued: z.number().int(),
  running: z.number().int(),
  waiting: z.number().int(),
  current: endedSchema,
  prior: endedSchema,
});
export type QueueFiguresView = z.infer<typeof queueFiguresSchema>;

/** The answer of a job action. `cancelRequested`: a running job got a cancel request and stops at its next heartbeat. */
export const queueActionSchema = z.object({ id: z.string(), state: z.enum(JOB_STATES), cancelRequested: z.boolean() });
export type QueueActionView = z.infer<typeof queueActionSchema>;

export const effectDecisionSchema = z.object({
  id: z.string(),
  state: z.enum(['confirmed', 'failed']),
  /** The jobs that waited on the effect: a waiting job is `queued` now, a paused one resumes to `queued`. */
  resumed: z.array(z.string()),
});
export type EffectDecisionView = z.infer<typeof effectDecisionSchema>;
