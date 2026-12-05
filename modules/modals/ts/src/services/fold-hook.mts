// The account fold hook of `modals`: a merge moves the show records of
// the folded user to the kept user, and a sign-in moves the records of the visitor to the user.
import type { AccountFoldHook } from '@launchwrighthq/auth';
import { adoptVisitorModalEvents, foldModalEvents } from './events.mts';

/** Order 70: after money and ledgers, beside the other record modules. It never refuses and never ranks. */
export const modalsFoldHook: AccountFoldHook = {
  module: 'modals',
  order: 70,
  refuse: async () => null,
  rank: async () => null,
  fold: async (ctx) => {
    await foldModalEvents(ctx.tx, ctx.tenantId, ctx.from, ctx.into);
  },
  adoptVisitor: async (ctx) => {
    await adoptVisitorModalEvents(ctx.tx, ctx.tenantId, ctx.visitorId, ctx.userId);
  },
};
