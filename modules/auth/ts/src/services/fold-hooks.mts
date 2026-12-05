// The merge hook contract for `Db`. The contract lives in `db`
// (`AccountFoldHook<Tx>`, token `ACCOUNT_FOLD_HOOKS`), so `payments` and `telegram` register their
// hooks without a dependency on `auth`. The merger runs the hooks in `order` when two users become
// one, the visitor service runs `adoptVisitor` at sign-in, and the device service runs `forgetDevice`.
import {
  type AccountFoldHook as BaseFoldHook,
  type AdoptVisitorContext as BaseAdoptVisitorContext,
  type Db,
  type FoldContext as BaseFoldContext,
  FoldHookRegistry as BaseFoldHookRegistry,
  type ForgetDeviceContext as BaseForgetDeviceContext,
  type RankQuery as BaseRankQuery,
  type RefuseQuery as BaseRefuseQuery,
} from '@launchwrighthq/db';
import { foldRoleGrants } from '@launchwrighthq/rbac';

export type { MergeOrigin } from '@launchwrighthq/db';

/** What a `fold` gets. Every write goes through `tx`. */
export type FoldContext = BaseFoldContext<Db>;
/** What `refuse` gets. It reads only. */
export type RefuseQuery = BaseRefuseQuery<Db>;
/** What `rank` gets. It reads only. */
export type RankQuery = BaseRankQuery<Db>;
export type AdoptVisitorContext = BaseAdoptVisitorContext<Db>;
export type ForgetDeviceContext = BaseForgetDeviceContext<Db>;
/** The hook of one module. The `AccountFoldHook` of `db` describes each member. */
export type AccountFoldHook = BaseFoldHook<Db>;

/** The fold hooks of the app. A second hook of one module throws `auth.fold.duplicate`. */
export class FoldHookRegistry extends BaseFoldHookRegistry<Db> {}

/** The fold hook of `rbac`: the role grants of both users as a union, with no duplicate. */
export const rbacFoldHook: AccountFoldHook = {
  module: 'rbac',
  order: 50,
  refuse: async () => null,
  rank: async () => null,
  fold: async (ctx) => {
    await foldRoleGrants(ctx.tx, ctx.from, ctx.into);
  },
};
