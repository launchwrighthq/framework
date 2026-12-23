// Orders, checkouts, webhooks, settlement, refunds, subscriptions and the reconcile pass.
// `PaymentService` is the facade over the composed parts in `payment-*.mts`. To change one method,
// wrap the service with `container.decorate(PAYMENTS, ...)`.
import { type Db, pageWindow, scopedQuery, tenantScope, type WriteOptions } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Actor } from '@launchwrighthq/rbac';
import { and, desc, eq } from 'drizzle-orm';
import type { CheckoutResult, PaymentDriver, PaymentEvent, StorePurchase } from '../drivers/payment/contract.mts';
import { type OrderRow, orders, type PaymentRow, payments, refundRequests, writeClaims } from '../schema.mts';
import { LIST_LIMITS } from './entitlements.mts';
import { type MerchantMigration, migrateMerchant } from './merchant-migration.mts';
import { money, sameMoney } from './money.mts';
import { PaymentCheckout } from './payment-checkout.mts';
import { PaymentEvents } from './payment-events.mts';
import { PaymentLookups } from './payment-lookups.mts';
import { PaymentReconcile } from './payment-reconcile.mts';
import { jsonRow, REFUNDABLE } from './payment-rules.mts';
import { PaymentSettlement } from './payment-settlement.mts';
import type {
  ApplyOutcome,
  CheckoutRequest,
  CheckoutReservation,
  CheckoutStarted,
  EventRetrySummary,
  MerchantIdentity,
  OrderFilter,
  Paged,
  PaymentDeps,
  PaymentFilter,
  PaymentServiceConfig,
  ReconcileSummary,
  RelayOperations,
  RetryOptions,
  RetryStarted,
  SubscribeRequest,
} from './payment-types.mts';
import { PaymentWebhooks } from './payment-webhooks.mts';
import { claimedWrite, refundOperation, savedRefund } from './payment-writes.mts';
import { settledAfter, type SettledPage, type SettledQuery } from './settled-payments.mts';

export { CHARGE_LOCK } from './payment-events.mts';
export { jsonRow, normalizeHeaders, notSettled } from './payment-rules.mts';
export { PROOF_LOCK } from './payment-settlement.mts';
export type {
  ApplyOutcome,
  CheckoutRequest,
  CheckoutReservation,
  CheckoutStarted,
  EventRetrySummary,
  MerchantIdentity,
  OrderFilter,
  Paged,
  PaymentDeps,
  PaymentFeeHook,
  PaymentFeeInput,
  PaymentFilter,
  PaymentServiceConfig,
  ReconcileSummary,
  RelayOperations,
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
  private readonly reconciler: PaymentReconcile;

  constructor(deps: PaymentDeps, cfg?: PaymentServiceConfig) {
    this.lookups = new PaymentLookups(deps, cfg);
    this.settlement = new PaymentSettlement(this.lookups);
    this.events = new PaymentEvents(this.lookups, this.settlement);
    this.webhooks = new PaymentWebhooks(this.lookups, this.events);
    this.checkouts = new PaymentCheckout(this.lookups);
    this.reconciler = new PaymentReconcile(this.lookups, this.events);
  }

  private get deps(): PaymentDeps {
    return this.lookups.deps;
  }

  /** A configured driver. Throws `payments.driver.unknown` for any other name. */
  driver(name: string): PaymentDriver {
    return this.lookups.driver(name);
  }

  /** Reserve a connection for the relay during application boot. */
  registerRelay(name: string, operations: RelayOperations): void {
    this.driver(name);
    if (this.lookups.relays.has(name)) throw new LaunchwrightError('payments.relay.duplicate', 'A relay already owns this connection.');
    this.lookups.relays.set(name, operations);
  }

  async pinMerchant(name: string, identity: MerchantIdentity, { tx }: { tx: Db }): Promise<void> {
    await this.lookups.pinMerchant(name, identity, { tx });
  }

  migrateMerchant(actor: Actor, name: string, identity: MerchantIdentity, opts: { expected?: string; reason?: string } = {}): Promise<MerchantMigration> {
    return migrateMerchant(this.lookups, actor, name, identity, opts);
  }

  async relayDetail(order: OrderRow): Promise<{ store: string; connection: string; delivery: string } | undefined> {
    const detail = await this.lookups.relays.get(order.driver)?.detail(order.tenantId, order.id);
    return detail && { ...detail, connection: order.driver };
  }

  /** Open a provider portal with the verified driver of an order in the actor's tenant. */
  async customerPortalUrl(actor: Actor, orderId: string, customerRef: string, returnUrl: string): Promise<string> {
    await this.lookups.authorize(actor, 'payments.refund');
    const order = await this.lookups.requireOrder(actor.tenantId, orderId);
    await this.lookups.checkDirect(order.driver);
    const driver = this.driver(order.driver);
    if (!driver.customerPortalUrl) throw new LaunchwrightError('payments.capability', 'This payment provider has no customer portal.');
    return driver.customerPortalUrl(customerRef, returnUrl);
  }

  /** Reserve an order, its first payment and the checkout event in the caller's transaction. */
  reserveCheckout(req: CheckoutRequest & { periodDays?: number | null }, opts: { tx: Db }): Promise<CheckoutReservation> {
    return this.checkouts.reserve(req, opts);
  }

  /** Bind the verified provider response without repeating the network call. */
  completeCheckout(tenantId: string, paymentId: string, result: CheckoutResult, opts: { tx: Db }): Promise<PaymentRow> {
    return this.checkouts.complete(tenantId, paymentId, result, opts);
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

  webhookResponse(name: string, raw: Uint8Array, headers: Headers): Promise<{ ok: true; outcome: string; eventId?: string }> {
    return this.webhooks.response(name, raw, headers);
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
  async refund(actor: Actor, paymentId: string, amount?: bigint | number, reason?: string, requestId?: string): Promise<{ status: 'succeeded' | 'pending'; payment: PaymentRow }> {
    await this.lookups.authorize(actor, 'payments.refund');
    const before = await this.lookups.requirePayment(actor.tenantId, paymentId);
    const partial = amount === undefined ? undefined : money(before.currency, amount);
    const operation = refundOperation(before, partial?.minor, reason, requestId);
    const relay = this.lookups.relays.get(before.driver);
    if (relay && requestId) return relay.refund(actor, paymentId, partial?.minor, reason, requestId);
    const status = relay ? undefined : await savedRefund(this.deps.db, operation);
    if (status) return { status, payment: await this.lookups.requirePayment(actor.tenantId, paymentId) };
    if (!REFUNDABLE.has(before.state)) {
      throw new LaunchwrightError('payments.refund.state', `Payment ${paymentId} is ${before.state}. Only a paid payment can be refunded.`, { context: { paymentId, state: before.state } });
    }
    const remaining = before.amount - before.refunded;
    if (partial && (partial.minor <= 0n || partial.minor > remaining)) {
      throw new LaunchwrightError('payments.refund.amount', `A refund of payment ${paymentId} is 1 to ${remaining} minor units.`, { context: { paymentId } });
    }
    if (relay) return relay.refund(actor, paymentId, partial?.minor, reason, operation.operationId);
    const driver = this.driver(before.driver);
    const refund = driver.refund?.bind(driver);
    if (!driver.supports('refunds') || !refund) {
      throw new LaunchwrightError('payments.capability', `Driver "${before.driver}" has no refunds.`, { context: { driver: before.driver } });
    }
    const { operationId } = operation;
    const requested = partial ?? money(before.currency, remaining);
    const original = before.providerRef ? before : await this.originalPayment(before);
    const result = await claimedWrite(this.lookups, before, { kind: 'refund', ...operation, amount: requested.minor }, () => refund({
      paymentId: original.id,
      providerRef: original.providerRef ?? '',
      chargeRef: before.chargeRef,
      seller: before.seller,
      ...(reason ? { reason } : {}),
      ...(partial || before.refunded > 0n || driver.name === 'payment-relay' ? { amount: requested } : {}),
      idempotencyKey: operationId,
    }));
    if (result.amount && !sameMoney(result.amount, requested)) {
      throw new LaunchwrightError('payments.refund.mismatch', 'The refund result differs from the reserved amount.');
    }
    const confirmed: PaymentEvent | undefined =
      result.status === 'succeeded' && result.ref
        ? {
            ...(before.providerRef ? { providerRef: before.providerRef } : { chargeRef: before.chargeRef ?? '' }),
            status: 'refunded',
            refund: { ref: result.ref, amount: requested },
            occurredAt: this.lookups.now(),
            raw: result,
          }
        : undefined;
    const after = await this.deps.db.transaction(async (tx) => {
      const locked = await this.lookups.lockPayment(tx, before.id);
      if (!locked) throw new LaunchwrightError('payments.not-found', `Payment ${paymentId} does not exist in this tenant.`, { context: { id: paymentId } });
      // Some providers confirm the write without returning a reference. A verified
      // refund may already have arrived while this payment held its only claim.
      const applied = result.ref
        ? locked.refunds.includes(result.ref)
        : locked.refunds.length === before.refunds.length + 1 && locked.refunded - before.refunded === requested.minor;
      if (applied) {
        await tx.delete(writeClaims).where(eq(writeClaims.operationId, operationId));
        await tx.update(refundRequests).set({ status: 'succeeded' }).where(eq(refundRequests.operationId, operationId));
      } else await tx.update(writeClaims).set({ reference: result.ref ?? null }).where(eq(writeClaims.operationId, operationId));
      if (confirmed) await this.settlement.applyStatus(tx, before.driver, locked, confirmed, undefined);
      const row = confirmed ? ((await this.lookups.lockPayment(tx, before.id)) ?? locked) : locked;
      await this.lookups.recordAudit(actor, 'payments.refund', 'payments.payment', row.id, row.tenantId, jsonRow(before), jsonRow(row), reason ? { reason } : undefined, { db: tx });
      return { payment: row, status: confirmed || applied ? 'succeeded' as const : 'pending' as const };
    });
    return after;
  }

  private async originalPayment(payment: PaymentRow): Promise<PaymentRow> {
    const order = await this.lookups.requireOrder(payment.tenantId, payment.orderId);
    return order.paidPaymentId ? this.lookups.requirePayment(order.tenantId, order.paidPaymentId) : payment;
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
    const relay = this.lookups.relays.get(order.driver);
    if (relay) return relay.cancel(actor, orderId, { atPeriodEnd });
    const driver = this.driver(order.driver);
    const cancel = driver.cancelSubscription?.bind(driver);
    if (!cancel) throw new LaunchwrightError('payments.capability', `Driver "${order.driver}" cannot cancel a subscription.`, { context: { driver: order.driver } });
    const first = order.paidPaymentId ? await this.getPayment(order.tenantId, order.paidPaymentId) : undefined;
    if (!first) throw new LaunchwrightError('payments.subscription.none', 'This subscription has no paid payment.');
    const ref = order.subscriptionRef;
    const operationId = `cancel:${first.id}:${atPeriodEnd ? 'end' : 'now'}`;
    const [existing] = await this.deps.db.select().from(writeClaims).where(eq(writeClaims.operationId, operationId));
    if (existing?.reference === ref) return;
    await claimedWrite(this.lookups, first, { kind: 'cancel', operationId }, () => cancel(ref, { atPeriodEnd, seller: first.seller, paymentId: first.id }));
    await this.deps.db.transaction(async (tx) => {
      await tx.update(writeClaims).set({ reference: ref }).where(eq(writeClaims.operationId, operationId));
      await this.lookups.recordAudit(actor, 'payments.subscription.cancel', 'payments.order', order.id, order.tenantId, jsonRow(order), { atPeriodEnd }, undefined, { db: tx });
    });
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

  /**
   * One page of the settled payments of every tenant, with their refunds and disputes, by their last
   * change. A job that repairs what a lost event missed reads it, so it checks no permission.
   */
  settledAfter(query: SettledQuery = {}): Promise<SettledPage> {
    return settledAfter(this.deps.db, query);
  }

  /**
   * One reconcile pass over the payments of the `needsPolling` drivers and the stale orders. See
   * `PaymentReconcile.reconcile`. The job `payments.reconcile` runs it under a leader lock.
   */
  reconcile(now: Date = this.lookups.now()): Promise<ReconcileSummary> {
    return this.reconciler.reconcile(now);
  }
}
