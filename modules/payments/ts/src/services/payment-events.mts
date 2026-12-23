// The event part of `PaymentService`: one provider event (a status, a renewal, a pre-checkout
// question or a store purchase) finds its payment and runs the settlement part in one transaction.
import { type Db, lockClass, scopedQuery, tenantScope, withTx, type WriteOptions } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { dedupeInbound, writeOutbox } from '@launchwrighthq/queue';
import { sql } from 'drizzle-orm';
import type { PaymentEvent, SettlementProof, StorePurchase } from '../drivers/payment/contract.mts';
import { paymentSettled, type PaymentSettledPayload } from '../events.mts';
import { type OrderRow, payments } from '../schema.mts';
import type { Subject } from './entitlements.mts';
import { money, moneyJson } from './money.mts';
import { notSettled, PAYABLE, SETTLED, UUID } from './payment-rules.mts';
import { type PaymentLookups, referenceConflict } from './payment-lookups.mts';
import type { PaymentSettlement } from './payment-settlement.mts';
import type { ApplyOutcome } from './payment-types.mts';
import { transition } from './transition.mts';

/** The advisory lock class of one charge ref, so a renewal or a store purchase writes one payment row. */
export const CHARGE_LOCK = lockClass('payments.charge');

async function lockReferences(tx: Db, name: string, event: PaymentEvent): Promise<void> {
  const refs = [event.chargeRef, event.subscription && `sub:${event.subscription.ref}`];
  for (const ref of refs) {
    if (ref) await tx.execute(sql`select pg_advisory_xact_lock(${CHARGE_LOCK}::int4, hashtext(${`${name}:${ref}`}))`);
  }
}

export class PaymentEvents {
  constructor(
    private readonly base: PaymentLookups,
    private readonly settlement: PaymentSettlement,
  ) {}

  /**
   * Applies one provider event. A hint is read again with `fetchStatus` first. A success with
   * `verifySettlement` needs the independent proof. The state changes, the inbound dedupe row and
   * the outbox row commit in one transaction, with the payment row locked, so two deliveries of
   * one event (or a webhook and a poll) settle once.
   */
  async apply(name: string, input: PaymentEvent, opts: { eventId?: string } & WriteOptions = {}): Promise<ApplyOutcome> {
    if (opts.tx) return new PaymentEvents(withTx(this.base, opts.tx, 'deps.db'), this.settlement).apply(name, input, { ...opts, tx: undefined });
    const driver = this.base.driver(name);
    let event = input;
    let eventId = opts.eventId;
    if (event.hint) {
      if (!event.providerRef) return 'ignored';
      event = await driver.fetchStatus(event.providerRef);
      // The truth was read again, and settlement is idempotent by state, so no dedupe here.
      eventId = undefined;
    }
    if (event.paymentId || this.base.deps.drivers.factoryName(name) === 'payment-relay') {
      if (!event.providerRef || !event.paymentId) throw referenceConflict();
      const owner = await this.base.findPayment(this.base.deps.db, name, { providerRef: event.providerRef }, { lock: false });
      if (!owner) throw notSettled(name, 'the checkout has no provider reference yet');
      if (event.paymentId !== owner.id) throw referenceConflict();
    }
    if (event.precheck) return this.precheck(name, event);
    if (event.renewal) return this.applyRenewal(name, event, eventId);
    const found = await this.base.findPayment(this.base.deps.db, name, event, { lock: false });
    if (found && event.orderId && found.orderId !== event.orderId) throw referenceConflict();
    const order = found || !event.subscription ? undefined : await this.base.findSubscriptionOrder(this.base.deps.db, name, event, undefined, { lock: false });
    const reversal = event.status === 'refunded' || event.status === 'disputed';
    if (!found && event.status === 'succeeded' && event.providerRef) {
      const expected = order ?? (event.orderId ? await this.unpaidOrderOf(name, event) : undefined);
      if (expected) throw notSettled(name, 'the checkout has no matching provider reference yet', { orderId: expected.id });
    }
    if (reversal && found && !SETTLED.has(found.state)) {
      throw notSettled(name, `payment ${found.id} is ${found.state}`, { paymentId: found.id, state: found.state });
    }
    if (!found && !order) {
      const waiting = reversal ? await this.unpaidOrderOf(name, event) : undefined;
      if (waiting) throw notSettled(name, `order ${waiting.id} is ${waiting.state}`, { orderId: waiting.id, state: waiting.state });
      this.base.deps.log?.warn('payments.event.unknown', { driver: name, providerRef: event.providerRef, chargeRef: event.chargeRef, status: event.status });
      return 'unknown';
    }
    let proof: SettlementProof | null | undefined;
    if (found && event.status === 'succeeded' && driver.verifySettlement && !SETTLED.has(found.state)) {
      // Outside the transaction: a chain read must not hold a row lock.
      proof = await driver.verifySettlement(event, { currency: found.currency, minor: found.amount });
      if (proof === null) return 'unconfirmed';
    }
    return this.base.deps.db.transaction(async (tx) => {
      if (eventId !== undefined && !(await dedupeInbound(tx, `payments.${name}`, eventId))) return 'duplicate';
      await lockReferences(tx, name, event);
      let outcome: ApplyOutcome = 'ignored';
      const payment = found ? await this.base.lockPayment(tx, found.id) : undefined;
      if (payment && event.chargeRef) {
        const holder = await this.base.findByCharge(tx, name, event.chargeRef);
        const lateDeposit = payment.state === 'failed' && driver.supports('depositAddress') && proof != null;
        if ((holder && holder.id !== payment.id) || (payment.chargeRef && event.chargeRef !== payment.chargeRef && !lateDeposit)) throw referenceConflict();
      }
      if (payment && event.subscription) await this.base.findSubscriptionOrder(tx, name, event, payment, { lock: true });
      if (payment && event.status === 'succeeded') this.checkRelayAmount(name, event, payment);
      if (payment && event.status) outcome = await this.settlement.applyStatus(tx, name, payment, event, proof ?? undefined);
      if (event.subscription && (!event.status || outcome === 'settled')) {
        const current = payment ? await this.base.lockPayment(tx, payment.id) : undefined;
        const updated = await this.settlement.applySubscription(tx, name, event, event.subscription, current);
        if (!event.status) outcome = updated;
      }
      return outcome;
    });
  }

  private checkRelayAmount(name: string, event: PaymentEvent, expected: { currency: string; amount: bigint }): void {
    const relay = this.base.relays.has(name) || this.base.deps.drivers.factoryName(name) === 'payment-relay';
    if (relay && (event.amount?.currency !== expected.currency || event.amount.minor !== expected.amount)) {
      throw new LaunchwrightError('payments.amount.mismatch', 'The payment does not match the reserved price.');
    }
  }

  /**
   * A store purchase that the app posts: the driver reads it from the store, and the payment of
   * `purchase.providerRef` settles. A purchase that another payment already holds settles nothing
   * (`already`). Throws `payments.purchase.unverified` when the store does not confirm it.
   */
  async confirmPurchase(name: string, purchase: StorePurchase): Promise<ApplyOutcome> {
    await this.base.checkDirect(name);
    const driver = this.base.driver(name);
    if (!driver.supports('storePurchase') || !driver.verifyPurchase) {
      throw new LaunchwrightError('payments.capability', `Driver "${name}" takes no store purchase.`, { context: { driver: name } });
    }
    const event = await driver.verifyPurchase(purchase);
    if (event.providerRef !== purchase.providerRef || event.status !== 'succeeded' || !event.chargeRef) {
      throw new LaunchwrightError('payments.purchase.unverified', `The ${name} purchase does not pay payment ${purchase.providerRef}.`, { context: { driver: name } });
    }
    const holder = await this.base.findByCharge(this.base.deps.db, name, event.chargeRef);
    if (holder && holder.providerRef !== purchase.providerRef) {
      this.base.deps.log?.warn('payments.purchase.taken', { driver: name, paymentId: holder.id });
      return 'already';
    }
    return this.apply(name, event);
  }

  /**
   * A renewal charge: a new payment row for `chargeRef` on the paid order of the subscription,
   * the subscription update, and a `payments.settled` row with `renewal: true`. A renewal of an
   * order that is not paid yet throws `payments.not_settled`.
   */
  async applyRenewal(name: string, event: PaymentEvent, eventId: string | undefined): Promise<ApplyOutcome> {
    const chargeRef = event.chargeRef;
    if (!chargeRef) {
      this.base.deps.log?.warn('payments.renewal.no_charge', { driver: name, providerRef: event.providerRef });
      return 'ignored';
    }
    const first = event.providerRef ? await this.base.findPayment(this.base.deps.db, name, { providerRef: event.providerRef }, { lock: false }) : undefined;
    const order = await this.base.findSubscriptionOrder(this.base.deps.db, name, event, first, { lock: false });
    if (!order) {
      if (first && !SETTLED.has(first.state)) throw notSettled(name, `payment ${first.id} is ${first.state}`, { paymentId: first.id });
      const waiting = await this.unpaidOrderOf(name, event);
      if (waiting) throw notSettled(name, `order ${waiting.id} is ${waiting.state}`, { orderId: waiting.id });
      this.base.deps.log?.warn('payments.event.unknown', { driver: name, chargeRef, subscription: event.subscription?.ref });
      return 'unknown';
    }
    if (order.state === 'pending' || order.state === 'expired') throw notSettled(name, `order ${order.id} is ${order.state}`, { orderId: order.id });
    return this.base.deps.db.transaction(async (tx) => {
      if (eventId !== undefined && !(await dedupeInbound(tx, `payments.${name}`, eventId))) return 'duplicate';
      await lockReferences(tx, name, event);
      const holder = await this.base.findByCharge(tx, name, chargeRef);
      if (holder && holder.orderId !== order.id) throw referenceConflict();
      if (holder) return 'already';
      const locked = await this.base.lockOrder(tx, order.id);
      if (!locked) throw new LaunchwrightError('payments.not-found', `Order ${order.id} is gone.`, { context: { orderId: order.id } });
      if (locked.mode !== 'subscription' || (locked.subscriptionRef && event.subscription && locked.subscriptionRef !== event.subscription.ref)) throw referenceConflict();
      this.checkRelayAmount(name, event, locked);
      const amount = event.amount ?? money(locked.currency, locked.amount);
      const seller = first?.seller ?? (locked.paidPaymentId ? (await this.base.lockPayment(tx, locked.paidPaymentId))?.seller : null) ?? null;
      const [row] = await scopedQuery(tx, payments, tenantScope(locked.tenantId)).insert({ orderId: locked.id, driver: name, amount: amount.minor, currency: amount.currency, chargeRef, seller });
      if (!row) throw new LaunchwrightError('payments.payment.insert', 'The insert of a renewal payment returned no row.');
      const now = this.base.now();
      const paid = await transition(tx, 'payment', row, 'created', 'succeeded', { received: amount.minor, settledAt: now });
      const sub = event.subscription ?? { ref: locked.subscriptionRef ?? chargeRef, state: 'active' as const };
      if (await this.settlement.reversed(tx, name, paid, event)) this.base.deps.log?.warn('payments.settle.reversed', { driver: name, orderId: locked.id, paymentId: paid.id });
      else await this.settlement.applySubscription(tx, name, event, sub, paid);
      const payload: PaymentSettledPayload = {
        orderId: locked.id,
        paymentId: paid.id,
        driver: name,
        providerRef: null,
        amount: moneyJson(amount),
        subject: { type: locked.subjectType as Subject['type'], id: locked.subjectId },
        mode: locked.mode as PaymentSettledPayload['mode'],
        duplicate: false,
        renewal: true,
        trial: false,
      };
      await writeOutbox(tx, { name: paymentSettled.name, tenantId: paid.tenantId, payload });
      return 'settled';
    });
  }

  /** An order of this driver that the event names and that is not paid yet: the event came first. */
  async unpaidOrderOf(name: string, event: PaymentEvent): Promise<OrderRow | undefined> {
    const byId =
      event.orderId && UUID.test(event.orderId) ? await this.base.findSubscriptionOrder(this.base.deps.db, name, { ...event, subscription: undefined } as PaymentEvent, undefined, { lock: false }) : undefined;
    const order = byId ?? (event.subscription ? await this.base.findSubscriptionOrder(this.base.deps.db, name, event, undefined, { lock: false }) : undefined);
    return order && PAYABLE.has(order.state) ? order : undefined;
  }

  async precheck(name: string, event: PaymentEvent): Promise<ApplyOutcome> {
    const ask = event.precheck as NonNullable<PaymentEvent['precheck']>;
    const payment = await this.base.findPayment(this.base.deps.db, name, event, { lock: false });
    const order = payment ? await this.base.getOrder(payment.tenantId, payment.orderId) : undefined;
    const ok =
      payment !== undefined &&
      (payment.state === 'created' || payment.state === 'pending') &&
      order !== undefined &&
      (order.state === 'pending' || order.state === 'expired') &&
      (event.amount === undefined || (event.amount.currency === payment.currency && event.amount.minor === payment.amount));
    if (ok) {
      await ask.approve();
      return 'approved';
    }
    await ask.reject('This order can no longer be paid.');
    return 'rejected';
  }
}
