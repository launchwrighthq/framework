// The referral rewards of the playground: reward kind `credits`, whose payout writer grants credits
// in `app.credit_grants`, and share source `credit_pack`, the credit packs that a user buys. The app
// provider registers both in `REWARD_KINDS` and `SHARE_SOURCES` of `referrals`.
import type { PayoutContext, RewardKind, ShareSource } from '@launchwrighthq/referrals';
import { creditGrants } from '@playground/db/schema/credits';

/** A stored amount of `credits` holds hundredths of a credit. A claim pays whole credits; the rest stays. */
export const CREDIT_SCALE = 2;

/** Writes one grant per reward claim. The unique claim id makes a second run write nothing. */
async function grantCredits(ctx: PayoutContext): Promise<void> {
  await ctx.tx.insert(creditGrants).values({ tenantId: ctx.tenantId, userId: ctx.userId, claimId: ctx.claimId, credits: ctx.units, createdAt: ctx.now }).onConflictDoNothing();
}

export const creditsRewardKind: RewardKind = {
  name: 'credits',
  unit: 'credit',
  scale: CREDIT_SCALE,
  display: (amount) => `${(amount / 10 ** CREDIT_SCALE).toFixed(CREDIT_SCALE)} credits`,
  payout: grantCredits,
};

/** A credit pack: the product calls `RewardService.accrue` with the credits of the pack as the base. */
export const creditPackSource: ShareSource = { name: 'credit_pack', kinds: ['credits'] };
