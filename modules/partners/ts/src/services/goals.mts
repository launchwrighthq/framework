// The numbered goals of a partner. A goal holds a condition of the goal condition registry. Its
// first fact locks it: after that only its name changes, so a met goal never gets easier. A price in
// the terms locks it for the partner, who must not set what it is paid for. A goal guard keeps a
// goal that an integration needs: the integrations of a partner register one.
import type { AuditLog } from '@launchwrighthq/audit';
import { asTenant, type Db, type WriteOptions } from '@launchwrighthq/db';
import type { Actor, Clock } from '@launchwrighthq/kernel';
import { systemClock } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { and, asc, count, countDistinct, eq, inArray, isNull, like, max, sql } from 'drizzle-orm';
import { facts, type GoalConditionValue, type GoalPrices, type GoalRow, goals, type PartnerRow } from '../schema.mts';
import { partnerError } from './errors.mts';
import { goalKind, goalNumberOf } from './facts-kinds.mts';
import { lockPartner } from './links-rules.mts';
import type { GoalCondition } from './registries.mts';
import { endGoalPrice, goalPricesOf } from './terms.mts';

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
  /** A user met the goal: only its name changes. */
  locked: boolean;
  /** The terms in force pay for the goal: the partner changes only its name. */
  priced: boolean;
  removed: boolean;
  createdAt: Date;
}

export interface GoalInput {
  name: string;
  condition: { kind: string; params?: Record<string, unknown> };
}

/**
 * The goals on payments that must not leave to a partner with the payments switch off: who met one
 * tells who paid. A goal with a price is not withheld, because the partner is paid for it.
 */
export async function withheldGoals(service: Pick<GoalService, 'paymentKinds'>, db: Db, partner: PartnerRow): Promise<ReadonlySet<string>> {
  return partner.paymentsVisible ? new Set() : new Set((await service.paymentKinds(partner, { tx: db })).unpriced);
}

/** Who writes a goal. */
export interface GoalWriteOptions {
  /** The writer is staff, whom a price does not hold. Default: the partner. */
  staff?: boolean;
  /** The writer sees payments. False refuses a goal on payments: who met it tells who paid. Default true. */
  payments?: boolean;
}

export interface GoalDeps {
  conditions: NamedRegistry<GoalCondition>;
  guards: NamedRegistry<GoalGuard>;
  audit: () => AuditLog;
  clock?: Clock;
}

const isPriced = (prices: GoalPrices, number: number): boolean => (prices[String(number)] ?? 0) > 0;

const view = (r: GoalRow, met: number, prices: GoalPrices): GoalView => ({
  number: r.number,
  name: r.name,
  condition: r.condition,
  met,
  locked: r.lockedAt !== null || met > 0,
  priced: isPriced(prices, r.number),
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
    const [first] = rows;
    if (first === undefined) return [];
    const [met, prices] = await Promise.all([this.metByNumber(this.db, partnerId), goalPricesOf(this.db, { id: partnerId, tenantId: first.tenantId })]);
    return rows.map((r) => view(r, met.get(r.number) ?? 0, prices));
  }

  /**
   * The fact kinds of the goals on payments, removed goals too. A goal with a price in the terms in
   * force stands in `priced`: it says what the partner earns.
   */
  async paymentKinds(partner: Pick<PartnerRow, 'id' | 'tenantId'>, opts: WriteOptions = {}): Promise<{ priced: string[]; unpriced: string[] }> {
    const db = opts.tx ?? this.db;
    const names = this.deps.conditions.list().filter((c) => c.payments === true).map((c) => c.name);
    const rows = names.length === 0 ? [] : await db.select().from(goals).where(and(eq(goals.tenantId, partner.tenantId), eq(goals.partnerId, partner.id), inArray(sql`${goals.condition}->>'kind'`, names)));
    if (rows.length === 0) return { priced: [], unpriced: [] };
    const prices = await goalPricesOf(db, partner);
    const kinds = (priced: boolean): string[] => rows.filter((r) => isPriced(prices, r.number) === priced).map((r) => goalKind(r.number));
    return { priced: kinds(true), unpriced: kinds(false) };
  }

  private refusePaymentGoal(condition: GoalConditionValue, opts: GoalWriteOptions): void {
    if (opts.payments !== false || this.deps.conditions.find(condition.kind)?.payments !== true) return;
    throw partnerError(403, 'partners.goal.payments', 'A goal on payments needs the permission payments.read and the payments of the partner.', { needs: 'payments.read' });
  }

  private async metByNumber(db: Db, partnerId: string): Promise<Map<number, number>> {
    const rows = await db
      .select({ kind: facts.kind, users: countDistinct(facts.userId) })
      .from(facts)
      .where(and(eq(facts.partnerId, partnerId), like(facts.kind, 'goal.%')))
      .groupBy(facts.kind);
    return new Map(rows.flatMap((r) => (goalNumberOf(r.kind) === null ? [] : [[goalNumberOf(r.kind) as number, r.users] as const])));
  }

  /**
   * A new goal with the next number: one more than the highest number of the rows, removed ones
   * too, and of the prices in the terms. So no new goal takes a price that was set for another.
   */
  async create(partner: PartnerRow, input: GoalInput, actor: Actor, opts: GoalWriteOptions = {}): Promise<GoalView> {
    const name = checkName(input.name);
    const condition = this.checkCondition(input.condition);
    this.refusePaymentGoal(condition, opts);
    const row = await this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const live = await this.live(partner.id, { tx });
      if (live.length >= GOALS_MAX) throw partnerError(409, 'partners.goal.cap', `A partner has ${GOALS_MAX} goals at most.`, { max: GOALS_MAX });
      this.refuseTwin(live, condition);
      const [top] = await tx
        .select({ n: max(goals.number) })
        .from(goals)
        .where(eq(goals.partnerId, partner.id));
      const used = Object.keys(await goalPricesOf(tx, partner)).map(Number);
      const [made] = await tx
        .insert(goals)
        .values({ tenantId: partner.tenantId, partnerId: partner.id, number: Math.max(top?.n ?? 0, ...used) + 1, name, condition, createdBy: actor.userId })
        .returning();
      const out = made as GoalRow;
      await this.audit(tx, actor, 'partners.goal.create', out, null, snapshot(out));
      return out;
    });
    return view(row, 0, {});
  }

  /** A goal of one condition exists already: a twin would be met with it and pay twice. */
  private refuseTwin(live: readonly GoalRow[], condition: GoalConditionValue, except?: number): void {
    const twin = live.find((g) => g.number !== except && sameCondition(g.condition, condition));
    if (twin !== undefined) throw partnerError(409, 'partners.goal.duplicate', `Goal ${twin.number} has this condition already.`, { number: twin.number });
  }

  /**
   * Renames a goal, or changes its condition while no user met it. A partner gets 409
   * `partners.goal.priced` for a new condition of a goal with a price.
   */
  async update(partner: PartnerRow, number: number, patch: Partial<GoalInput>, actor: Actor, opts: GoalWriteOptions = {}): Promise<GoalView> {
    const { row, prices } = await this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const prices = await goalPricesOf(tx, partner);
      const before = await this.locked(tx, partner.id, number);
      const name = patch.name === undefined ? before.name : checkName(patch.name);
      const condition = patch.condition === undefined ? before.condition : this.checkCondition(patch.condition);
      const changed = !sameCondition(condition, before.condition);
      if (changed) for (const c of [before.condition, condition]) this.refusePaymentGoal(c, opts);
      if (changed) this.refusePriced(prices, number, opts);
      if (changed && (await this.isLocked(tx, before))) throw partnerError(409, 'partners.goal.locked', `Goal ${number} is met: only its name changes.`, { number });
      if (changed) this.refuseTwin(await this.live(partner.id, { tx }), condition, number);
      const [after] = await tx.update(goals).set({ name, condition, updatedAt: this.now() }).where(eq(goals.id, before.id)).returning();
      const out = after as GoalRow;
      await this.audit(tx, actor, changed ? 'partners.goal.edit' : 'partners.goal.rename', out, snapshot(before), snapshot(out));
      return { row: out, prices };
    });
    return view(row, (await this.metByNumber(this.db, partner.id)).get(number) ?? 0, prices);
  }

  /**
   * Removes a goal. A partner gets 409 `partners.goal.priced` for a goal with a price; for staff, the
   * same transaction ends the price in a new terms version. Each goal guard may refuse a removal with
   * 409 `partners.goal.needed`. A goal that is locked or had a price keeps its row with `removed_at`,
   * so its number never returns. Any other goal is deleted, and its number comes back.
   */
  async remove(partner: PartnerRow, number: number, actor: Actor, opts: GoalWriteOptions = {}): Promise<{ deleted: boolean }> {
    return this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const row = await this.locked(tx, partner.id, number);
      const prices = await goalPricesOf(tx, partner);
      this.refusePriced(prices, number, opts);
      this.refusePaymentGoal(row.condition, opts);
      const blockers: string[] = [];
      for (const guard of this.deps.guards.list()) blockers.push(...(await asTenant(row.tenantId, () => guard.blockers(tx, row))));
      if (blockers.length > 0) {
        throw partnerError(409, 'partners.goal.needed', `Goal ${number} is the only goal of ${blockers.join(', ')}.`, { number, blockers });
      }
      const now = this.now();
      const priced = isPriced(prices, number);
      if (priced) await endGoalPrice(tx, this.deps.audit(), partner, { goalNumber: number, actor, at: now, reason: `Goal ${number} is removed.` });
      const keep = priced || (await this.isLocked(tx, row));
      if (keep) await tx.update(goals).set({ removedAt: now, updatedAt: now }).where(eq(goals.id, row.id));
      else await tx.delete(goals).where(eq(goals.id, row.id));
      await this.audit(tx, actor, 'partners.goal.remove', row, snapshot(row), null);
      return { deleted: !keep };
    });
  }

  private refusePriced(prices: GoalPrices, number: number, opts: GoalWriteOptions): void {
    if (opts.staff === true || !isPriced(prices, number)) return;
    throw partnerError(409, 'partners.goal.priced', `Goal ${number} has a price in the terms: only its name changes.`, { number });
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
