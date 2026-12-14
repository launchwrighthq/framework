// The request queue of the partner program. The operator Requests page lists the requests of the
// kinds whose operator leaf the operator holds (open first by default), opens one with the review
// detail of its kind, and approves or rejects it. A partner withdraws its own request through a
// twin route where the kind allows it.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { CACHE } from '@launchwrighthq/cache';
import { stampTwinScope, twinEndpoints } from '@launchwrighthq/console';
import { DB, pageInput } from '@launchwrighthq/db';
import { HttpError, type RequestContext } from '@launchwrighthq/http';
import { CLOCK, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { RBAC } from '@launchwrighthq/rbac';
import { inArray } from 'drizzle-orm';
import { type PartnerOrg, scopeActor } from '../partner/services/kind.mts';
import { partners } from '../schema.mts';
import { partnerError } from '../services/errors.mts';
import { PARTNER_KIND } from '../services/partners.mts';
import { PARTNER_REQUEST_KINDS, PARTNER_REQUEST_QUEUE } from '../services/payouts-setup.mts';
import { type QueuedRequest, type RequestState, withdrawRequest } from '../services/requests.mts';
import { PARTNERS } from '../tokens.mts';

const STATES = ['pending', 'approved', 'rejected', 'cancelled'] as const;

export const requestRowSchema = z.object({
  id: z.string(),
  kind: z.string(),
  label: z.string(),
  state: z.enum(STATES),
  partner: z.object({ id: z.string(), slug: z.string(), name: z.string() }).nullable(),
  payload: z.unknown(),
  requestedBy: z.string(),
  reviewedBy: z.string().nullable(),
  reason: z.string().nullable(),
  lastError: z.string().nullable(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
});
export type RequestRowView = z.infer<typeof requestRowSchema>;

export const requestDetailSchema = requestRowSchema.extend({ detail: z.unknown() });

type PartnerRef = NonNullable<RequestRowView['partner']>;

async function partnersById(ctx: RequestContext, ids: string[]): Promise<Map<string, PartnerRef>> {
  if (ids.length === 0) return new Map();
  const rows = await ctx.get(DB).select({ id: partners.id, slug: partners.slug, name: partners.name }).from(partners).where(inArray(partners.id, ids));
  return new Map(rows.map((r) => [r.id, r]));
}

function rowView(ctx: RequestContext, r: QueuedRequest, refs: Map<string, PartnerRef>): RequestRowView {
  return {
    id: r.id,
    kind: r.kind,
    label: ctx.get(PARTNER_REQUEST_KINDS).find(r.kind)?.label ?? r.kind,
    state: r.state,
    partner: r.orgId === null ? null : (refs.get(r.orgId) ?? null),
    payload: r.payload,
    requestedBy: r.requestedBy,
    reviewedBy: r.reviewedBy,
    reason: r.reason,
    lastError: r.lastError,
    createdAt: r.createdAt.toISOString(),
    decidedAt: r.decidedAt?.toISOString() ?? null,
  };
}

/** The partner request kinds whose operator leaf the caller holds. */
async function reviewable(ctx: RequestContext): Promise<string[]> {
  const actor = rbacActor(ctx);
  const kinds = ctx.get(PARTNER_REQUEST_KINDS).list();
  const held = await Promise.all(kinds.map((k) => ctx.get(RBAC).can(actor, k.operatorLeaf, actor.tenantId)));
  return kinds.filter((_, i) => held[i]).map((k) => k.name);
}

/** A request of a kind the caller reviews, or 404. */
async function requestOf(ctx: RequestContext, id: string): Promise<QueuedRequest> {
  const found = await ctx.get(PARTNER_REQUEST_QUEUE).get(rbacActor(ctx), id);
  if (found === undefined || !(await reviewable(ctx)).includes(found.kind)) throw partnerError(404, 'partners.request.unknown', `No request ${id}.`, { id });
  return found;
}

/** Runs a queue call. A kind refusal inside an approval answers with its own status; a second open request answers 409. */
async function queueCall<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'approvals.apply.failed' && err.cause instanceof HttpError) throw err.cause;
    if (err instanceof LaunchwrightError && !(err instanceof HttpError)) {
      const status = /\.(denied|self)$/.test(err.code) ? 403 : /\.not-found$/.test(err.code) ? 404 : /\.(conflict|open)$/.test(err.code) ? 409 : /\.invalid$/.test(err.code) ? 400 : undefined;
      if (status !== undefined) throw new HttpError(status, err.code, err.message, { cause: err });
    }
    throw err;
  }
}

async function detailOf(ctx: RequestContext, r: QueuedRequest): Promise<z.infer<typeof requestDetailSchema>> {
  const refs = await partnersById(ctx, r.orgId === null ? [] : [r.orgId]);
  return { ...rowView(ctx, r, refs), detail: await ctx.get(PARTNER_REQUEST_QUEUE).load(r) };
}

async function stampOrg(ctx: RequestContext, r: QueuedRequest): Promise<void> {
  if (r.orgId !== null) await stampTwinScope(ctx.get(CACHE), PARTNER_KIND, r.orgId, ctx.get(CLOCK).now());
}

export const listRequests = endpoint({
  summary: 'List the partner requests that the operator reviews',
  tags: ['console'],
  input: z.object({ state: z.enum([...STATES, 'all']).default('pending'), kind: z.string().max(100).optional(), partner: z.string().max(64).optional(), ...pageInput().shape }),
  output: z.object({ rows: z.array(requestRowSchema), total: z.number().int() }),
  permission: 'approvals.read',
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const kinds = (await reviewable(ctx)).filter((k) => input.kind === undefined || k === input.kind);
    let orgId: string | undefined;
    if (input.partner !== undefined) {
      const p = await ctx.get(PARTNERS).bySlug(actor.tenantId, input.partner);
      if (p === null) return { rows: [], total: 0 };
      orgId = p.id;
    }
    const filter = { kinds, ...(input.state !== 'all' ? { state: input.state as RequestState } : {}), ...(orgId !== undefined ? { orgId } : {}) };
    const queue = ctx.get(PARTNER_REQUEST_QUEUE);
    const [rows, total] = await Promise.all([queue.list(actor, { ...filter, limit: input.pageSize, offset: (input.page - 1) * input.pageSize }), queue.count(actor, filter)]);
    const refs = await partnersById(ctx, [...new Set(rows.flatMap((r) => (r.orgId === null ? [] : [r.orgId])))]);
    return { rows: rows.map((r) => rowView(ctx, r, refs)), total };
  },
});

const idInput = z.object({ id: z.uuid() });

export const getRequest = endpoint({
  summary: 'One partner request with the review detail of its kind',
  tags: ['console'],
  input: idInput,
  output: requestDetailSchema,
  permission: 'approvals.read',
  async handle({ input, ctx }) {
    return detailOf(ctx, await requestOf(ctx, input.id));
  },
});

export const approveRequest = endpoint({
  summary: 'Approve a partner request; a payout takes its transaction hash',
  tags: ['console'],
  input: idInput.extend({ txHash: z.string().trim().max(200).optional(), note: z.string().trim().max(500).optional() }),
  output: requestDetailSchema,
  permission: 'approvals.review',
  async handle({ input, ctx }) {
    const req = await requestOf(ctx, input.id);
    const { id, ...given } = input;
    const done = await queueCall(() => ctx.get(PARTNER_REQUEST_QUEUE).review(id, 'approve', rbacActor(ctx), given.note || undefined, { input: given }));
    await stampOrg(ctx, req);
    return detailOf(ctx, done);
  },
});

export const rejectRequest = endpoint({
  summary: 'Reject a partner request with a reason',
  tags: ['console'],
  input: idInput.extend({ reason: z.string().trim().min(1).max(500) }),
  output: requestDetailSchema,
  permission: 'approvals.review',
  async handle({ input, ctx }) {
    const req = await requestOf(ctx, input.id);
    const done = await queueCall(() => ctx.get(PARTNER_REQUEST_QUEUE).review(input.id, 'reject', rbacActor(ctx), input.reason));
    await stampOrg(ctx, req);
    return detailOf(ctx, done);
  },
});

const twin = twinEndpoints<PartnerOrg>();

/**
 * `POST /requests/:id/withdraw` of the partner console: a partner takes back an open request of a
 * kind that allows it, with the partner leaf of that kind. An operator never withdraws for a partner.
 */
export const withdrawPartnerRequest = twin({
  id: 'requests.withdraw',
  method: 'POST',
  summary: 'Withdraw an open request of the partner',
  input: idInput,
  output: requestRowSchema,
  async handle({ ctx, scope, input }) {
    if (scope.operatorView) throw partnerError(403, 'partners.twin.read_only', 'An operator cannot withdraw a request for a partner.');
    const actor = scopeActor(scope);
    const queue = ctx.get(PARTNER_REQUEST_QUEUE);
    const req = await queue.get(actor, input.id, { org: scope.org.id });
    if (req === undefined) throw partnerError(404, 'partners.request.unknown', `No request ${input.id}.`, { id: input.id });
    const done = await queueCall(() => withdrawRequest(queue, ctx.get(PARTNER_REQUEST_KINDS), req, scope.org.id, scope.permissions, actor));
    return rowView(ctx, done, await partnersById(ctx, [scope.org.id]));
  },
});
