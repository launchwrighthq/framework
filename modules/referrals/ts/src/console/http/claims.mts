// The claims of the tenant in the console: a paged list by state and search, and the operator
// moves of a claim. Release moves a held claim to pending; reject needs a reason. Each move
// writes an audit row with the claim before and after.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { DB, pageInput } from '@launchwrighthq/db';
import type { RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { CLAIM_STATES, type ClaimRow } from '../../schema.mts';
import { REFERRAL_CLAIMS } from '../../tokens.mts';
import { pageClaims } from '../services/claim-list.mts';

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());

export const claimSchema = z.object({
  id: z.string(),
  inviterId: z.string(),
  inviteeId: z.string(),
  linkToken: z.string(),
  /** The partner link of a claim through a partner link, else null. */
  partnerLinkId: z.string().nullable(),
  state: z.enum(CLAIM_STATES),
  /** The fraud signals that fired at the claim. */
  signals: z.array(z.string()),
  clickId: z.string().nullable(),
  claimedAt: z.string(),
  settledAt: z.string().nullable(),
  /** The reason of the operator who rejected the claim. */
  reason: z.string().nullable(),
});
export type ClaimView = z.infer<typeof claimSchema>;

export function claimView(c: ClaimRow): ClaimView {
  return {
    id: c.id,
    inviterId: c.inviterId,
    inviteeId: c.inviteeId,
    linkToken: c.linkToken,
    partnerLinkId: c.partnerLinkId,
    state: c.state as ClaimView['state'],
    signals: c.signals,
    clickId: c.clickId,
    claimedAt: c.claimedAt.toISOString(),
    settledAt: iso(c.settledAt),
    reason: c.reason,
  };
}

/** The claim before an operator move, for the audit row. */
const claimBefore = async (input: { id: string }, ctx: RequestContext): Promise<ClaimView> => claimView(await ctx.get(REFERRAL_CLAIMS).get(rbacActor(ctx).tenantId, input.id));

/** The claims of the tenant, newest first, by state and by a user id or a part of a link token. */
export const listClaims = endpoint({
  summary: 'List referral claims',
  tags: ['console'],
  input: z.object({
    state: z.enum(CLAIM_STATES).optional(),
    q: z.string().trim().max(200).optional(),
    ...pageInput().shape,
  }),
  output: z.object({ rows: z.array(claimSchema), total: z.number().int() }),
  permission: 'referrals.read',
  async handle({ input, ctx }) {
    const page = await pageClaims(
      ctx.get(DB),
      rbacActor(ctx).tenantId,
      { ...(input.state ? { state: input.state } : {}), ...(input.q ? { search: input.q } : {}) },
      { page: input.page, pageSize: input.pageSize },
    );
    return { rows: page.rows.map(claimView), total: page.total };
  },
});

/** Moves a held claim back to pending. Another state answers 409 `referrals.claim.transition`. */
export const releaseClaim = endpoint({
  summary: 'Release a held referral claim',
  tags: ['console'],
  input: z.object({ id: z.uuid() }),
  output: claimSchema,
  permission: 'referrals.write',
  audit: { action: 'referrals.claim.release', entity: 'referrals.claim', before: claimBefore },
  async handle({ input, ctx }) {
    return claimView(await ctx.get(REFERRAL_CLAIMS).release(rbacActor(ctx).tenantId, input.id));
  },
});

/** Rejects a pending, held or confirmed claim with a reason. A rejected claim answers 409 `referrals.claim.transition`. */
export const rejectClaim = endpoint({
  summary: 'Reject a referral claim',
  tags: ['console'],
  input: z.object({ id: z.uuid(), reason: z.string().trim().min(1).max(500) }),
  output: claimSchema,
  permission: 'referrals.write',
  audit: { action: 'referrals.claim.reject', entity: 'referrals.claim', before: claimBefore },
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    return claimView(await ctx.get(REFERRAL_CLAIMS).reject(actor.tenantId, input.id, { actorId: actor.userId, reason: input.reason }));
  },
});
