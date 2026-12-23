// The account fold hook contract. `auth` runs the hooks, and modules
// above and below `auth` register them: `payments`, `telegram` and `notify` cannot depend on `auth`
// (auth -> telegram -> payments). Each hook writes in one transaction of this module, so the
// contract lives here. `Tx` is the transaction type; `auth` names it `Db`.
import { ModuleHookRegistry } from './module-hooks.mts';

/** Where a merge came from: a user linked an identity, a verified email joined two users, or an operator. */
export type MergeOrigin = 'link' | 'email' | 'console';

/** What a `fold` gets. Every write goes through `tx`. */
export interface FoldContext<Tx = unknown> {
  tx: Tx;
  tenantId: string;
  /** The user that becomes a tombstone. */
  from: string;
  /** The user that stays. */
  into: string;
  origin: MergeOrigin;
  now: Date;
  /** The `auth_merges` row of this merge. */
  mergeId: string;
  /** The data that the client gave at the start of the link. Check it before use. */
  continuation?: Record<string, unknown>;
}

/** What `refuse` gets. It reads only. */
export interface RefuseQuery<Tx = unknown> {
  db: Tx;
  tenantId: string;
  from: string;
  into: string;
}

/** What `rank` gets. It reads only. */
export interface RankQuery<Tx = unknown> {
  db: Tx;
  tenantId: string;
  userId: string;
}

export interface AdoptVisitorContext<Tx = unknown> {
  tx: Tx;
  tenantId: string;
  visitorId: string;
  userId: string;
  now: Date;
}

export interface ForgetDeviceContext<Tx = unknown> {
  tx: Tx;
  tenantId: string;
  deviceId: string;
  userId: string;
  now: Date;
}

/**
 * The hook of one module.
 * - `module`: the module name; one hook per module.
 * - `order`: lower runs first. Money and ledgers come first (payments 10), then the rest.
 * - `refuse`: a reason code when the two users must not merge, else null. It reads only.
 * - `rank`: a keeper weight of one user, or null. The higher sum of weights keeps; a tie goes to
 *   the user that already holds the identity.
 * - `fold`: moves or merges the module's rows of `from` to `into`. It is safe to run twice.
 * - `adoptVisitor`: re-keys the rows of a visitor to the user who signed in.
 * - `forgetDevice`: drops the rows bound to a forgotten device, such as its push subscriptions.
 */
export interface AccountFoldHook<Tx = unknown> {
  module: string;
  order: number;
  refuse(q: RefuseQuery<Tx>): Promise<string | null>;
  rank(q: RankQuery<Tx>): Promise<number | null>;
  fold(ctx: FoldContext<Tx>): Promise<void>;
  adoptVisitor?(ctx: AdoptVisitorContext<Tx>): Promise<void>;
  forgetDevice?(ctx: ForgetDeviceContext<Tx>): Promise<void>;
}

/** The fold hooks of the app. The `auth` provider binds it to token `ACCOUNT_FOLD_HOOKS`. A second hook of one module throws `auth.fold.duplicate`. */
export class FoldHookRegistry<Tx = unknown> extends ModuleHookRegistry<AccountFoldHook<Tx>> {
  constructor() {
    super('auth.fold.duplicate', 'fold hook');
  }
}
