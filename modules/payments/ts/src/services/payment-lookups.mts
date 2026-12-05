// The base layer of `PaymentService`: config, clock, drivers, row reads and locks, permission
// checks and audit rows. The other layers extend it, so a project subclass overrides any method.
import { type Db, scopedQuery, tenantScope } from '@launchwrighthq/db';
import { LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import type { Actor } from '@launchwrighthq/rbac';
import { and, desc, eq, inArray, ne, type SQL } from 'drizzle-orm';
import type { PaymentDriver, PaymentEvent } from '../drivers/payment/contract.mts';
import { type OrderRow, orders, type PaymentRow, payments } from '../schema.mts';
import { SETTLED, unknownDriver, UUID } from './payment-rules.mts';
import type { OrderFilter, PaymentDeps, PaymentFilter, PaymentServiceConfig } from './payment-types.mts';
import { type OrderState, type PaymentState, transition } from './transition.mts';

export abstract class PaymentLookups {
  constructor(
    protected readonly deps: PaymentDeps,
    protected readonly cfg: PaymentServiceConfig = { reconcile: { maxAgeMs: 48 * 3_600_000, batch: 100 }, orderTtlMs: 48 * 3_600_000 },
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** A configured driver. Throws `payments.driver.unknown` for any other name. */
  driver(name: string): PaymentDriver {
    if (!this.deps.drivers.isConfigured(name)) throw unknownDriver(name);
    return this.deps.drivers.driver(name);
  }

  /** One order of a tenant, or undefined. */
  async getOrder(tenantId: string, id: string): Promise<OrderRow | undefined> {
    if (!UUID.test(id)) return undefined;
    return scopedQuery(this.deps.db, orders, tenantScope(tenantId)).first(eq(orders.id, id));
  }

  /** One payment of a tenant, or undefined. */
  async getPayment(tenantId: string, id: string): Promise<PaymentRow | undefined> {
    if (!UUID.test(id)) return undefined;
    return scopedQuery(this.deps.db, payments, tenantScope(tenantId)).first(eq(payments.id, id));
  }

  /** The payments of one order, newest first. */
  async paymentsOf(tenantId: string, orderId: string): Promise<PaymentRow[]> {
    if (!UUID.test(orderId)) return [];
    const scope = tenantScope(tenantId);
    return this.deps.db.select().from(payments).where(and(scope.of(payments), eq(payments.orderId, orderId))).orderBy(desc(payments.createdAt));
  }

  /**
   * The payment of an event, by `(driver, provider_ref)`, else by `(driver, charge_ref)`. A webhook
   * names no tenant, so this read is across tenants. Every write after it is scoped to the
   * payment's tenant. `lock` reads the row `for update`.
   */
  protected async findPayment(db: Db, name: string, event: Pick<PaymentEvent, 'providerRef' | 'chargeRef'>, opts: { lock: boolean }): Promise<PaymentRow | undefined> {
    const by = event.providerRef ? eq(payments.providerRef, event.providerRef) : event.chargeRef ? eq(payments.chargeRef, event.chargeRef) : undefined;
    if (!by) return undefined;
    const query = db.select().from(payments).where(and(eq(payments.driver, name), by)).orderBy(desc(payments.createdAt)).limit(1);
    const [row] = opts.lock ? await query.for('update') : await query;
    // A renewal shares the provider ref of its first payment (a Stars invoice), so a charge ref of
    // another payment names that payment.
    if (row && event.providerRef && event.chargeRef && row.chargeRef !== null && row.chargeRef !== event.chargeRef) {
      return (await this.findByCharge(db, name, event.chargeRef)) ?? row;
    }
    return row;
  }

  /** The payment of one charge ref of a driver, or undefined. */
  protected async findByCharge(db: Db, name: string, chargeRef: string): Promise<PaymentRow | undefined> {
    const [row] = await db
      .select()
      .from(payments)
      .where(and(eq(payments.driver, name), eq(payments.chargeRef, chargeRef)))
      .orderBy(desc(payments.createdAt))
      .limit(1);
    return row;
  }

  protected async lockPayment(tx: Db, id: string): Promise<PaymentRow | undefined> {
    const [row] = await tx.select().from(payments).where(eq(payments.id, id)).for('update');
    return row;
  }

  protected async lockOrder(tx: Db, id: string): Promise<OrderRow | undefined> {
    const [row] = await tx.select().from(orders).where(eq(orders.id, id)).for('update');
    return row;
  }

  /**
   * The order of a subscription event: through its payment, the order id of the metadata, or the
   * subscription ref. `lock` reads the row `for update`.
   */
  protected async findSubscriptionOrder(db: Db, name: string, event: PaymentEvent, payment: PaymentRow | undefined, opts: { lock: boolean }): Promise<OrderRow | undefined> {
    const read = async (where: SQL): Promise<OrderRow | undefined> => {
      const query = db.select().from(orders).where(where).limit(1);
      const [row] = opts.lock ? await query.for('update') : await query;
      return row;
    };
    if (payment) return read(eq(orders.id, payment.orderId));
    if (event.orderId && UUID.test(event.orderId)) {
      const byId = await read(and(eq(orders.id, event.orderId), eq(orders.driver, name)) as SQL);
      if (byId) return byId;
    }
    const ref = event.subscription?.ref;
    return ref ? read(and(eq(orders.driver, name), eq(orders.subscriptionRef, ref)) as SQL) : undefined;
  }

  /** What other settled payments already took from the same proof (a batched fill pays several orders). */
  protected async creditedElsewhere(tx: Db, name: string, paymentId: string, proof: string): Promise<bigint> {
    const rows = await tx
      .select({ received: payments.received })
      .from(payments)
      .where(and(eq(payments.driver, name), eq(payments.proof, proof), ne(payments.id, paymentId), inArray(payments.state, [...SETTLED])));
    return rows.reduce((sum, r) => sum + (r.received ?? 0n), 0n);
  }

  protected orderWhere(filter: OrderFilter): SQL[] {
    const conditions: SQL[] = [];
    if (filter.subject) conditions.push(eq(orders.subjectType, filter.subject.type), eq(orders.subjectId, filter.subject.id));
    if (filter.state) conditions.push(eq(orders.state, filter.state));
    return conditions;
  }

  protected paymentWhere(filter: PaymentFilter): SQL[] {
    const conditions: SQL[] = [];
    if (filter.state) conditions.push(eq(payments.state, filter.state));
    if (filter.driver) conditions.push(eq(payments.driver, filter.driver));
    return conditions;
  }

  protected async requirePayment(tenantId: string, id: string): Promise<PaymentRow> {
    const row = await this.getPayment(tenantId, id);
    if (!row) throw new LaunchwrightError('payments.not-found', `Payment ${id} does not exist in this tenant.`, { context: { id } });
    return row;
  }

  protected async requireOrder(tenantId: string, id: string): Promise<OrderRow> {
    const row = await this.getOrder(tenantId, id);
    if (!row) throw new LaunchwrightError('payments.not-found', `Order ${id} does not exist in this tenant.`, { context: { id } });
    return row;
  }

  /** Expires one row with the guarded transition. False when another change came first. */
  protected async expire(machine: 'order' | 'payment', row: { id: string; tenantId: string }, from: string[]): Promise<boolean> {
    try {
      if (machine === 'order') await transition(this.deps.db, 'order', row, from as OrderState[], 'expired');
      else await transition(this.deps.db, 'payment', row, from as PaymentState[], 'expired');
      return true;
    } catch (error) {
      if (error instanceof LaunchwrightError && error.code === 'payments.transition.conflict') return false;
      throw error;
    }
  }

  protected async authorize(actor: Actor, permission: string): Promise<void> {
    if (actor.via === 'system') return;
    if (!this.deps.rbac || !(await this.deps.rbac.can(actor, permission, actor.tenantId))) {
      throw new LaunchwrightError('payments.denied', `This needs permission "${permission}".`, { context: { userId: actor.userId, permission } });
    }
  }

  /** One audit row. Pass the transaction of the change as `opts.db`, so a failed row rolls the change back. */
  protected async recordAudit(
    actor: Actor,
    action: string,
    entity: string,
    entityId: string,
    tenantId: string,
    before: unknown,
    after: unknown,
    meta?: Record<string, unknown>,
    opts: { db?: Db } = {},
  ): Promise<void> {
    if (!this.deps.audit) return;
    try {
      await this.deps.audit.record({ actor, action, entity, entityId, before, after, tenantId, ...(meta ? { meta } : {}) }, opts.db ? { db: opts.db } : undefined);
    } catch (cause) {
      throw new LaunchwrightError('payments.audit.failed', `The audit row of ${entity} ${entityId} failed.`, { cause, context: { action, entityId } });
    }
  }
}
