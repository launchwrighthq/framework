// The checkout part of `PaymentService`: a new order and payment, the driver's checkout, and
// another payment attempt on an open order. A new order writes `payments.checkout_started` to the
// outbox in its transaction; a retry on an open order writes none.
import { currentTenant, type Db, scopedQuery, tenantScope } from '@launchwrighthq/db';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { writeOutbox } from '@launchwrighthq/queue';
import { and, count, desc, eq, gt, isNotNull, sql } from 'drizzle-orm';
import { type CheckoutInput, type CheckoutResult, checkLimits, type PaymentDriver } from '../drivers/payment/contract.mts';
import { checkoutStarted, type CheckoutStartedPayload } from '../events.mts';
import { merchantQuarantine, type OrderRow, orders, type PaymentRow, payments, type StoredCheckout } from '../schema.mts';
import { checkFeature, checkSubject } from './entitlements.mts';
import { type Money, money, moneyJson } from './money.mts';
import { type PaymentLookups, referenceConflict } from './payment-lookups.mts';
import { DEFAULT_QUOTES, HOUR_MS, PAYABLE, storedOf, uncertainWrite, UUID } from './payment-rules.mts';
import type { CheckoutRequest, CheckoutReservation, CheckoutStarted, RetryOptions, RetryStarted, SubscribeRequest } from './payment-types.mts';
import { transition } from './transition.mts';

export class PaymentCheckout {
  constructor(private readonly base: PaymentLookups) {}

  /** Creates an order and a payment, then the driver's checkout. The price is copied onto the order. */
  async checkout(req: CheckoutRequest): Promise<CheckoutStarted> {
    const { driver, name, amount } = this.prepare(req);
    if (!driver.supports('hostedCheckout') && !driver.supports('depositAddress') && !driver.supports('storePurchase')) {
      throw new LaunchwrightError('payments.capability', `Driver "${name}" has no checkout.`, { context: { driver: name } });
    }
    checkLimits(driver, amount);
    return this.start(driver, name, req, amount, 'payment', null, (input) => driver.createCheckout(input));
  }

  /** Creates a subscription order and its first checkout. */
  async subscribe(req: SubscribeRequest): Promise<CheckoutStarted> {
    const { driver, name, amount } = this.prepare(req);
    if (!Number.isInteger(req.periodDays) || req.periodDays < 1 || req.periodDays > 3650) {
      throw new LaunchwrightError('payments.period.invalid', 'periodDays must be an integer from 1 to 3650.', { context: { periodDays: req.periodDays } });
    }
    const create = driver.createSubscription?.bind(driver);
    if (!driver.supports('subscriptions') || !create) {
      throw new LaunchwrightError('payments.capability', `Driver "${name}" has no subscriptions.`, { context: { driver: name } });
    }
    checkLimits(driver, amount, req.periodDays);
    return this.start(driver, name, req, amount, 'subscription', req.periodDays, (input) => create({ ...input, periodDays: req.periodDays }));
  }

  /**
   * A new payment attempt on an order that is still payable (`pending` or `expired`), for example
   * with another chain or asset. An open payment of the same method younger than `quotes.reuseMs`
   * is given back without a provider call (`reused`). Otherwise the order takes a new payment and
   * checkout, at most `quotes.perOrderPerHour` an hour (`payments.quote.limit`). An earlier payment
   * stays valid and still settles the order when it pays. In the frame of a tenant, an order of another
   * tenant is `payments.not-found`.
   */
  async retry(orderId: string, method: string | undefined, opts: RetryOptions = {}): Promise<RetryStarted> {
    if (!UUID.test(orderId)) throw new LaunchwrightError('payments.not-found', `Order ${orderId} does not exist.`, { context: { orderId } });
    const tenantId = currentTenant();
    const [existing] = await this.base.deps.db.select({ driver: orders.driver }).from(orders)
      .where(and(eq(orders.id, orderId), tenantId === undefined ? undefined : tenantScope(tenantId).of(orders)));
    if (!existing) throw new LaunchwrightError('payments.not-found', `Order ${orderId} does not exist.`, { context: { orderId } });
    await this.base.checkDirect(existing.driver);
    if (opts.ui === 'embed' && !this.base.driver(existing.driver).supports('embeddedCheckout')) throw new LaunchwrightError('payments.capability', 'This driver has no embedded checkout.');
    const quotes = this.base.cfg.quotes ?? DEFAULT_QUOTES;
    const now = this.base.now();
    const claimed = await this.base.deps.db.transaction(async (tx) => {
      const order = await this.base.lockOrder(tx, orderId);
      const tenant = currentTenant();
      if (!order || (tenant !== undefined && order.tenantId !== tenant)) throw new LaunchwrightError('payments.not-found', `Order ${orderId} does not exist.`, { context: { orderId } });
      if (!PAYABLE.has(order.state)) {
        throw new LaunchwrightError('payments.order.not_payable', `Order ${orderId} is ${order.state}. Only a pending or expired order takes another payment.`, {
          context: { orderId, state: order.state },
        });
      }
      const unfinished = await scopedQuery(tx, payments, tenantScope(order.tenantId)).first(eq(payments.orderId, orderId), eq(payments.state, 'created'));
      if (unfinished) throw new LaunchwrightError('payments.checkout.uncertain', 'Resolve the previous checkout before another attempt.');
      const sameMethod = method === undefined ? sql`${payments.method} is null` : eq(payments.method, method);
      const [open] = await tx
        .select()
        .from(payments)
        .where(and(eq(payments.orderId, orderId), sameMethod, eq(payments.state, 'pending'), isNotNull(payments.checkout), gt(payments.createdAt, new Date(now.getTime() - quotes.reuseMs))))
        .orderBy(desc(payments.createdAt))
        .limit(1);
      if (open && quotes.reuseMs > 0 && (!open.expiresAt || open.expiresAt.getTime() > now.getTime())) return { order, payment: open, reused: true };
      const [recent] = await tx
        .select({ n: count() })
        .from(payments)
        .where(and(eq(payments.orderId, orderId), gt(payments.createdAt, new Date(now.getTime() - HOUR_MS))));
      if ((recent?.n ?? 0) >= quotes.perOrderPerHour) {
        throw new LaunchwrightError('payments.quote.limit', `Order ${orderId} took ${quotes.perOrderPerHour} payment attempts in the last hour.`, {
          context: { orderId, limit: quotes.perOrderPerHour },
        });
      }
      // The service clock stamps the row, so the reuse window and the cap read one clock.
      const [p] = await scopedQuery(tx, payments, tenantScope(order.tenantId)).insert({ orderId, driver: order.driver, amount: order.amount, currency: order.currency, method: method ?? null, createdAt: now });
      if (!p) throw new LaunchwrightError('payments.payment.insert', 'The insert of a payment returned no row.');
      return { order, payment: p, reused: false };
    });
    if (claimed.reused) return { ...claimed, checkout: claimed.payment.checkout as StoredCheckout };
    const { order, payment } = claimed;
    const driver = this.base.driver(order.driver);
    const seller = (await this.base.paymentsOf(order.tenantId, order.id)).find((row) => row.seller !== null)?.seller ?? null;
    const input: CheckoutInput = {
      orderId: order.id,
      idempotencyKey: payment.id,
      amount: money(order.currency, order.amount),
      title: order.title,
      ...(method ? { method } : {}),
      customer: opts.customer ?? {},
      ...(opts.returnUrls ? { returnUrls: opts.returnUrls } : {}),
      ...(order.planRef ? { planRef: order.planRef } : {}),
      ...(order.metadata?.lw_product && order.metadata.lw_plan
        ? { offer: { product: order.metadata.lw_product, plan: order.metadata.lw_plan, title: order.title, buyer: order.subjectId } }
        : {}),
      ...(order.metadata ? { metadata: order.metadata } : {}),
      ...(opts.ui ? { ui: opts.ui } : {}),
      ...(seller ? { seller } : {}),
    };
    const create = order.mode === 'subscription' ? driver.createSubscription?.bind(driver) : undefined;
    const started = await this.startPayment(driver, order.driver, order, payment, input, (i) => (create ? create({ ...i, periodDays: order.periodDays ?? 30 }) : driver.createCheckout(i)));
    return { order, payment: started.payment, checkout: storedOf(started.result), reused: false };
  }

  prepare(req: CheckoutRequest): { driver: PaymentDriver; name: string; amount: Money } {
    const name = req.driver ?? this.base.deps.drivers.configured()[0] ?? '';
    const driver = this.base.driver(name);
    checkSubject(req.subject);
    if (typeof req.title !== 'string' || req.title.trim() === '') {
      throw new LaunchwrightError('payments.title.invalid', 'A checkout needs a title.', { context: { driver: name } });
    }
    for (const f of req.features ?? []) {
      checkFeature(f.feature);
      if (f.days !== undefined && (!Number.isInteger(f.days) || f.days < 1)) {
        throw new LaunchwrightError('payments.feature.invalid', `The days of feature "${f.feature}" must be a positive integer.`, { context: { feature: f.feature } });
      }
    }
    if (req.ui === 'embed' && !driver.supports('embeddedCheckout')) {
      throw new LaunchwrightError('payments.capability', `Driver "${name}" has no embedded checkout.`, { context: { driver: name } });
    }
    if (driver.supports('storePurchase') && !req.planRef) {
      throw new LaunchwrightError('payments.plan.required', `Driver "${name}" sells store products: the checkout needs planRef, the product id.`, { context: { driver: name } });
    }
    return { driver, name, amount: money(req.price.currency, req.price.minor) };
  }

  async reserve(req: CheckoutRequest & { periodDays?: number | null }, { tx }: { tx: Db }): Promise<CheckoutReservation> {
    const { driver, name, amount } = this.prepare(req);
    const mode = req.periodDays === undefined ? 'payment' : 'subscription';
    if (!driver.supports(mode === 'payment' ? 'hostedCheckout' : 'subscriptions')) throw new LaunchwrightError('payments.capability', 'This connection cannot sell this offer.');
    if (req.periodDays != null && (!Number.isInteger(req.periodDays) || req.periodDays < 1 || req.periodDays > 3650)) {
      throw new LaunchwrightError('payments.period.invalid', 'periodDays must be an integer from 1 to 3650.');
    }
    checkLimits(driver, amount, req.periodDays ?? undefined);
    return this.insert(tx, req, name, amount, mode, req.periodDays ?? null);
  }

  private async insert(tx: Db, req: CheckoutRequest, name: string, amount: Money, mode: 'payment' | 'subscription', periodDays: number | null): Promise<CheckoutReservation> {
    const [o] = await scopedQuery(tx, orders, tenantScope(req.subject.tenantId)).insert({
      subjectType: req.subject.type,
      subjectId: req.subject.id,
      mode,
      driver: name,
      amount: amount.minor,
      currency: amount.currency,
      title: req.title,
      features: req.features ?? [],
      periodDays,
      planRef: req.planRef ?? null,
      metadata: req.offer ? { ...req.metadata, lw_product: req.offer.product, lw_plan: req.offer.plan } : (req.metadata ?? null),
    });
    if (!o) throw new LaunchwrightError('payments.order.insert', 'The insert of an order returned no row.');
    const [p] = await scopedQuery(tx, payments, tenantScope(req.subject.tenantId)).insert({
      orderId: o.id,
      driver: name,
      amount: amount.minor,
      currency: amount.currency,
      method: req.method ?? null,
      seller: req.seller ?? null,
      createdAt: this.base.now(),
    });
    if (!p) throw new LaunchwrightError('payments.payment.insert', 'The insert of a payment returned no row.');
    const payload: CheckoutStartedPayload = { orderId: o.id, paymentId: p.id, driver: name, amount: moneyJson(amount), subject: { type: req.subject.type, id: req.subject.id }, mode };
    await writeOutbox(tx, { name: checkoutStarted.name, tenantId: req.subject.tenantId, payload });
    return { order: o, payment: p };
  }

  async complete(tenantId: string, paymentId: string, result: CheckoutResult, { tx }: { tx: Db }): Promise<PaymentRow> {
    const payment = await this.base.lockPayment(tx, paymentId);
    if (!payment || payment.tenantId !== tenantId) throw new LaunchwrightError('payments.not-found', 'This payment does not exist in this tenant.');
    if (!result.providerRef.trim()) throw referenceConflict();
    const [unresolved] = await tx.select().from(merchantQuarantine).where(eq(merchantQuarantine.paymentId, payment.id));
    if (unresolved) throw new LaunchwrightError('payments.merchant.unverified', 'Review the historical payment before binding any reference.');
    if (payment.providerRef !== null) {
      if (payment.providerRef !== result.providerRef) throw referenceConflict();
      return payment;
    }
    const holder = await this.base.findPayment(tx, payment.driver, result, { lock: false });
    if (holder) throw referenceConflict();
    return transition(tx, 'payment', payment, 'created', 'pending', {
      providerRef: result.providerRef, checkout: storedOf(result), expiresAt: result.kind === 'store' ? null : (result.expiresAt ?? null),
    });
  }

  async start(
    driver: PaymentDriver,
    name: string,
    req: CheckoutRequest,
    amount: Money,
    mode: 'payment' | 'subscription',
    periodDays: number | null,
    call: (input: CheckoutInput) => Promise<CheckoutResult>,
  ): Promise<CheckoutStarted> {
    await this.base.checkDirect(name);
    const { order, payment: created } = await this.base.deps.db.transaction((tx) => this.insert(tx, req, name, amount, mode, periodDays));

    const input: CheckoutInput = {
      orderId: order.id,
      idempotencyKey: created.id,
      amount,
      title: req.title,
      ...(req.description ? { description: req.description } : {}),
      ...(req.method ? { method: req.method } : {}),
      customer: req.customer ?? {},
      ...(req.returnUrls ? { returnUrls: req.returnUrls } : {}),
      ...(req.planRef ? { planRef: req.planRef } : {}),
      ...(req.offer ? { offer: { ...req.offer, title: req.title, buyer: req.subject.id } } : {}),
      ...(req.metadata ? { metadata: req.metadata } : {}),
      ...(req.ui ? { ui: req.ui } : {}),
      ...(req.seller ? { seller: req.seller } : {}),
    };
    const started = await this.startPayment(driver, name, order, created, input, call);
    return { order, payment: started.payment, checkout: started.result };
  }

  /** Calls the driver for one created payment, then moves it to `pending` with the stored checkout. */
  async startPayment(
    driver: PaymentDriver,
    name: string,
    order: OrderRow,
    payment: PaymentRow,
    input: CheckoutInput,
    call: (input: CheckoutInput) => Promise<CheckoutResult>,
  ): Promise<{ payment: PaymentRow; result: CheckoutResult }> {
    let result: CheckoutResult;
    try {
      result = await call(input);
    } catch (cause) {
      if (uncertainWrite(cause, driver.name)) {
        throw new LaunchwrightError('payments.checkout.uncertain', 'The checkout result is unknown. Check the original operation before retrying.', {
          cause, context: { driver: name, orderId: order.id, paymentId: payment.id },
        });
      }
      const lastError = cause instanceof LaunchwrightError ? cause.code : messageOf(cause).slice(0, 300);
      await transition(this.base.deps.db, 'payment', payment, 'created', 'failed', { lastError });
      throw new LaunchwrightError('payments.checkout.failed', `Driver "${name}" could not start the checkout of order ${order.id}.`, {
        cause,
        context: { driver: name, orderId: order.id, paymentId: payment.id },
      });
    }
    if (result.kind === 'store' && !driver.supports('storePurchase')) {
      throw new LaunchwrightError('payments.capability', `Driver "${name}" gave a store checkout without storePurchase.`, { context: { driver: name } });
    }
    const started = await this.base.deps.db.transaction((tx) => this.complete(order.tenantId, payment.id, result, { tx }));
    return { payment: started, result };
  }
}
