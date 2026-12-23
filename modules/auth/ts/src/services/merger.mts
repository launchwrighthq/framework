// The account ledger.
//
// A merge writes its `auth_merges` row first. Each fold hook then runs in its own transaction,
// with its step name added to `steps_done` in the same transaction, so a crash resumes after the
// last done step and no hook runs twice. The last step (`core`) moves the auth rows and makes
// `from` a tombstone.
import { and, desc, eq, inArray, isNull, ne, or, type SQL } from 'drizzle-orm';
import { type Db, type PageQuery, paged } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, messageOf, systemClock } from '@launchwrighthq/kernel';
import { accountMerged } from '../events.mts';
import { devices, identities, linkTokens, type MergePlan, merges, recoveryCodes, sessions, totp, trustedBrowsers, users, visitors } from '../schema/index.mts';
import type { AuthActivity } from './activity.mts';
import { authError } from './errors.mts';
import type { Continuation } from './continuation.mts';
import type { FoldContext, FoldHookRegistry, MergeOrigin } from './fold-hooks.mts';
import { holdsOne, type ProviderRule } from './provider-rule.mts';
import type { SessionService } from './sessions.mts';

export type MergeRow = typeof merges.$inferSelect;

/** The plan of a merge of two users: who keeps, the weights, or the reason of a refusal. */
export type MergeDecision =
  | { action: 'fold'; from: string; into: string; weights: Record<string, number>; hooks: string[] }
  | { action: 'refuse'; reason: string; module: string };

/** The name of the last step: the auth rows and the tombstone. */
export const CORE_STEP = 'core';

export interface MergeInput {
  tenantId: string;
  from: string;
  into: string;
  origin: MergeOrigin;
  /** The user id of the actor, or `system`. */
  actor: string;
  /** The keeper weights of `decide`, for the ledger. */
  weights?: Record<string, number>;
  /** The session of the caller. It never ends: on a shared device the other session ends. */
  sessionId?: string;
  /** The continuation of the link, for the fold hooks. */
  continuation?: Continuation;
}

export class AccountMerger {
  constructor(
    protected readonly db: Db,
    protected readonly deps: ProviderRule & { hooks: FoldHookRegistry; sessions: SessionService; activity: AuthActivity; clock?: Clock },
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /**
   * Reads only. Refuses when a hook refuses, or when both users hold one provider with two
   * subjects, `onePerProvider` is on and `many` does not name it. Else the keeper is the user with the higher sum of `rank`
   * weights; a tie keeps `tieKeeper`.
   */
  async decide(tenantId: string, a: string, b: string, tieKeeper: string): Promise<MergeDecision> {
    if (a === b) throw authError(400, 'auth.merge.self', 'A user cannot merge with itself');
    if (this.deps.onePerProvider) {
      const rows = await this.db
        .select({ userId: identities.userId, provider: identities.provider })
        .from(identities)
        .where(and(eq(identities.tenantId, tenantId), inArray(identities.userId, [a, b])));
      const ofA = new Set(rows.filter((r) => r.userId === a).map((r) => r.provider));
      const shared = rows.find((r) => r.userId === b && ofA.has(r.provider) && r.provider !== 'password' && holdsOne(this.deps, r.provider));
      if (shared !== undefined) return { action: 'refuse', reason: 'provider_conflict', module: 'auth' };
    }
    const hooks = this.deps.hooks.list();
    for (const hook of hooks) {
      const reason = await hook.refuse({ db: this.db, tenantId, from: a, into: b });
      if (reason !== null) return { action: 'refuse', reason, module: hook.module };
    }
    const weights: Record<string, number> = { [a]: 0, [b]: 0 };
    for (const hook of hooks) {
      for (const userId of [a, b]) weights[userId] = (weights[userId] ?? 0) + ((await hook.rank({ db: this.db, tenantId, userId })) ?? 0);
    }
    const other = tieKeeper === a ? b : a;
    const into = (weights[other] ?? 0) > (weights[tieKeeper] ?? 0) ? other : tieKeeper;
    return { action: 'fold', from: into === a ? b : a, into, weights, hooks: hooks.map((h) => h.module) };
  }

  /**
   * Merges `from` into `into`: writes the ledger row, runs each fold hook, then the core step.
   * Refuses a user that is not `active` or `blocked` (409 `auth.merge.state`), and a user with a
   * running merge (409 `auth.merge.running`). A failed step marks the row `failed` and throws
   * `auth.merge.step`; `resume(id)` runs the rest.
   */
  async merge(input: MergeInput): Promise<MergeRow> {
    const { tenantId, from, into } = input;
    if (from === into) throw authError(400, 'auth.merge.self', 'A user cannot merge with itself');
    const found = await this.db
      .select({ id: users.id, status: users.status })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), inArray(users.id, [from, into])));
    if (found.length !== 2) throw authError(404, 'auth.user.unknown', 'The user does not exist');
    if (found.some((u) => u.status === 'merged')) throw authError(409, 'auth.merge.state', 'A merged user cannot merge again');
    const running = await this.db
      .select({ id: merges.id })
      .from(merges)
      .where(and(eq(merges.tenantId, tenantId), ne(merges.state, 'done'), or(inArray(merges.fromUserId, [from, into]), inArray(merges.intoUserId, [from, into]))))
      .limit(1);
    if (running.length > 0) throw authError(409, 'auth.merge.running', `Merge ${running[0]?.id} of these users is not done. Resume it first`);
    const plan: MergePlan = {
      hooks: this.deps.hooks.list().map((h) => h.module),
      weights: input.weights ?? {},
      ...(input.sessionId === undefined ? {} : { keepSessionId: input.sessionId }),
      ...(input.continuation === undefined ? {} : { continuation: input.continuation }),
    };
    const [row] = await this.db
      .insert(merges)
      .values({ tenantId, fromUserId: from, intoUserId: into, origin: input.origin, actor: input.actor, plan, state: 'running', stepsDone: [], startedAt: this.now() })
      .returning();
    return this.run(row as MergeRow);
  }

  /** Runs the steps of a merge that are not done. A done merge is given back as it is. */
  async resume(tenantId: string, id: string): Promise<MergeRow> {
    const row = await this.get(tenantId, id);
    if (row === undefined) throw authError(404, 'auth.merge.unknown', 'The merge does not exist');
    if (row.state === 'done') return row;
    await this.db.update(merges).set({ state: 'running', error: null }).where(eq(merges.id, id));
    return this.run({ ...row, state: 'running', error: null });
  }

  protected async run(row: MergeRow): Promise<MergeRow> {
    const done = new Set(row.stepsDone);
    const { continuation } = row.plan;
    const base: Omit<FoldContext, 'tx' | 'now'> = {
      tenantId: row.tenantId,
      from: row.fromUserId,
      into: row.intoUserId,
      origin: row.origin as MergeOrigin,
      mergeId: row.id,
      ...(continuation === undefined ? {} : { continuation }),
    };
    for (const hook of this.deps.hooks.list()) {
      if (done.has(hook.module)) continue;
      await this.step(row, hook.module, (tx) => hook.fold({ ...base, tx, now: this.now() }));
      done.add(hook.module);
    }
    if (!done.has(CORE_STEP)) await this.step(row, CORE_STEP, (tx) => this.core(tx, row));
    const final = await this.get(row.tenantId, row.id);
    return final as MergeRow;
  }

  /** One step in one transaction: the work, then its name in `steps_done`. A failure marks the row. */
  protected async step(row: MergeRow, name: string, work: (tx: Db) => Promise<void>): Promise<void> {
    try {
      await this.db.transaction(async (tx) => {
        await work(tx);
        const [current] = await tx.select({ stepsDone: merges.stepsDone }).from(merges).where(eq(merges.id, row.id)).for('update');
        await tx
          .update(merges)
          .set({ stepsDone: [...(current?.stepsDone ?? []), name] })
          .where(eq(merges.id, row.id));
      });
    } catch (cause) {
      await this.db
        .update(merges)
        .set({ state: 'failed', error: `${name}: ${messageOf(cause)}`.slice(0, 1000) })
        .where(eq(merges.id, row.id));
      throw new LaunchwrightError('auth.merge.step', `Step "${name}" of merge ${row.id} failed. Resume the merge after the cause is fixed`, {
        cause,
        context: { mergeId: row.id, step: name },
      });
    }
  }

  /**
   * The auth rows of `from` move to `into`: identities (the keeper wins per provider when
   * `onePerProvider` is on, except a provider of `many`), devices (the keeper wins per device key), live sessions with their
   * tokens, trusted browsers, visitors and live link tokens. The keeper's TOTP stays. `from`
   * becomes a `merged` tombstone with `merged_into_id`, and its email moves to a keeper without one.
   */
  protected async core(tx: Db, row: MergeRow): Promise<void> {
    const { tenantId, fromUserId: from, intoUserId: into } = row;
    const now = this.now();
    if (this.deps.onePerProvider) {
      const kept = await tx.select({ provider: identities.provider }).from(identities).where(eq(identities.userId, into));
      const providers = kept.map((k) => k.provider).filter((p) => holdsOne(this.deps, p));
      if (providers.length > 0) await tx.delete(identities).where(and(eq(identities.userId, from), inArray(identities.provider, providers)));
    }
    await tx.update(identities).set({ userId: into }).where(eq(identities.userId, from));

    const keptDevices = await tx.select({ id: devices.id, deviceKey: devices.deviceKey }).from(devices).where(and(eq(devices.tenantId, tenantId), eq(devices.userId, into)));
    const byKey = new Map(keptDevices.map((d) => [d.deviceKey, d.id]));
    const moving = await tx.select({ id: devices.id, deviceKey: devices.deviceKey }).from(devices).where(and(eq(devices.tenantId, tenantId), eq(devices.userId, from)));
    for (const d of moving) {
      const keeper = byKey.get(d.deviceKey);
      if (keeper === undefined) {
        await tx.update(devices).set({ userId: into }).where(eq(devices.id, d.id));
        continue;
      }
      await tx.update(sessions).set({ deviceId: keeper }).where(eq(sessions.deviceId, d.id));
      await tx.update(trustedBrowsers).set({ deviceId: keeper }).where(eq(trustedBrowsers.deviceId, d.id));
      await tx.delete(devices).where(eq(devices.id, d.id));
    }

    const moved = await tx
      .update(sessions)
      .set({ userId: into })
      .where(and(eq(sessions.userId, from), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id, deviceId: sessions.deviceId, lastSeenAt: sessions.lastSeenAt });
    // One live session per user and device. On a shared device the caller's session wins, else the moved one.
    const keepId = row.plan.keepSessionId;
    const callerDevice = await this.deviceOf(tx, keepId);
    for (const s of moved) {
      if (s.deviceId === null) continue;
      const winner = keepId !== undefined && callerDevice === s.deviceId ? keepId : s.id;
      const others = and(eq(sessions.userId, into), eq(sessions.deviceId, s.deviceId), eq(sessions.kind, 'user'), ne(sessions.id, winner)) as SQL;
      await this.deps.sessions.endWhere(tx, others, 'replaced');
    }
    await tx.update(trustedBrowsers).set({ userId: into }).where(eq(trustedBrowsers.userId, from));
    await tx
      .update(visitors)
      .set({ userId: into })
      .where(and(eq(visitors.tenantId, tenantId), eq(visitors.userId, from)));
    await tx
      .update(linkTokens)
      .set({ userId: into })
      .where(and(eq(linkTokens.tenantId, tenantId), eq(linkTokens.userId, from), isNull(linkTokens.consumedAt)));
    await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, from));
    await tx.delete(totp).where(eq(totp.userId, from));

    const [fromUser] = await tx.select({ email: users.email }).from(users).where(eq(users.id, from));
    const [intoUser] = await tx.select({ email: users.email }).from(users).where(eq(users.id, into));
    await tx.update(users).set({ status: 'merged', mergedIntoId: into, email: null }).where(eq(users.id, from));
    if (intoUser?.email === null && fromUser?.email != null) await tx.update(users).set({ email: fromUser.email }).where(eq(users.id, into));

    await this.deps.activity.record(tx, { tenantId, kind: 'merged', at: now, userId: into, detail: { mergeId: row.id, origin: row.origin } });
    await this.deps.activity.emit(tx, accountMerged, { fromUserId: from, intoUserId: into, mergeId: row.id }, tenantId);
    const plan: MergePlan = { ...row.plan };
    delete plan.continuation;
    await tx.update(merges).set({ state: 'done', finishedAt: now, plan }).where(eq(merges.id, row.id));
  }

  /** The device of a live session, or undefined. */
  protected async deviceOf(tx: Db, sessionId: string | undefined): Promise<string | undefined> {
    if (sessionId === undefined) return undefined;
    const [found] = await tx
      .select({ deviceId: sessions.deviceId })
      .from(sessions)
      .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
    return found?.deviceId ?? undefined;
  }

  get(tenantId: string, id: string): Promise<MergeRow | undefined> {
    return this.db
      .select()
      .from(merges)
      .where(and(eq(merges.tenantId, tenantId), eq(merges.id, id)))
      .limit(1)
      .then((r) => r[0]);
  }

  /** One page of the merges of a tenant, newest first. `userId` narrows to the merges that touched the user. */
  list(tenantId: string, query: Partial<PageQuery> & { userId?: string }): Promise<MergeRow[]> {
    const touched = query.userId === undefined ? undefined : or(eq(merges.fromUserId, query.userId), eq(merges.intoUserId, query.userId));
    return paged(
      this.db
        .select()
        .from(merges)
        .where(and(eq(merges.tenantId, tenantId), touched))
        .orderBy(desc(merges.startedAt), desc(merges.id)),
      query,
    );
  }
}
