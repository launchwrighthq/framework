// The settlement part of `PaymentService`: one provider status applied to one locked payment in
// the transaction of the caller. Every state change goes through `transition()`, and every event
// goes into the outbox in the same transaction.
import { type Db, scopedQuery, tenantScope } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { writeOutbox } from '@launchwrighthq/queue';
import { eq } from 'drizzle-orm';
import type { PaymentEvent, SettlementProof, SubscriptionUpdate } from '../drivers/payment/contract.mts';
import { paymentDisputed, paymentRefunded, paymentSettled, subscriptionUpdated, type SubscriptionUpdatedPayload } from '../events.mts';
import { type DisputeEntry, type OrderRow, orders, type PaymentRow, payments, type RefundEntry } from '../schema.mts';
import type { Subject } from './entitlements.mts';
import { money } from './money.mts';
import { feeOf } from './payment-fee.mts';
import type { PaymentLookups } from './payment-lookups.mts';
import { disputedPayload, refundedPayload, settledPayload, writePaymentEvent } from './payment-payloads.mts';
import { addDays, SETTLED, subjectOf, TAKES_REFUND } from './payment-rules.mts';
import { takeEarlierReversal } from './payment-tombstones.mts';
import type { ApplyOutcome } from './payment-types.mts';
import { finishRefund } from './payment-writes.mts';
import { claimProof, type ProofCredit, recordCredits } from './proof-credits.mts';
import { canTransition, type OrderState, type PaymentState, transition } from './transition.mts';

export { PROOF_LOCK } from './proof-credits.mts';

function paidThrough(order: OrderRow, now: Date, periodEnd?: Date): Date {
  if (periodEnd) return periodEnd;
  if (order.periodDays === null) throw new LaunchwrightError('payments.period.missing', 'A calendar subscription needs a verified period end.');
  return addDays(now, order.periodDays);
}

export class PaymentSettlement {
  constructor(private readonly base: PaymentLookups) {}

  async applyStatus(tx: Db, name: string, payment: PaymentRow, event: PaymentEvent, proof: SettlementProof | undefined): Promise<ApplyOutcome> {
    switch (event.status) {
      case 'succeeded':
        return this.settle(tx, name, payment, event, proof);
      case 'refunded':
        return this.applyRefund(tx, name, payment, event);
      case 'refund_failed': {
        const refund = event.refund;
        if (!refund || refund.amount.currency !== payment.currency || refund.amount.minor <= 0n) return 'ignored';
        if (await finishRefund(tx, payment.id, refund, 'failed')) return 'updated';
        return 'already';
      }
      case 'disputed':
        return this.applyDispute(tx, name, payment, event);
      case 'pending':
      case 'confirming':
      case 'failed':
      case 'expired': {
        const to: PaymentState = event.status;
        if (payment.state === to) return 'already';
        if (!canTransition('payment', payment.state, to)) return 'ignored';
        await transition(tx, 'payment', payment, payment.state as PaymentState, to, event.chargeRef ? { chargeRef: event.chargeRef } : {});
        return 'updated';
      }
      default:
        return 'ignored';
    }
  }

  /** Settles one locked payment once: payment `succeeded`, order `paid`, entitlements, outbox row. */
  async settle(tx: Db, name: string, payment: PaymentRow, event: PaymentEvent, proof: SettlementProof | undefined): Promise<ApplyOutcome> {
    if (SETTLED.has(payment.state)) return 'already';
    if (!canTransition('payment', payment.state, 'succeeded')) return 'ignored';
    const late = payment.state === 'failed';
    if (late && !this.takesLateFill(name, payment, proof)) return 'ignored';
    const checkout = payment.checkout;
    const take: ProofCredit[] = [];
    const stored = checkout?.kind === 'store' ? await this.storeReceived(tx, name, payment, checkout.productId, event) : await this.moneyReceived(tx, name, payment, event, proof, take);
    if (stored === 'underpaid' || stored === 'mismatch') {
      if (late) this.base.deps.log?.warn('payments.event.refused', { driver: name, paymentId: payment.id, reason: 'the proof does not cover the price' });
      return stored;
    }
    const now = this.base.now();
    const paid = await transition(tx, 'payment', payment, payment.state as PaymentState, 'succeeded', {
      received: stored,
      fee: await feeOf(tx, this.base.deps, payment, event),
      chargeRef: event.chargeRef ?? payment.chargeRef,
      proof: proof?.proof ?? null,
      settledAt: now,
      lastError: null,
    });
    await recordCredits(tx, name, paid.id, paid.currency, take);
    const order = await this.base.lockOrder(tx, paid.orderId);
    if (!order) throw new LaunchwrightError('payments.not-found', `Payment ${paid.id} has no order.`, { context: { paymentId: paid.id } });
    const earlier = await takeEarlierReversal(tx, paid, now);
    let duplicate = true;
    if (canTransition('order', order.state, 'paid')) {
      const sub = event.subscription;
      const paidOrder = await transition(tx, 'order', order, order.state as OrderState, 'paid', {
        paidPaymentId: paid.id,
        paidAt: now,
        ...(sub ? { subscriptionRef: order.subscriptionRef ?? sub.ref, subscriptionState: sub.state, subscriptionPeriodEnd: sub.periodEnd ?? null } : {}),
      });
      // A refund or a dispute came first: the payment settles, but it grants nothing.
      if (earlier !== null) this.base.deps.log?.warn('payments.settle.reversed', { driver: name, orderId: order.id, paymentId: paid.id });
      else await this.grantOrder(tx, paidOrder, sub?.periodEnd);
      duplicate = false;
    } else {
      this.base.deps.log?.warn('payments.settle.duplicate', { driver: name, orderId: order.id, paymentId: paid.id, orderState: order.state });
    }
    await writePaymentEvent(tx, paymentSettled, paid, settledPayload(order, paid, { duplicate, trial: event.trial === true, reversed: earlier?.whole === true }));
    return 'settled';
  }

  /**
   * True when a failed payment can take a success: its driver gives a deposit address, which still
   * takes money after a refund, and an independent proof came with the event. `moneyReceived` then
   * checks that the proof covers the price. Any other success is refused and logged.
   */
  takesLateFill(name: string, payment: PaymentRow, proof: SettlementProof | undefined): boolean {
    const reason = !this.base.driver(name).supports('depositAddress') ? 'the driver has no deposit address' : proof === undefined ? 'the event has no settlement proof' : undefined;
    if (reason === undefined) return true;
    this.base.deps.log?.warn('payments.event.refused', { driver: name, paymentId: payment.id, reason });
    return false;
  }

  /**
   * The amount that a settlement records, from the event or the proof, or `underpaid` when less
   * than the price or another currency arrived. With a proof, the payment records the price and
   * pushes onto `take` what it takes from each piece of the evidence, so a batched fill pays each
   * order once.
   */
  async moneyReceived(tx: Db, name: string, payment: PaymentRow, event: PaymentEvent, proof: SettlementProof | undefined, take: ProofCredit[] = []): Promise<bigint | null | 'underpaid'> {
    const received = proof?.received ?? event.amount;
    if (!received) return null;
    let available = received.minor;
    if (received.currency === payment.currency && proof) {
      const claim = await claimProof(tx, name, payment.id, payment.currency, payment.amount, proof);
      available = claim.available;
      take.push(...claim.take);
    }
    if (received.currency === payment.currency && available >= payment.amount) return proof ? payment.amount : received.minor;
    await this.noteUnsettled(tx, payment, `received ${available} ${received.currency}, expected ${payment.amount} ${payment.currency}`);
    this.base.deps.log?.error('payments.settle.underpaid', { driver: name, paymentId: payment.id, received: available.toString(), currency: received.currency });
    return 'underpaid';
  }

  /**
   * The amount that a store settlement records. A store sells at its own price in the buyer's
   * currency, so the store's check of the product and the period decides, and the payment records
   * the order price, or 0 for a free trial. Another product than the checkout gives `mismatch`.
   */
  async storeReceived(tx: Db, name: string, payment: PaymentRow, productId: string, event: PaymentEvent): Promise<bigint | 'mismatch'> {
    if (event.productId === productId) return event.trial ? 0n : payment.amount;
    await this.noteUnsettled(tx, payment, `product ${event.productId ?? 'none'}, expected ${productId}`);
    this.base.deps.log?.error('payments.settle.product', { driver: name, paymentId: payment.id });
    return 'mismatch';
  }

  /** Writes `last_error`. The same note again writes nothing, so a repeated poll keeps `updated_at`. */
  async noteUnsettled(tx: Db, payment: PaymentRow, note: string): Promise<void> {
    if (payment.lastError === note) return;
    await scopedQuery(tx, payments, tenantScope(payment.tenantId)).update({ lastError: note }, eq(payments.id, payment.id));
  }

  async applyRefund(tx: Db, name: string, payment: PaymentRow, event: PaymentEvent): Promise<ApplyOutcome> {
    if (!TAKES_REFUND.has(payment.state)) {
      this.base.deps.log?.warn('payments.refund.unpaid', { driver: name, paymentId: payment.id, state: payment.state });
      return payment.state === 'refunded' ? 'already' : 'ignored';
    }
    const remaining = payment.amount - payment.refunded;
    const refund = event.refund ?? { ref: event.chargeRef ?? `${payment.id}:rest`, amount: money(payment.currency, remaining) };
    const applied = payment.refunds ?? [];
    if (applied.includes(refund.ref)) return 'already';
    if (refund.amount.currency !== payment.currency) {
      this.base.deps.log?.error('payments.refund.currency', { driver: name, paymentId: payment.id, currency: refund.amount.currency });
      return 'ignored';
    }
    if (refund.amount.minor <= 0n || refund.amount.minor > remaining) {
      throw new LaunchwrightError('payments.refund.amount', 'The refund must be positive and within the remaining amount.');
    }
    const total = payment.refunded + refund.amount.minor;
    await finishRefund(tx, payment.id, refund);
    const full = total >= payment.amount;
    const entry: RefundEntry = { ref: refund.ref, minor: refund.amount.minor.toString(), total: total.toString(), at: this.base.now().toISOString() };
    const patch = { refunded: total, refunds: [...applied, refund.ref], refundLog: [...payment.refundLog, entry] };
    // A part refund leaves an open dispute open: the end of the dispute picks the next state.
    const after = !full && payment.state === 'disputed' ? await this.patchPayment(tx, payment, patch) : await transition(tx, 'payment', payment, payment.state as PaymentState, full ? 'refunded' : 'partially_refunded', patch);
    const order = await this.base.lockOrder(tx, after.orderId);
    if (!order) throw new LaunchwrightError('payments.not-found', `Payment ${after.id} has no order.`, { context: { paymentId: after.id } });
    if (full && order.state === 'paid' && order.paidPaymentId === after.id) {
      await transition(tx, 'order', order, 'paid', 'refunded');
      await this.base.deps.entitlements.revokeSource(tx, order.tenantId, order.id);
    }
    await writePaymentEvent(tx, paymentRefunded, after, refundedPayload(order, after, entry));
    return 'refunded';
  }

  /** Writes columns of a locked payment without a state change. */
  private async patchPayment(tx: Db, payment: PaymentRow, patch: Partial<Pick<PaymentRow, 'refunded' | 'refunds' | 'refundLog' | 'dispute'>>): Promise<PaymentRow> {
    const [row] = await scopedQuery(tx, payments, tenantScope(payment.tenantId)).update(patch, eq(payments.id, payment.id));
    if (!row) throw new LaunchwrightError('payments.not-found', `Payment ${payment.id} is gone.`, { context: { paymentId: payment.id } });
    return row;
  }

  /** A subscription changed state: the order records it, and the entitlements of a paid order follow it. */
  async applySubscription(tx: Db, name: string, event: PaymentEvent, sub: SubscriptionUpdate, payment: PaymentRow | undefined): Promise<ApplyOutcome> {
    const order = await this.base.findSubscriptionOrder(tx, name, event, payment, { lock: true });
    if (!order) return 'unknown';
    if (order.mode !== 'subscription') return 'ignored';
    if (order.subscriptionUpdatedAt && event.occurredAt < order.subscriptionUpdatedAt) return 'ignored';
    if (this.base.relays.has(name) && sub.state === 'active' && sub.periodEnd && order.subscriptionPeriodEnd && sub.periodEnd < order.subscriptionPeriodEnd) return 'ignored';
    await scopedQuery(tx, orders, tenantScope(order.tenantId)).update(
      { subscriptionRef: order.subscriptionRef ?? sub.ref, subscriptionState: sub.state, subscriptionUpdatedAt: event.occurredAt, ...(sub.periodEnd ? { subscriptionPeriodEnd: sub.periodEnd } : {}) },
      eq(orders.id, order.id),
    );
    if (order.state === 'paid') {
      const features = (order.features ?? []).map((f) => f.feature);
      const now = this.base.now();
      if (sub.state === 'active' || sub.state === 'trialing') {
        const until = paidThrough(order, now, sub.periodEnd);
        await this.base.deps.entitlements.setUntil(tx, subjectOf(order), features, 'subscription', order.id, until, { extendOnly: true });
      } else if (sub.state === 'canceled') {
        const end = sub.periodEnd ?? (sub.cancelAtPeriodEnd ? order.subscriptionPeriodEnd : null) ?? now;
        await this.base.deps.entitlements.endSource(tx, order.tenantId, order.id, end);
      }
    }
    const payload: SubscriptionUpdatedPayload = {
      orderId: order.id,
      driver: name,
      subscriptionRef: order.subscriptionRef ?? sub.ref,
      state: sub.state,
      periodEnd: sub.periodEnd ? sub.periodEnd.toISOString() : null,
      subject: { type: order.subjectType as Subject['type'], id: order.subjectId },
    };
    await writeOutbox(tx, { name: subscriptionUpdated.name, tenantId: order.tenantId, payload });
    return 'updated';
  }

  /**
   * A dispute of one locked payment. `open` moves a paid payment to `disputed`. `won` moves it back.
   * `lost` moves it to `refunded`, and the order to `refunded` with its entitlements revoked. The
   * payment keeps the newest dispute, so an `open` that comes after the end of its dispute does nothing.
   */
  async applyDispute(tx: Db, name: string, payment: PaymentRow, event: PaymentEvent): Promise<ApplyOutcome> {
    const dispute = event.dispute ?? { ref: event.chargeRef ?? payment.id, state: 'open' as const };
    const entry: DisputeEntry = { ref: dispute.ref, state: dispute.state, at: this.base.now().toISOString() };
    let after: PaymentRow;
    if (dispute.state === 'open') {
      if (payment.state === 'disputed' || (payment.dispute?.ref === dispute.ref && payment.dispute.state !== 'open')) return 'already';
      if (!canTransition('payment', payment.state, 'disputed')) return 'ignored';
      after = await transition(tx, 'payment', payment, payment.state as PaymentState, 'disputed', { dispute: entry });
    } else if (dispute.state === 'won') {
      if (payment.state !== 'disputed') {
        if (payment.dispute?.ref !== dispute.ref) await this.patchPayment(tx, payment, { dispute: entry });
        return 'already';
      }
      after = await transition(tx, 'payment', payment, 'disputed', payment.refunded > 0n ? 'partially_refunded' : 'succeeded', { dispute: entry });
    } else {
      if (payment.state === 'refunded') return 'already';
      if (!canTransition('payment', payment.state, 'refunded')) return 'ignored';
      after = await transition(tx, 'payment', payment, payment.state as PaymentState, 'refunded', { refunded: payment.amount, dispute: entry });
    }
    const order = await this.base.lockOrder(tx, after.orderId);
    if (!order) throw new LaunchwrightError('payments.not-found', `Payment ${after.id} has no order.`, { context: { paymentId: after.id } });
    if (dispute.state === 'lost' && order.state === 'paid' && order.paidPaymentId === after.id) {
      await transition(tx, 'order', order, 'paid', 'refunded');
      await this.base.deps.entitlements.revokeSource(tx, order.tenantId, order.id);
    }
    await writePaymentEvent(tx, paymentDisputed, after, disputedPayload(order, after, entry));
    return 'disputed';
  }

  async grantOrder(tx: Db, order: OrderRow, periodEnd: Date | undefined): Promise<void> {
    const features = order.features ?? [];
    if (features.length === 0) return;
    const subject = subjectOf(order);
    const now = this.base.now();
    if (order.mode === 'subscription') {
      const until = paidThrough(order, now, periodEnd);
      await this.base.deps.entitlements.setUntil(tx, subject, features.map((f) => f.feature), 'subscription', order.id, until, { extendOnly: true });
      return;
    }
    // One order of the features for every settlement: each grant holds the lock of its feature until the commit.
    for (const f of [...features].sort((a, b) => (a.feature < b.feature ? -1 : 1))) {
      const window = f.days ? { validUntil: addDays(now, f.days), after: 'running' as const } : { validUntil: null };
      await this.base.deps.entitlements.grant({ subject, feature: f.feature, source: 'order', sourceRef: order.id, validFrom: now, ...window }, tx);
    }
  }
}
