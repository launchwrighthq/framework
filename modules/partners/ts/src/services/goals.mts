// The numbered goals of a partner. A goal holds a condition of the goal condition registry. Its
// first fact locks it: after that only its name changes, so a met goal never gets easier. A goal
// guard keeps a goal that an integration needs: the integrations of a partner register one.
import type { AuditLog } from '@launchwrighthq/audit';
import { asTenant, type Db, type WriteOptions } from '@launchwrighthq/db';
import type { Actor, Clock } from '@launchwrighthq/kernel';
import { systemClock } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { and, asc, count, countDistinct, eq, isNull, like, max } from 'drizzle-orm';
import { facts, type GoalConditionValue, type GoalRow, goals, type PartnerRow } from '../schema.mts';
import { partnerError } from './errors.mts';
import { goalKind, goalNumberOf } from './facts-kinds.mts';
import { lockPartner } from './links-rules.mts';
import type { GoalCondition } from './registries.mts';

export const GOAL_NAME_MAX = 40;
/** The most live goals of one partner. */
export const GOALS_MAX = 20;

/** A guard of goal removal: the names of what would be left without a goal, such as integrations. */
export interface GoalGuard {
  readonly name: string;
  blockers(tx: Db, goal: GoalRow): Promise<string[]>;
}

export interface GoalView {
  number: number;
  name: string;
  condition: GoalConditionValue;
  /** The users who met the goal. */
  met: number;
  locked: boolean;
  removed: boolean;
  createdAt: Date;
}

export interface GoalInput {
  name: string;
  condition: { kind: string; params?: Record<string, unknown> };
}

export interface GoalDeps {
  conditions: NamedRegistry<GoalCondition>;
  guards: NamedRegistry<GoalGuard>;
  audit: () => AuditLog;
  clock?: Clock;
}

const view = (r: GoalRow, met: number): GoalView => ({
  number: r.number,
  name: r.name,
  condition: r.condition,
  met,
  locked: r.lockedAt !== null || met > 0,
  removed: r.removedAt !== null,
  createdAt: r.createdAt,
});

const snapshot = (r: GoalRow): Record<string, unknown> => ({ number: r.number, name: r.name, condition: r.condition });

function checkName(raw: string): string {
  const name = raw.trim();
  if (name.length < 1 || name.length > GOAL_NAME_MAX) throw partnerError(400, 'partners.goal.name', `A goal name has 1 to ${GOAL_NAME_MAX} characters.`);
  return name;
}

const sameCondition = (a: GoalConditionValue, b: GoalConditionValue): boolean => a.kind === b.kind && JSON.stringify(a.params) === JSON.stringify(b.params);

export class GoalService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: GoalDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** A condition of the registry with its parameters parsed. Throws 400 `partners.goal.condition`. */
  checkCondition(raw: GoalInput['condition']): GoalConditionValue {
    const entry = this.deps.conditions.find(raw.kind);
    const parsed = entry?.params.safeParse(raw.params ?? {});
    if (entry === undefined || parsed === undefined || !parsed.success) {
      throw partnerError(400, 'partners.goal.condition', `The condition ${raw.kind} is unknown or its parameters are wrong.`, { condition: raw.kind });
    }
    return { kind: entry.name, params: parsed.data };
  }

  /** The live goals of a partner, by number. */
  live(partnerId: string, opts: WriteOptions = {}): Promise<GoalRow[]> {
    return (opts.tx ?? this.db)
      .select()
      .from(goals)
      .where(and(eq(goals.partnerId, partnerId), isNull(goals.removedAt)))
      .orderBy(asc(goals.number));
  }

  /** The goals of a partner with the users who met each; removed goals only when asked. */
  async list(partnerId: string, opts: { removed?: boolean } = {}): Promise<GoalView[]> {
    const rows = await this.db
      .select()
      .from(goals)
      .where(and(eq(goals.partnerId, partnerId), opts.removed === true ? undefined : isNull(goals.removedAt)))
      .orderBy(asc(goals.number));
    const met = await this.metByNumber(this.db, partnerId);
    return rows.map((r) => view(r, met.get(r.number) ?? 0));
  }

  private async metByNumber(db: Db, partnerId: string): Promise<Map<number, number>> {
    const rows = await db
      .select({ kind: facts.kind, users: countDistinct(facts.userId) })
      .from(facts)
      .where(and(eq(facts.partnerId, partnerId), like(facts.kind, 'goal.%')))
      .groupBy(facts.kind);
    return new Map(rows.flatMap((r) => (goalNumberOf(r.kind) === null ? [] : [[goalNumberOf(r.kind) as number, r.users] as const])));
  }

  /** A new goal with the next number: the highest number of the rows, removed ones too, plus one. */
  async create(partner: PartnerRow, input: GoalInput, actor: Actor): Promise<GoalView> {
    const name = checkName(input.name);
    const condition = this.checkCondition(input.condition);
    const row = await this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const live = await this.live(partner.id, { tx });
      if (live.length >= GOALS_MAX) throw partnerError(409, 'partners.goal.cap', `A partner has ${GOALS_MAX} goals at most.`, { max: GOALS_MAX });
      this.refuseTwin(live, condition);
      const [top] = await tx
        .select({ n: max(goals.number) })
        .from(goals)
        .where(eq(goals.partnerId, partner.id));
      const [made] = await tx
        .insert(goals)
        .values({ tenantId: partner.tenantId, partnerId: partner.id, number: (top?.n ?? 0) + 1, name, condition, createdBy: actor.userId })
        .returning();
      const out = made as GoalRow;
      await this.audit(tx, actor, 'partners.goal.create', out, null, snapshot(out));
      return out;
    });
    return view(row, 0);
  }

  /** A goal of one condition exists already: a twin would be met with it and pay twice. */
  private refuseTwin(live: readonly GoalRow[], condition: GoalConditionValue, except?: number): void {
    const twin = live.find((g) => g.number !== except && sameCondition(g.condition, condition));
    if (twin !== undefined) throw partnerError(409, 'partners.goal.duplicate', `Goal ${twin.number} has this condition already.`, { number: twin.number });
  }

  /** Renames a goal, or changes its condition while no user met it. */
  async update(partner: PartnerRow, number: number, patch: Partial<GoalInput>, actor: Actor): Promise<GoalView> {
    const row = await this.db.transaction(async (tx) => {
      const before = await this.locked(tx, partner.id, number);
      const name = patch.name === undefined ? before.name : checkName(patch.name);
      const condition = patch.condition === undefined ? before.condition : this.checkCondition(patch.condition);
      const changed = !sameCondition(condition, before.condition);
      if (changed && (await this.isLocked(tx, before))) throw partnerError(409, 'partners.goal.locked', `Goal ${number} is met: only its name changes.`, { number });
      if (changed) this.refuseTwin(await this.live(partner.id, { tx }), condition, number);
      const [after] = await tx.update(goals).set({ name, condition, updatedAt: this.now() }).where(eq(goals.id, before.id)).returning();
      const out = after as GoalRow;
      await this.audit(tx, actor, changed ? 'partners.goal.edit' : 'partners.goal.rename', out, snapshot(before), snapshot(out));
      return out;
    });
    return view(row, (await this.metByNumber(this.db, partner.id)).get(number) ?? 0);
  }

  /**
   * Removes a goal. Each goal guard may refuse it with 409 `partners.goal.needed`. A goal that is
   * locked keeps its row with `removed_at`; any other goal is deleted, so its number comes back.
   */
  async remove(partner: PartnerRow, number: number, actor: Actor): Promise<{ deleted: boolean }> {
    return this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const row = await this.locked(tx, partner.id, number);
      const blockers: string[] = [];
      for (const guard of this.deps.guards.list()) blockers.push(...(await asTenant(row.tenantId, () => guard.blockers(tx, row))));
      if (blockers.length > 0) {
        throw partnerError(409, 'partners.goal.needed', `Goal ${number} is the only goal of ${blockers.join(', ')}.`, { number, blockers });
      }
      const keep = await this.isLocked(tx, row);
      if (keep) await tx.update(goals).set({ removedAt: this.now(), updatedAt: this.now() }).where(eq(goals.id, row.id));
      else await tx.delete(goals).where(eq(goals.id, row.id));
      await this.audit(tx, actor, 'partners.goal.remove', row, snapshot(row), null);
      return { deleted: !keep };
    });
  }

  /** The live goal of a number, locked until the transaction ends, or 404. */
  private async locked(tx: Db, partnerId: string, number: number): Promise<GoalRow> {
    const [row] = await tx
      .select()
      .from(goals)
      .where(and(eq(goals.partnerId, partnerId), eq(goals.number, number), isNull(goals.removedAt)))
      .for('update');
    if (row === undefined) throw partnerError(404, 'partners.goal.unknown', `No goal ${number}.`, { number });
    return row;
  }

  /** `locked_at` is set, or a user holds the fact of the goal. */
  private async isLocked(tx: Db, goal: GoalRow): Promise<boolean> {
    if (goal.lockedAt !== null) return true;
    const [row] = await tx
      .select({ n: count() })
      .from(facts)
      .where(and(eq(facts.partnerId, goal.partnerId), eq(facts.kind, goalKind(goal.number))));
    return (row?.n ?? 0) > 0;
  }

  private async audit(tx: Db, actor: Actor, action: string, goal: GoalRow, before: Record<string, unknown> | null, after: Record<string, unknown> | null): Promise<void> {
    await this.deps.audit().record({ actor, action, entity: 'partners.goal', entityId: goal.id, before, after, tenantId: goal.tenantId }, { tx });
  }
}
