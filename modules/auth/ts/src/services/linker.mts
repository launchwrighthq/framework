// The account linker. `plan` reads only, so a peek and a confirm share one
// answer. `claim` runs the plan: it attaches the identity, or merges the two users.
import type { Db } from '@launchwrighthq/db';
import type { HttpError } from '@launchwrighthq/http';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import type { VerifiedIdentity } from '../drivers/method/contract.mts';
import { identityLinked } from '../events.mts';
import type { AuthActivity } from './activity.mts';
import { authError } from './errors.mts';
import type { Continuation } from './continuation.mts';
import type { MergeOrigin } from './fold-hooks.mts';
import type { AccountMerger, MergeRow } from './merger.mts';
import { holdsOne, type ProviderRule } from './provider-rule.mts';
import type { UserRepository } from './users.mts';

/**
 * What a link would do.
 * - `attach`: the identity is new; the session user gets it.
 * - `nothing`: the session user holds the identity already.
 * - `fold`: another user holds it; `from` folds into `into`.
 * - `refuse`: the users cannot merge, with the reason code.
 */
export type LinkPlan =
  | { action: 'attach' }
  | { action: 'nothing' }
  | { action: 'fold'; from: string; into: string }
  | { action: 'refuse'; reason: string };

/** What a claim did. `switched`: the caller's session now belongs to the other user. */
export type LinkOutcome = { action: 'linked' | 'nothing' | 'merged' | 'switched'; userId: string; merge?: MergeRow };

export class AccountLinker {
  constructor(
    protected readonly db: Db,
    protected readonly deps: ProviderRule & { users: UserRepository; merger: AccountMerger; activity: AuthActivity; clock?: Clock },
  ) {}

  /** The plan of linking `identity` to `userId`. It reads only. */
  async plan(tenantId: string, userId: string, identity: Pick<VerifiedIdentity, 'provider' | 'subject'>): Promise<LinkPlan> {
    const held = await this.deps.users.identityOf(tenantId, identity.provider, identity.subject);
    if (held === undefined) {
      if (!holdsOne(this.deps, identity.provider)) return { action: 'attach' };
      const mine = await this.deps.users.identitiesOf(tenantId, userId);
      return mine.some((i) => i.provider === identity.provider) ? { action: 'refuse', reason: 'provider_conflict' } : { action: 'attach' };
    }
    const owner = (await this.deps.users.canonical(tenantId, held.userId))?.id ?? held.userId;
    return this.planUsers(tenantId, userId, owner);
  }

  /** The plan of joining the caller `userId` with `other`. A tie keeps `other`, the holder of the identity or the link. */
  async planUsers(tenantId: string, userId: string, other: string): Promise<LinkPlan> {
    if (other === userId) return { action: 'nothing' };
    const decision = await this.deps.merger.decide(tenantId, userId, other, other);
    return decision.action === 'refuse' ? { action: 'refuse', reason: decision.reason } : { action: 'fold', from: decision.from, into: decision.into };
  }

  /**
   * Runs the plan of `identity` for `userId`: attaches it, or merges the two users. A refusal
   * gives 409 `auth.join.refused`. An attach writes `identity.linked` and its event.
   */
  async claim(tenantId: string, userId: string, identity: VerifiedIdentity, origin: MergeOrigin, actor: string, sessionId?: string): Promise<LinkOutcome> {
    const plan = await this.plan(tenantId, userId, identity);
    if (plan.action === 'attach') {
      await this.deps.users.link(tenantId, userId, identity);
      const now = (this.deps.clock ?? systemClock).date();
      await this.db.transaction(async (tx) => {
        await this.deps.activity.record(tx, { tenantId, kind: 'identity.linked', at: now, userId, detail: { provider: identity.provider } });
        await this.deps.activity.emit(tx, identityLinked, { userId, provider: identity.provider }, tenantId);
      });
      return { action: 'linked', userId };
    }
    return this.run(tenantId, userId, plan, origin, actor, sessionId);
  }

  /** Runs a users plan of `planUsers`: nothing, or the merge. The merge keeps the caller's `sessionId`, and its fold hooks get the `continuation`. */
  async run(tenantId: string, userId: string, plan: LinkPlan, origin: MergeOrigin, actor: string, sessionId?: string, continuation?: Continuation): Promise<LinkOutcome> {
    if (plan.action === 'nothing' || plan.action === 'attach') return { action: 'nothing', userId };
    if (plan.action === 'refuse') throw linkRefused(plan.reason);
    const merge = await this.deps.merger.merge({
      tenantId,
      from: plan.from,
      into: plan.into,
      origin,
      actor,
      ...(sessionId === undefined ? {} : { sessionId }),
      ...(continuation === undefined ? {} : { continuation }),
    });
    return { action: plan.into === userId ? 'merged' : 'switched', userId: plan.into, merge };
  }
}

/** The refusal of a link: 409 `auth.join.refused` with the reason code in the message. */
export function linkRefused(reason: string): HttpError {
  return authError(409, 'auth.join.refused', `These accounts cannot be joined (${reason})`);
}
