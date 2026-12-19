// The account hooks of `stats`. A person row names a subject, so a merge moves the rows of the
// folded user onto the keeper, and an erasure removes the rows of the user. Each hook calls every
// distinct driver once. A person row is an input of a count, not user content, so the user data
// hook exports nothing.
import type { AccountFoldHook, Db, UserDataHook } from '@launchwrighthq/db';
import type { StatsDriver } from '../drivers/stats/contract.mts';

/** The drivers that the sources of the app use. The engine gives them when a hook runs. */
export type StatsDriverList = () => readonly StatsDriver[];

const distinct = (drivers: StatsDriverList): StatsDriver[] => [...new Set(drivers())];

/** The hook for `ACCOUNT_FOLD_HOOKS`. Order 70: after money and ledgers. */
export function statsFoldHook(drivers: StatsDriverList): AccountFoldHook<Db> {
  return {
    module: 'stats',
    order: 70,
    refuse: async () => null,
    rank: async () => null,
    async fold(ctx) {
      for (const driver of distinct(drivers)) await driver.fold(ctx.tx, ctx.from, ctx.into);
    },
  };
}

/** The hook for `USER_DATA`. No `restore`: a run that counts the days again writes the rows from the source tables. */
export function statsUserDataHook(drivers: StatsDriverList): UserDataHook<Db> {
  return {
    module: 'stats',
    order: 70,
    async erase(ctx) {
      for (const driver of distinct(drivers)) await driver.erase(ctx.tx, ctx.userId);
    },
  };
}
