// The lookup part of `PaymentService`: config, clock, drivers, row reads and locks, permission
// checks and audit rows. Every other part gets it in its constructor.
import { type Db, scopedQuery, tenantScope } from '@launchwrighthq/db';
import { LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import type { Actor } from '@launchwrighthq/rbac';
import { and, desc, eq, ne, type SQL, sql } from 'drizzle-orm';
import type { PaymentDriver, PaymentEvent } from '../drivers/payment/contract.mts';
import { merchantPins, type OrderRow, orders, type PaymentRow, payments } from '../schema.mts';
import { unknownDriver, UUID } from './payment-rules.mts';
import type { MerchantIdentity, OrderFilter, PaymentDeps, PaymentFilter, PaymentServiceConfig, RelayOperations } from './payment-types.mts';
import { type OrderState, type PaymentState, transition } from './transition.mts';

export function referenceConflict(): LaunchwrightError {
  return new LaunchwrightError('payments.reference.conflict', 'Provider references do not identify one payment and order.');
}

export class PaymentLookups {
  readonly relays = new Map<string, RelayOperations>();

  constructor(
    readonly deps: PaymentDeps,
    readonly cfg: PaymentServiceConfig = { reconcile: { maxAgeMs: 48 * 3_600_000, batch: 100 }, orderTtlMs: 48 * 3_600_000 },
  ) {}

  now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** A configured driver. Throws `payments.driver.unknown` for any other name. */
  driver(name: string): PaymentDriver {
    if (!this.deps.drivers.isConfigured(name)) throw unknownDriver(name);
    return this.deps.drivers.driver(name);
  }

  async requireMerchantEnvironment(db: Db, environment: string): Promise<void> {
    const [mixed] = await db.select({ driver: merchantPins.driver }).from(merchantPins).where(ne(merchantPins.environment, environment)).limit(1);
    if (mixed) throw new LaunchwrightError('payments.merchant.environment', 'Use one merchant environment per database.');
  }

  async pinMerchant(name: string, identity: MerchantIdentity, { tx, migration }: { tx: Db; migration?: 'verified' }): Promise<boolean> {
    this.driver(name);
    const provider = this.deps.drivers.factoryName(name);
    const usage = this.relays.has(name) ? 'relay' : 'direct';
    const { account, environment } = identity;
    if (!account?.trim() || !['sandbox', 'production'].includes(environment)) throw new LaunchwrightError('payments.merchant.invalid', 'A merchant needs an account and environment.');
    const readPin = () => tx.select().from(merchantPins).where(eq(merchantPins.driver, name));
    let [existing] = await readPin();
    // Two new aliases may be the first connections on different replicas.
    if (!existing) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('payments.merchant.environment', 0))`);
      [existing] = await readPin();
    }
    await this.requireMerchantEnvironment(tx, environment);
    if (!existing && !migration) {
      // One connection serves all tenants. Activity in any tenant requires an explicit migration.
      const [history] = await tx.select({ paymentId: payments.id }).from(payments)
        .innerJoin(orders, and(eq(orders.tenantId, payments.tenantId), eq(orders.id, payments.orderId)))
        .where(eq(payments.driver, name)).limit(1);
      if (history) throw new LaunchwrightError('payments.merchant.unverified', 'Verify the merchant of earlier orders before using this connection.', { context: { driver: name } });
    }
    const [inserted] = await tx.insert(merchantPins).values({ driver: name, provider, usage, account, environment }).onConflictDoNothing().returning();
    const [pin] = await readPin();
    if (!pin || pin.provider !== provider || pin.usage !== usage || pin.account !== account || pin.environment !== environment) {
      throw new LaunchwrightError('payments.merchant.conflict', 'This payment connection belongs to another merchant or route.', { context: { driver: name } });
    }
    return inserted !== undefined;
  }

  /** Verify the current credentials before any direct provider operation. */
  async checkDirect(name: string): Promise<void> {
    if (this.relays.has(name)) throw unknownDriver(name);
    const driver = this.driver(name) as PaymentDriver & { merchantIdentity?(): Promise<MerchantIdentity> };
    const [pin] = await this.deps.db.select().from(merchantPins).where(eq(merchantPins.driver, name));
    if (pin && (pin.usage !== 'direct' || pin.provider !== this.deps.drivers.factoryName(name))) throw unknownDriver(name);
    if (!driver.merchantIdentity) {
      if (pin) throw new LaunchwrightError('payments.merchant.unverified', 'The pinned connection cannot verify its merchant.');
      return;
    }
    const identity = await driver.merchantIdentity();
    await this.deps.db.transaction((tx) => this.pinMerchant(name, identity, { tx }));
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
  async findPayment(db: Db, name: string, event: Pick<PaymentEvent, 'providerRef' | 'chargeRef'>, opts: { lock: boolean }): Promise<PaymentRow | undefined> {
    const by = event.providerRef ? eq(payments.providerRef, event.providerRef) : event.chargeRef ? eq(payments.chargeRef, event.chargeRef) : undefined;
    if (!by) return undefined;
    const query = db.select().from(payments).where(and(eq(payments.driver, name), by)).limit(2);
    const [row, duplicate] = opts.lock ? await query.for('update') : await query;
    if (duplicate) throw referenceConflict();
    // A renewal shares the provider ref of its first payment (a Stars invoice), so a charge ref of
    // another payment names that payment.
    if (event.providerRef && event.chargeRef && row?.chargeRef !== event.chargeRef) {
      const charge = await this.findByCharge(db, name, event.chargeRef);
      if (charge && (charge.orderId !== row?.orderId || charge.providerRef !== null)) throw referenceConflict();
      if (charge) return charge;
      // The locked payment decides whether a proven late deposit can replace a failed charge.
    }
    return row;
  }

  /** The payment of one charge ref of a driver, or undefined. */
  async findByCharge(db: Db, name: string, chargeRef: string): Promise<PaymentRow | undefined> {
    const [row, duplicate] = await db
      .select()
      .from(payments)
      .where(and(eq(payments.driver, name), eq(payments.chargeRef, chargeRef)))
      .limit(2);
    if (duplicate) throw referenceConflict();
    return row;
  }

  async lockPayment(tx: Db, id: string): Promise<PaymentRow | undefined> {
    const [row] = await tx.select().from(payments).where(eq(payments.id, id)).for('update');
    return row;
  }

  async lockOrder(tx: Db, id: string): Promise<OrderRow | undefined> {
    const [row] = await tx.select().from(orders).where(eq(orders.id, id)).for('update');
    return row;
  }

  /**
   * The order of a subscription event: through its payment, the order id of the metadata, or the
   * subscription ref. `lock` reads the row `for update`.
   */
  async findSubscriptionOrder(db: Db, name: string, event: PaymentEvent, payment: PaymentRow | undefined, opts: { lock: boolean }): Promise<OrderRow | undefined> {
    const read = async (where: SQL): Promise<OrderRow | undefined> => {
      const query = db.select().from(orders).where(where).limit(2);
      const [row, duplicate] = opts.lock ? await query.for('update') : await query;
      if (duplicate) throw referenceConflict();
      return row;
    };
    if (payment && event.orderId && payment.orderId !== event.orderId) throw referenceConflict();
    const id = payment?.orderId ?? event.orderId;
    const byId = id && UUID.test(id) ? await read(and(eq(orders.id, id), eq(orders.driver, name)) as SQL) : undefined;
    const ref = event.subscription?.ref;
    const byRef = ref ? await read(and(eq(orders.driver, name), eq(orders.subscriptionRef, ref)) as SQL) : undefined;
    if ((byRef && id && byRef.id !== id) || (ref && byId?.subscriptionRef && byId.subscriptionRef !== ref)) throw referenceConflict();
    return byId ?? byRef;
  }

  orderWhere(filter: OrderFilter): SQL[] {
    const conditions: SQL[] = [];
    if (filter.subject) conditions.push(eq(orders.subjectType, filter.subject.type), eq(orders.subjectId, filter.subject.id));
    if (filter.state) conditions.push(eq(orders.state, filter.state));
    return conditions;
  }

  paymentWhere(filter: PaymentFilter): SQL[] {
    const conditions: SQL[] = [];
    if (filter.state) conditions.push(eq(payments.state, filter.state));
    if (filter.driver) conditions.push(eq(payments.driver, filter.driver));
    return conditions;
  }

  async requirePayment(tenantId: string, id: string): Promise<PaymentRow> {
    const row = await this.getPayment(tenantId, id);
    if (!row) throw new LaunchwrightError('payments.not-found', `Payment ${id} does not exist in this tenant.`, { context: { id } });
    return row;
  }

  async requireOrder(tenantId: string, id: string): Promise<OrderRow> {
    const row = await this.getOrder(tenantId, id);
    if (!row) throw new LaunchwrightError('payments.not-found', `Order ${id} does not exist in this tenant.`, { context: { id } });
    return row;
  }

  /** Expires one row with the guarded transition. False when another change came first. */
  async expire(machine: 'order' | 'payment', row: { id: string; tenantId: string }, from: string[]): Promise<boolean> {
    try {
      if (machine === 'order') await transition(this.deps.db, 'order', row, from as OrderState[], 'expired');
      else await transition(this.deps.db, 'payment', row, from as PaymentState[], 'expired');
      return true;
    } catch (error) {
      if (error instanceof LaunchwrightError && error.code === 'payments.transition.conflict') return false;
      throw error;
    }
  }

  async authorize(actor: Actor, permission: string): Promise<void> {
    if (actor.via === 'system') return;
    if (!this.deps.rbac || !(await this.deps.rbac.can(actor, permission, actor.tenantId))) {
      throw new LaunchwrightError('payments.denied', `This needs permission "${permission}".`, { context: { userId: actor.userId, permission } });
    }
  }

  /** One audit row. Pass the transaction of the change as `opts.db`, so a failed row rolls the change back. */
  async recordAudit(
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
