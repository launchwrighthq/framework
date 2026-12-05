// GET /v1/console/llm/calls: a page of the usage ledger with the totals of the filter.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { pageInput } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import type { CallFilter, CallRow } from '../../store/services/calls.mts';
import { LLM_CALLS } from '../../store/tokens.mts';
import { holdsGlobally } from './scope.mts';

export const callSchema = z.object({
  id: z.string(),
  startedAt: z.string(),
  task: z.string(),
  modality: z.string(),
  profile: z.string(),
  driver: z.string(),
  model: z.string(),
  chainPosition: z.number().int(),
  attempt: z.number().int(),
  status: z.string(),
  inputTokens: z.number().int().nullable(),
  outputTokens: z.number().int().nullable(),
  cacheReadTokens: z.number().int().nullable(),
  cacheWriteTokens: z.number().int().nullable(),
  thinkingTokens: z.number().int().nullable(),
  images: z.number().int(),
  audioMs: z.number().int().nullable(),
  latencyMs: z.number().int(),
  /** USD as a decimal string. Null when the model had no price. */
  costUsd: z.string().nullable(),
  promptName: z.string().nullable(),
  promptHash: z.string().nullable(),
  tenantId: z.string().nullable(),
  actor: z.string().nullable(),
  jobId: z.string().nullable(),
  httpStatus: z.number().int().nullable(),
  errorKind: z.string().nullable(),
  error: z.string().nullable(),
  stopReason: z.string().nullable(),
});
export type CallView = z.infer<typeof callSchema>;

export const callTotalsSchema = z.object({
  calls: z.number().int(),
  errors: z.number().int(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  costUsd: z.number(),
});

/** `estimated`: true when `total` is the table estimate or the count cap, not an exact count. */
export const callPageSchema = z.object({ rows: z.array(callSchema), total: z.number().int(), estimated: z.boolean(), totals: callTotalsSchema });
export type CallPageView = z.infer<typeof callPageSchema>;

function callView(r: CallRow): CallView {
  return {
    id: r.id,
    startedAt: r.startedAt.toISOString(),
    task: r.task,
    modality: r.modality,
    profile: r.profile,
    driver: r.driver,
    model: r.model,
    chainPosition: r.chainPosition,
    attempt: r.attempt,
    status: r.status,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    cacheReadTokens: r.cacheReadTokens,
    cacheWriteTokens: r.cacheWriteTokens,
    thinkingTokens: r.thinkingTokens,
    images: r.images,
    audioMs: r.audioMs,
    latencyMs: r.latencyMs,
    costUsd: r.costUsd,
    promptName: r.promptName,
    promptHash: r.promptHash,
    tenantId: r.tenantId,
    actor: r.actor,
    jobId: r.jobId,
    httpStatus: r.httpStatus,
    errorKind: r.errorKind,
    error: r.error,
    stopReason: r.stopReason,
  };
}

const text = z.string().trim().min(1).max(200).optional();

/**
 * The ledger rows, newest first. A holder of `llm.calls.read` in a global role sees every row and
 * can filter by `tenantId` (`none`: the rows without a tenant). A holder through a tenant role sees
 * the rows of its own tenant only, and `tenantId` is ignored.
 */
export const listCalls = endpoint({
  summary: 'List LLM calls',
  tags: ['console'],
  input: z.object({
    task: text,
    profile: text,
    driver: text,
    model: text,
    status: z.enum(['ok', 'error']).optional(),
    promptName: text,
    promptHash: z.string().regex(/^[0-9a-f]{12}$/).optional(),
    tenantId: z.union([z.string().uuid(), z.literal('none')]).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    ...pageInput().shape,
  }),
  output: callPageSchema,
  permission: 'llm.calls.read',
  async handle({ input, ctx }) {
    const { page, pageSize, tenantId, ...rest } = input;
    const scope: Pick<CallFilter, 'tenantId'> = (await holdsGlobally(ctx, 'llm.calls.read'))
      ? tenantId === undefined
        ? {}
        : { tenantId: tenantId === 'none' ? null : tenantId }
      : { tenantId: rbacActor(ctx).tenantId };
    const filter: CallFilter = { ...scope };
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) (filter as Record<string, unknown>)[k] = v;
    const log = ctx.get(LLM_CALLS);
    const [result, totals] = await Promise.all([log.page(filter, { page, pageSize }), log.totals(filter)]);
    return { rows: result.rows.map(callView), total: result.total, estimated: result.estimated, totals };
  },
});
