// The account fold hook of `referrals`: the person is the same after a merge, so the links, the claims
// and the friends of the closed account move to the kept one. The rewards that the closed account
// earned and did not claim are cancelled. Everything runs in the transaction of the merge step.
import type { AccountFoldHook, Db } from '@launchwrighthq/db';
import type { AccountClaims } from './account-claims.mts';
import { InviteCounterService } from './invite-counters.mts';
import type { LinkService } from './links.mts';
import { FOLD_STEP } from './network.mts';
import type { RewardService } from './rewards.mts';

/** What the hook writes through. */
export interface FoldParts {
  links: LinkService;
  claims: AccountClaims;
  rewards: RewardService;
}

/**
 * The hook that the provider registers in `ACCOUNT_FOLD_HOOKS`. Order 30: after payments. Safe to run
 * twice. The links go first: a sign-up that holds the link of the closed account commits its claim
 * before the claims move.
 */
export function referralsFoldHook(parts: () => FoldParts): AccountFoldHook<Db> {
  return {
    module: FOLD_STEP,
    order: 30,
    refuse: async () => null,
    rank: async () => null,
    fold: async ({ tx, tenantId, from, into }) => {
      if (from === into) return;
      const { links, claims, rewards } = parts();
      await links.moveOwner(tenantId, from, into, { tx });
      await claims.move(tx, { tenantId, from, into });
      await rewards.cancelEarner(tenantId, from, { tx });
      await rewards.moveSourceUser(tenantId, from, into, { tx });
      await new InviteCounterService(tx).moveTo(tenantId, from, into);
    },
  };
}
