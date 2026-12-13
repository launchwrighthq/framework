// The account fold hook of `referrals`: a merge cancels the unclaimed rewards that the merged
// account earned and adds its invite counters to the keeper, in the transaction of the merge step.
// The merged account is a tombstone, so the network also skips it as an earner from then on.
import type { AccountFoldHook, Db } from '@launchwrighthq/db';
import { InviteCounterService } from './invite-counters.mts';
import type { RewardService } from './rewards.mts';

/** The hook that the provider registers in `ACCOUNT_FOLD_HOOKS`. Order 30: after payments. Safe to run twice. */
export function referralsFoldHook(rewards: () => RewardService): AccountFoldHook<Db> {
  return {
    module: 'referrals',
    order: 30,
    refuse: async () => null,
    rank: async () => null,
    fold: async (ctx) => {
      await rewards().cancelEarner(ctx.tenantId, ctx.from, { tx: ctx.tx });
      await new InviteCounterService(ctx.tx).moveTo(ctx.tenantId, ctx.from, ctx.into);
    },
  };
}
