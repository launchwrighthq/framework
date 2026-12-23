// The goal evaluator: for one user of a partner, each live goal whose condition holds writes the
// fact `goal.<number>` and locks the goal, in one transaction. The fact hooks run it, the hooks of
// `auth` and `payments` run it, and a sweep catches the users whose facts changed since a time.
import { asTenant, type Db } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { and, eq, gte, isNotNull, isNull, like, sql } from 'drizzle-orm';
import { facts, type GoalRow, goals, partners } from '../schema.mts';
import { type FactService, attributionOf } from './facts.mts';
import { goalKind } from './facts-kinds.mts';
import type { GoalService } from './goals.mts';
import type { ContentTarget, GoalCondition } from './registries.mts';

/** The goal sweep: an interval task of `queue` under the leader lock of its name. */
export const GOAL_SWEEP_TASK = 'partners.goals';
export const GOAL_SWEEP_EVERY_MS = 60_000;
/** The sweep reads the facts of the last ten minutes, so a missed run leaves no user behind. */
export const GOAL_SWEEP_LOOKBACK_MS = 600_000;

export interface GoalSubject {
  tenantId: string;
  partnerId: string;
  userId: string;
  linkId: string | null;
}

export interface EvaluatorDeps {
  goals: GoalService;
  facts: FactService;
  conditions: NamedRegistry<GoalCondition>;
  targets: NamedRegistry<ContentTarget>;
  /** Confirms the pending claim of a user who met a goal, in the transaction of the goal fact. */
  confirm?: (tx: Db, tenantId: string, userId: string) => Promise<void>;
  clock?: Clock;
}

export class GoalEvaluator {
  constructor(
    protected readonly db: Db,
    protected readonly deps: EvaluatorDeps,
  ) {}

  /** The numbers of the goals that the user met in this call. */
  async evaluate(tx: Db, s: GoalSubject): Promise<number[]> {
    const live = await this.deps.goals.live(s.partnerId, { tx });
    if (live.length === 0) return [];
    const heldRows = await tx
      .select({ kind: facts.kind })
      .from(facts)
      .where(and(eq(facts.partnerId, s.partnerId), eq(facts.userId, s.userId), like(facts.kind, 'goal.%')));
    const held = new Set(heldRows.map((r) => r.kind));
    const met: number[] = [];
    for (const goal of live) {
      if (held.has(goalKind(goal.number)) || !(await this.holds(tx, s, goal))) continue;
      if (!(await this.lock(tx, goal))) continue;
      const fact = await this.deps.facts.record({ tenantId: s.tenantId, partnerId: s.partnerId, userId: s.userId, kind: goalKind(goal.number), linkId: s.linkId, payload: { goal: goal.number } }, { tx });
      if (fact !== null) met.push(goal.number);
    }
    if (met.length > 0) await this.deps.confirm?.(tx, s.tenantId, s.userId);
    return met;
  }

  /** A condition that the product no longer registers holds for nobody. */
  private async holds(tx: Db, s: GoalSubject, goal: GoalRow): Promise<boolean> {
    const condition = this.deps.conditions.find(goal.condition.kind);
    if (condition === undefined) return false;
    return asTenant(s.tenantId, () => condition.met({ db: tx, tenantId: s.tenantId, partnerId: s.partnerId, userId: s.userId, targets: this.deps.targets }, goal.condition.params));
  }

  /**
   * Locks the goal for its first fact. The partner row comes first, in the order of a goal write: a
   * CPA line of the fact takes it too, and the other order can deadlock with that write. The UPDATE
   * waits for an edit or a removal of the goal and
   * matches only the live row with the condition that this pass read, so a goal that changed in
   * the meantime gets no fact.
   */
  private async lock(tx: Db, goal: GoalRow): Promise<boolean> {
    await tx.select({ id: partners.id }).from(partners).where(and(eq(partners.id, goal.partnerId), eq(partners.tenantId, goal.tenantId))).for('share');
    const now = (this.deps.clock ?? systemClock).date().toISOString();
    const done = await tx
      .update(goals)
      .set({ lockedAt: sql`coalesce(${goals.lockedAt}, ${now}::timestamptz)` })
      .where(and(eq(goals.id, goal.id), isNull(goals.removedAt), sql`${goals.condition} = ${JSON.stringify(goal.condition)}::jsonb`))
      .returning({ id: goals.id });
    return done.length > 0;
  }

  /** Evaluates the goals of a user of any partner, in a transaction of its own. Null for a user of no partner. */
  async evaluateUser(tenantId: string, userId: string): Promise<number[] | null> {
    return this.db.transaction(async (tx) => {
      const found = await attributionOf(tx, tenantId, userId);
      if (found === null) return null;
      return this.evaluate(tx, { tenantId, partnerId: found.partnerId, userId, linkId: found.linkId });
    });
  }

  /** Evaluates each user of a partner with a fact since `since`. Gives the count of goals met. */
  async sweep(since: Date): Promise<number> {
    const rows = await this.db
      .selectDistinct({ tenantId: facts.tenantId, userId: facts.userId })
      .from(facts)
      .where(and(gte(facts.createdAt, since), isNotNull(facts.userId), sql`not ${facts.kind} like 'goal.%'`));
    let met = 0;
    for (const r of rows) met += (await this.evaluateUser(r.tenantId, r.userId as string))?.length ?? 0;
    return met;
  }
}
