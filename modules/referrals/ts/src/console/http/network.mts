// The network of one user in the console: the rate in force, the people and the earnings of each
// level down to the configured depth, the reward balances, and the claim that brought the user in.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { CLAIM_STATES, type ClaimState } from '../../schema.mts';
import { REFERRAL_CLAIMS, REFERRAL_NETWORK, REFERRAL_RATES, REWARD_READER } from '../../tokens.mts';

const amount = z.number().int();

export const networkSchema = z.object({
  userId: z.string(),
  invitedBy: z.object({ claimId: z.string(), inviterId: z.string(), state: z.enum(CLAIM_STATES), claimedAt: z.string() }).nullable(),
  levels: z.array(
    z.object({
      depth: z.number().int(),
      /** The rate in force for the level, in basis points. */
      rate: z.number().int(),
      /** The people at this level. */
      people: z.number().int(),
      /** Of them, the people whose claim is not confirmed yet. */
      pending: z.number().int(),
      /** What the user earned from this level that no refund or merge took back, by reward kind, in the unit of the kind. */
      earned: z.record(z.string(), amount),
    }),
  ),
  /** The folded balance of each reward kind. */
  totals: z.array(z.object({ kind: z.string(), earned: amount, claimed: amount, cancelled: amount, held: amount, toClaim: amount, display: z.string() })),
});
export type UserNetworkView = z.infer<typeof networkSchema>;

/** The network of a user of the tenant. A user with no claim and no reward gets levels of zero. */
export const readNetwork = endpoint({
  summary: 'Read the referral network of a user',
  tags: ['console'],
  input: z.object({ userId: z.uuid() }),
  output: networkSchema,
  permission: 'referrals.read',
  async handle({ input, ctx }) {
    const { tenantId } = rbacActor(ctx);
    const userId = input.userId.toLowerCase();
    const reader = ctx.get(REWARD_READER);
    const [rates, levels, earned, balances, claim] = await Promise.all([
      ctx.get(REFERRAL_RATES).at(tenantId, ctx.get(CLOCK).date()),
      ctx.get(REFERRAL_NETWORK).levels(tenantId, userId),
      reader.byLevel(tenantId, userId),
      reader.balances(tenantId, userId),
      ctx.get(REFERRAL_CLAIMS).ofInvitee(tenantId, userId),
    ]);
    return {
      userId,
      invitedBy: claim === undefined ? null : { claimId: claim.id, inviterId: claim.inviterId, state: claim.state as ClaimState, claimedAt: claim.claimedAt.toISOString() },
      levels: rates.map((rate, i) => {
        const level = levels.find((l) => l.depth === i + 1);
        return { depth: i + 1, rate, people: level?.count ?? 0, pending: level?.pending ?? 0, earned: earned.get(i + 1) ?? {} };
      }),
      totals: balances.map((b) => ({ kind: b.kind, earned: b.earned, claimed: b.claimed, cancelled: b.cancelled, held: b.held, toClaim: b.toClaim, display: b.display })),
    };
  },
});
