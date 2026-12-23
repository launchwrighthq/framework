// The approvals queue of the console: list, one request, the pending count, the kinds and the review.
import { endpoint, rbacActor } from '@launchwrighthq/api';
// The answer schemas live in console (`services/wire.mts`), so the console pages need no
// dependency on approvals.
import {
  approvalCountSchema,
  approvalKindSchema,
  approvalPageSchema,
  approvalSchema,
  type ApprovalView,
  refusing,
} from '@launchwrighthq/console';
import { pageInput } from '@launchwrighthq/db';
import { LaunchwrightError, LOGGER, z } from '@launchwrighthq/kernel';
import { type Actor, RBAC } from '@launchwrighthq/rbac';
import { summaryOf } from '../../services/approvals.mts';
import type { ApprovalRequest } from '../../services/types.mts';
import { APPROVALS } from '../../tokens.mts';

export {
  type ApprovalCountView,
  approvalCountSchema,
  type ApprovalKindView,
  approvalKindSchema,
  type ApprovalPageView,
  approvalPageSchema,
  approvalSchema,
  type ApprovalView,
} from '@launchwrighthq/console';

type RequestContext = Parameters<typeof rbacActor>[0];

const STATES = approvalSchema.shape.state.options;

function view(r: ApprovalRequest): ApprovalView {
  return {
    id: r.id,
    kind: r.kind,
    payload: r.payload,
    state: r.state,
    requestedBy: r.requestedBy,
    reviewedBy: r.reviewedBy,
    reason: r.reason,
    lastError: r.lastError,
    createdAt: r.createdAt.toISOString(),
    decidedAt: r.decidedAt === null ? null : r.decidedAt.toISOString(),
  };
}

/**
 * The `load` detail of a request for an actor who holds the review leaf of its kind, else null. A
 * payload of an older schema or a missing subject fails the `load`. The reviewer still reads the
 * request then, with `detailFailed`.
 */
async function detailOf(ctx: RequestContext, actor: Actor, request: ApprovalRequest): Promise<Pick<ApprovalView, 'detail' | 'detailFailed'>> {
  const approvals = ctx.get(APPROVALS);
  const kind = approvals.kinds().find((k) => k.kind === request.kind);
  if (kind === undefined || !(await ctx.get(RBAC).can(actor, kind.permission, request.tenantId))) return { detail: null };
  try {
    return { detail: (await approvals.load(request)) ?? null };
  } catch (err) {
    if (ctx.container.has(LOGGER)) ctx.get(LOGGER).warn('approvals.detail_failed', { id: request.id, kind: request.kind, error: summaryOf(err, 300) });
    return { detail: null, detailFailed: true };
  }
}

/** The requests of the tenant, newest first, with the count of every match. */
export const listApprovals = endpoint({
  summary: 'List approval requests',
  tags: ['console'],
  input: z.object({
    state: z.enum(STATES).optional(),
    kind: z.string().max(200).optional(),
    ...pageInput().shape,
  }),
  output: approvalPageSchema,
  permission: 'approvals.read',
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const approvals = ctx.get(APPROVALS);
    const filter = { ...(input.state ? { state: input.state } : {}), ...(input.kind ? { kinds: [input.kind] } : {}) };
    return refusing(async () => {
      const rows = await approvals.list(actor, { ...filter, limit: input.pageSize, offset: (input.page - 1) * input.pageSize });
      return { rows: rows.map(view), total: await approvals.count(actor, filter) };
    });
  },
});

/** One request, with the detail of its kind for an operator who may review that kind. */
export const getApproval = endpoint({
  summary: 'Read one approval request',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: approvalSchema,
  permission: 'approvals.read',
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    return refusing(async () => {
      const approvals = ctx.get(APPROVALS);
      const found = await approvals.get(actor, input.id);
      if (found === undefined) {
        throw new LaunchwrightError('approvals.request.not-found', `Approval request ${input.id} does not exist in this tenant.`, {
          context: { id: input.id, tenantId: actor.tenantId },
        });
      }
      return { ...view(found), ...(await detailOf(ctx, actor, found)) };
    });
  },
});

/** The badge count: pending requests of the kinds whose review leaf the actor holds. */
export const countApprovals = endpoint({
  summary: 'Count the pending approval requests the operator can review',
  tags: ['console'],
  output: approvalCountSchema,
  permission: 'approvals.read',
  async handle({ ctx }) {
    return { pending: await refusing(() => ctx.get(APPROVALS).pendingCount(rbacActor(ctx))) };
  },
});

/** The registered kinds and the review leaf of each, for the kind filter of the queue. */
export const approvalKinds = endpoint({
  summary: 'List the approval kinds',
  tags: ['console'],
  output: z.array(approvalKindSchema),
  permission: 'console.enter',
  handle({ ctx }) {
    return ctx
      .get(APPROVALS)
      .kinds()
      .map((k) => ({ kind: k.kind, permission: k.permission }));
  },
});

/**
 * Approves or rejects a request. The approvals service checks the kind leaf and writes the audit
 * row. The `input` schema of the kind parses `input` of an approval (`approvals.input.invalid`).
 * `reviewedBy` is the reviewer that the page showed: another one answers 409.
 */
export const reviewApproval = endpoint({
  summary: 'Approve or reject a request',
  tags: ['console'],
  input: z.object({
    id: z.string().uuid(),
    decision: z.enum(['approve', 'reject']),
    reason: z.string().trim().max(500).optional(),
    input: z.unknown().optional(),
    reviewedBy: z.string().max(200).nullable().optional(),
  }),
  output: approvalSchema,
  permission: 'approvals.review',
  async handle({ input, ctx }) {
    const seen = {
      ...(input.input === undefined ? {} : { input: input.input }),
      ...(input.reviewedBy === undefined ? {} : { reviewedBy: input.reviewedBy }),
    };
    const done = await refusing(() => ctx.get(APPROVALS).review(input.id, input.decision, rbacActor(ctx), input.reason || undefined, seen));
    return view(done);
  },
});
