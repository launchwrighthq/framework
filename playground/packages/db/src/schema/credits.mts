import { col, table, uniqueIndex } from '@launchwrighthq/db';
import { uuid } from 'drizzle-orm/pg-core';

/**
 * Product table `credit_grants` (module `app`): the credits that the payout writer of reward kind
 * `credits` gives a user. One row per reward claim, so a replayed claim grants nothing twice.
 */
export const creditGrants = table(
  'app',
  'credit_grants',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    userId: uuid().notNull(),
    /** The reward claim row of `referrals.reward_claims` that paid the credits. */
    claimId: uuid().notNull(),
    credits: col.integer(),
    createdAt: col.createdAt(),
  },
  (t) => [uniqueIndex('app_credit_grants_claim_unique').on(t.claimId)],
);
