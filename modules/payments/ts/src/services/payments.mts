// Orders, checkouts, webhooks, settlement, refunds, subscriptions and the reconcile pass.
// `PaymentService` is the facade over the composed parts in `payment-*.mts`. To change one method,
// wrap the service with `container.decorate(PAYMENTS, ...)`.
import { pageWindow, scopedQuery, tenantScope, type WriteOptions } from '@launchwrighthq/db';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import type { Actor } from '@launchwrighthq/rbac';
import { and, asc, desc, eq, gt, inArray, isNotNull, lte } from 'drizzle-orm';
import type { PaymentDriver, PaymentEvent, StorePurchase } from '../drivers/payment/contract.mts';
import { type OrderRow, orders, type PaymentRow, payments } from '../schema.mts';
import { LIST_LIMITS } from './entitlements.mts';
import { money } from './money.mts';
import { PaymentCheckout } from './payment-checkout.mts';
import { PaymentEvents } from './payment-events.mts';
import { PaymentLookups } from './payment-lookups.mts';
import { jsonRow, REFUNDABLE } from './payment-rules.mts';
import { PaymentSettlement } from './payment-settlement.mts';
import type {
  ApplyOutcome,
  CheckoutRequest,
  CheckoutStarted,
  EventRetrySummary,
  OrderFilter,
  Paged,
  PaymentDeps,
  PaymentFilter,
  PaymentServiceConfig,
  ReconcileSummary,
  RetryOptions,
  RetryStarted,
  SubscribeRequest,
} from './payment-types.mts';
import { PaymentWebhooks } from './payment-webhooks.mts';
import type { PaymentState } from './transition.mts';

export { CHARGE_LOCK } from './payment-events.mts';
export { jsonRow, normalizeHeaders, notSettled } from './payment-rules.mts';
export { PROOF_LOCK } from './payment-settlement.mts';
export type {
  ApplyOutcome,
  CheckoutRequest,
  CheckoutStarted,
  EventRetrySummary,
  OrderFilter,
  Paged,
  PaymentDeps,
  PaymentFilter,
  PaymentServiceConfig,
  ReconcileSummary,
  RetryOptions,
  RetryStarted,
  SubscribeRequest,
} from './payment-types.mts';

/** The payment service. `paymentsProvider` binds it as `PAYMENTS`. */
export class PaymentService {
  private readonly lookups: PaymentLookups;
  private readonly settlement: PaymentSettlement;
  private readonly events: PaymentEvents;
  private readonly webhooks: PaymentWebhooks;
  private readonly checkouts: PaymentCheckout;

  constructor(deps: PaymentDeps, cfg?: PaymentServiceConfig) {
    this.lookups = new PaymentLookups(deps, cfg);
    this.settlement = new PaymentSettlement(this.lookups);
    this.events = new PaymentEvents(this.lookups, this.settlement);
    this.webhooks = new PaymentWebhooks(this.lookups, this.events);
    this.checkouts = new PaymentCheckout(this.lookups);
  }

  private get deps(): PaymentDeps {
    return this.lookups.deps;
  }

  private get cfg(): PaymentServiceConfig {
    return this.lookups.cfg;
  }

  /** A configured driver. Throws `payments.driver.unknown` for any other name. */
  driver(name: string): PaymentDriver {
    return this.lookups.driver(name);
  }

  /** One order of a tenant, or undefined. */
  getOrder(tenantId: string, id: string): Promise<OrderRow | undefined> {
    return this.lookups.getOrder(tenantId, id);
  }

  /** One payment of a tenant, or undefined. */
  getPayment(tenantId: string, id: string): Promise<PaymentRow | undefined> {
    return this.lookups.getPayment(tenantId, id);
  }

  /** The payments of one order, newest first. */
  paymentsOf(tenantId: string, orderId: string): Promise<PaymentRow[]> {
    return this.lookups.paymentsOf(tenantId, orderId);
  }

  /** Creates an order and a payment, then the driver's checkout. The price is copied onto the order. */
  checkout(req: CheckoutRequest): Promise<CheckoutStarted> {
    return this.checkouts.checkout(req);
  }

  /** Creates a subscription order and its first checkout. */
  subscribe(req: SubscribeRequest): Promise<CheckoutStarted> {
    return this.checkouts.subscribe(req);
  }

  /** A new payment attempt on an order that is still payable (`pending` or `expired`). */
  retry(orderId: string, method: string | undefined, opts: RetryOptions = {}): Promise<RetryStarted> {
    return this.checkouts.retry(orderId, method, opts);
  }

  /** Applies one provider event, once per event id, in one transaction with the payment row locked. */
  apply(name: string, input: PaymentEvent, opts: { eventId?: string } & WriteOptions = {}): Promise<ApplyOutcome> {
    return this.events.apply(name, input, opts);
  }

  /** A store purchase that the app posts. Throws `payments.purchase.unverified` when the store does not confirm it. */
  confirmPurchase(name: string, purchase: StorePurchase): Promise<ApplyOutcome> {
    return this.events.confirmPurchase(name, purchase);
  }

  /** One webhook request: the driver checks the raw body and the headers, then the event applies once. */
  handleWebhook(name: string, raw: Uint8Array, headers: Headers | Record<string, string | string[] | undefined>): Promise<ApplyOutcome> {
    return this.webhooks.handleWebhook(name, raw, headers);
  }

  /** One pass of job `payments.events.retry` over the stored events whose time came. */
  retryEvents(now: Date = this.lookups.now()): Promise<EventRetrySummary> {
    return this.webhooks.retryEvents(now);
  }
  /**
   * Refunds a payment, all of the rest or `amount` minor units. Needs `payments.refund`. A refund
   * that the provider confirms at once is applied at once, in one transaction with its audit row;
   * a pending one arrives as a webhook. `reason` goes into the `meta` of the audit row.
   */
  async refund(actor: Actor, paymentId: string, amount?: bigint | number, reason?: string): Promise<{ status: 'succeeded' | 'pending'; payment: PaymentRow }> {
    await this.lookups.authorize(actor, 'payments.refund');
    const before = await this.lookups.requirePayment(actor.tenantId, paymentId);
    if (!REFUNDABLE.has(before.state)) {
      throw new LaunchwrightError('payments.refund.state', `Payment ${paymentId} is ${before.state}. Only a paid payment can be refunded.`, { context: { paymentId, state: before.state } });
    }
    const driver = this.driver(before.driver);
    if (!driver.supports('refunds') || !driver.refund) {
      throw new LaunchwrightError('payments.capability', `Driver "${before.driver}" has no refunds.`, { context: { driver: before.driver } });
    }
    const remaining = before.amount - before.refunded;
    const partial = amount === undefined ? undefined : money(before.currency, amount);
    if (partial && (partial.minor <= 0n || partial.minor > remaining)) {
      throw new LaunchwrightError('payments.refund.amount', `A refund of payment ${paymentId} is 1 to ${remaining} minor units.`, { context: { paymentId } });
    }
    const result = await driver.refund({
      providerRef: before.providerRef ?? '',
      chargeRef: before.chargeRef,
      seller: before.seller,
      ...(partial ? { amount: partial } : {}),
      idempotencyKey: `refund:${before.id}:${(before.refunds ?? []).length}:${partial ? partial.minor.toString() : 'rest'}`,
    });
    const confirmed: PaymentEvent | undefined =
      result.status === 'succeeded' && result.ref
        ? {
            ...(before.providerRef ? { providerRef: before.providerRef } : { chargeRef: before.chargeRef ?? '' }),
            status: 'refunded',
            refund: { ref: result.ref, amount: result.amount ?? partial ?? money(before.currency, remaining) },
            occurredAt: this.lookups.now(),
            raw: result,
          }
        : undefined;
    const after = await this.deps.db.transaction(async (tx) => {
      const locked = await this.lookups.lockPayment(tx, before.id);
      if (!locked) throw new LaunchwrightError('payments.not-found', `Payment ${paymentId} does not exist in this tenant.`, { context: { id: paymentId } });
      if (confirmed) await this.settlement.applyStatus(tx, before.driver, locked, confirmed, undefined);
      const row = confirmed ? ((await this.lookups.lockPayment(tx, before.id)) ?? locked) : locked;
      await this.lookups.recordAudit(actor, 'payments.refund', 'payments.payment', row.id, row.tenantId, jsonRow(before), jsonRow(row), reason ? { reason } : undefined, { db: tx });
      return row;
    });
    return { status: result.status, payment: after };
  }

  /**
   * Stops a subscription at the provider, at the end of the period by default. The subject's own
   * user can do it; anyone else needs `payments.refund`. The state change arrives as an event.
   */
  async cancelSubscription(actor: Actor, orderId: string, opts: { atPeriodEnd?: boolean } = {}): Promise<void> {
    const atPeriodEnd = opts.atPeriodEnd ?? true;
    const order = await this.lookups.requireOrder(actor.tenantId, orderId);
    const own = order.subjectType === 'user' && order.subjectId === actor.userId;
    if (!own) await this.lookups.authorize(actor, 'payments.refund');
    if (order.mode !== 'subscription' || !order.subscriptionRef) {
      throw new LaunchwrightError('payments.subscription.none', `Order ${orderId} has no subscription at the provider yet.`, { context: { orderId } });
    }
    const driver = this.driver(order.driver);
    if (!driver.cancelSubscription) throw new LaunchwrightError('payments.capability', `Driver "${order.driver}" cannot cancel a subscription.`, { context: { driver: order.driver } });
    const first = order.paidPaymentId ? await this.getPayment(order.tenantId, order.paidPaymentId) : undefined;
    await driver.cancelSubscription(order.subscriptionRef, { atPeriodEnd, seller: first?.seller ?? null });
    // The change is at the provider and no local row changes here, so the audit row has no transaction to join.
    await this.lookups.recordAudit(actor, 'payments.subscription.cancel', 'payments.order', order.id, order.tenantId, jsonRow(order), { atPeriodEnd });
  }

  /** The orders of the actor's tenant, newest first. Needs `payments.read`, except for the actor's own orders. */
  async listOrders(actor: Actor, filter: OrderFilter = {}): Promise<OrderRow[]> {
    const own = filter.subject?.type === 'user' && filter.subject.id === actor.userId && filter.subject.tenantId === actor.tenantId;
    if (!own) await this.lookups.authorize(actor, 'payments.read');
    const { limit } = pageWindow(filter.limit === undefined ? {} : { pageSize: filter.limit }, LIST_LIMITS);
    return this.deps.db
      .select()
      .from(orders)
      .where(and(tenantScope(actor.tenantId).of(orders), ...this.lookups.orderWhere(filter)))
      .orderBy(desc(orders.createdAt), desc(orders.id))
      .limit(limit)
      .offset(filter.offset ?? 0);
  }

  /** One page of `listOrders` and the count of all orders that match the filter. */
  async pageOrders(actor: Actor, filter: OrderFilter = {}): Promise<Paged<OrderRow>> {
    const rows = await this.listOrders(actor, filter);
    const total = await scopedQuery(this.deps.db, orders, tenantScope(actor.tenantId)).count(...this.lookups.orderWhere(filter));
    return { rows, total };
  }

  /** The payments of the actor's tenant, newest first, by state and driver. Needs `payments.read`. */
  async listPayments(actor: Actor, filter: PaymentFilter = {}): Promise<PaymentRow[]> {
    await this.lookups.authorize(actor, 'payments.read');
    const { limit } = pageWindow(filter.limit === undefined ? {} : { pageSize: filter.limit }, LIST_LIMITS);
    return this.deps.db
      .select()
      .from(payments)
      .where(and(tenantScope(actor.tenantId).of(payments), ...this.lookups.paymentWhere(filter)))
      .orderBy(desc(payments.createdAt), desc(payments.id))
      .limit(limit)
      .offset(filter.offset ?? 0);
  }

  /** One page of `listPayments` and the count of all payments that match the filter. */
  async pagePayments(actor: Actor, filter: PaymentFilter = {}): Promise<Paged<PaymentRow>> {
    const rows = await this.listPayments(actor, filter);
    const total = await scopedQuery(this.deps.db, payments, tenantScope(actor.tenantId)).count(...this.lookups.paymentWhere(filter));
    return { rows, total };
  }

  /** The payments of one driver in `states` that are younger than `since` and have a provider ref, oldest first. */
  private polled(name: string, states: PaymentState[], since: Date, limit: number): Promise<PaymentRow[]> {
    if (limit <= 0) return Promise.resolve([]);
    return this.deps.db
      .select()
      .from(payments)
      .where(and(eq(payments.driver, name), inArray(payments.state, states), isNotNull(payments.providerRef), gt(payments.createdAt, since)))
      .orderBy(asc(payments.createdAt))
      .limit(limit);
  }

  /**
   * One reconcile pass: reads `fetchStatus` of each open payment of a `needsPolling` driver younger
   * than `reconcile.maxAgeMs` and applies it, expires older open payments of those drivers, and
   * expires orders still pending after `orderTtlMs`. For a driver that also has `depositAddress`,
   * the pass reads the `failed` and `expired` payments of that age too, in what the open payments
   * leave of `reconcile.batch`: the address still takes money, and a webhook can be lost. A failed
   * read is logged and counted, and the pass goes on. The job `payments.reconcile` runs it under a
   * leader lock.
   */
  async reconcile(now: Date = this.lookups.now()): Promise<ReconcileSummary> {
    const summary: ReconcileSummary = { checked: 0, changed: 0, errors: 0, expiredPayments: 0, expiredOrders: 0 };
    const since = new Date(now.getTime() - this.cfg.reconcile.maxAgeMs);
    const { batch } = this.cfg.reconcile;
    for (const name of this.deps.drivers.configured()) {
      const driver = this.deps.drivers.driver(name);
      if (!driver.supports('needsPolling')) continue;
      const open = await this.polled(name, ['pending', 'confirming'], since, batch);
      const closed = driver.supports('depositAddress') ? await this.polled(name, ['failed', 'expired'], since, batch - open.length) : [];
      for (const row of [...open, ...closed]) {
        summary.checked += 1;
        try {
          const outcome = await this.apply(name, await driver.fetchStatus(row.providerRef as string, { chargeRef: row.chargeRef, seller: row.seller }));
          if (outcome === 'settled' || outcome === 'updated' || outcome === 'refunded') summary.changed += 1;
        } catch (error) {
          summary.errors += 1;
          this.deps.log?.warn('payments.reconcile.failed', {
            driver: name,
            paymentId: row.id,
            code: error instanceof LaunchwrightError ? error.code : 'error',
            error: messageOf(error),
          });
        }
      }
      const stale = await this.deps.db
        .select()
        .from(payments)
        .where(and(eq(payments.driver, name), inArray(payments.state, ['created', 'pending']), lte(payments.createdAt, since)))
        .limit(this.cfg.reconcile.batch);
      for (const row of stale) summary.expiredPayments += (await this.lookups.expire('payment', row, ['created', 'pending'])) ? 1 : 0;
    }
    const orderCutoff = new Date(now.getTime() - this.cfg.orderTtlMs);
    const pending = await this.deps.db
      .select()
      .from(orders)
      .where(and(eq(orders.state, 'pending'), lte(orders.createdAt, orderCutoff)))
      .limit(this.cfg.reconcile.batch);
    for (const row of pending) summary.expiredOrders += (await this.lookups.expire('order', row, ['pending'])) ? 1 : 0;
    return summary;
  }
}
