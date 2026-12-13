// The user-created hook of `referrals`: `auth` runs it in the transaction that writes a new user,
// so the claim commits or rolls back with the user.
import type { UserCreatedHook } from '@launchwrighthq/auth';
import type { ClaimService } from './claims.mts';

/** The hook that writes the claim of a new user from the referral that its visitor holds. */
export function referralsClaimHook(claims: () => ClaimService): UserCreatedHook {
  return {
    module: 'referrals',
    order: 50,
    async created(ctx) {
      await claims().claimNewUser({ tx: ctx.tx, tenantId: ctx.tenantId, userId: ctx.userId, visitorId: ctx.visitorId, place: ctx.place });
    },
  };
}
