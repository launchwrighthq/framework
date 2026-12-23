// The feeds of the ledger. The outbox handlers of `payments.settled`, `payments.refunded` and
// `payments.disputed` write share and refund lines as payments change; they read the events by
// name, so `partners` needs no `payments` package. The ledger job runs every minute under a leader
// lock. It writes what a lost or failed event missed, then pays the waiting payments whose rate
// exists now. Every write goes through the unique keys of the ledger, so a replay writes nothing.
import type { Db } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import type { FactHook } from './facts.mts';
import type { DisputedLike, RefundedLike, SettledLike } from './facts-hooks.mts';
import { goalNumberOf } from './facts-kinds.mts';
import type { LedgerService, SharePayment } from './ledger.mts';
import { type PaymentFeed, type RecordedPayment, recoverMissing, runParts } from './ledger-feed.mts';
import type { DisputedPayment, RefundedPayment } from './ledger-reversals.mts';
import { payWaiting } from './ledger-waiting.mts';

export type { PaymentFeed } from './ledger-feed.mts';
export type { RefundedPayment } from './ledger-reversals.mts';

/** The name of the ledger task and of its leader lock. */
export const LEDGER_TASK = 'partners.ledger';
/** How often the ledger job runs. */
export const LEDGER_EVERY_MS = 60_000;
/** How far back the ledger job reads payments. */
export const LEDGER_LOOKBACK_MS = 2 * 86_400_000;

/** The envelope fields that the handlers read: an outbox event of `queue`. */
export interface PaymentEnvelope<P> {
  id: string;
  name: string;
  tenant_id: string | null;
  occurred_at: string;
  payload: P;
}

type ShareFields = Pick<SettledLike, 'paymentId' | 'amount' | 'fee' | 'subject' | 'duplicate' | 'trial' | 'reversed'>;

/** The tenant and the time of an event. */
function placeOf(env: PaymentEnvelope<unknown>): { tenantId: string; at: Date } {
  if (env.tenant_id !== null) return { tenantId: env.tenant_id, at: new Date(env.occurred_at) };
  throw new LaunchwrightError('partners.ledger.tenant', `Event ${env.name} ${env.id} has no tenant.`, { context: { event: env.name, id: env.id } });
}

/** The share payment of a settled payload, or null for an organisation, a duplicate, a trial or a zero amount. */
function sharePayment(p: ShareFields, place: { tenantId: string; at: Date }): SharePayment | null {
  const priceMinor = BigInt(p.amount.minor);
  if (p.subject.type !== 'user' || p.duplicate || p.trial || priceMinor <= 0n) return null;
  return {
    tenantId: place.tenantId,
    paymentId: p.paymentId,
    userId: p.subject.id,
    priceMinor,
    feeMinor: p.fee ? BigInt(p.fee.minor) : null,
    currency: p.amount.currency,
    settledAt: place.at,
    reversed: p.reversed === true,
  };
}

/** The share payment of a settled event, or null for an organisation, a duplicate, a trial or a zero amount. */
export const settledPayment = (env: PaymentEnvelope<ShareFields>): SharePayment | null => sharePayment(env.payload, placeOf(env));

/** The refund of a refunded payload. Null for a part refund that does not name the price. */
function refundOf(p: RefundedLike, place: { tenantId: string; at: Date }): RefundedPayment | null {
  const to = { tenantId: place.tenantId, paymentId: p.paymentId, refundRef: p.refundRef, at: place.at };
  if (p.full) return { ...to, back: 'whole' };
  if (p.paymentAmount === undefined) return null;
  return { ...to, back: { refundedMinor: BigInt(p.refundedTotal.minor), priceMinor: BigInt(p.paymentAmount.minor) } };
}

const disputeOf = (p: DisputedLike, place: { tenantId: string; at: Date }): DisputedPayment => ({
  tenantId: place.tenantId,
  paymentId: p.paymentId,
  disputeRef: p.disputeRef,
  state: p.state,
  userId: p.subject?.type === 'user' ? p.subject.id : null,
  at: place.at,
});

/** Writes the refunds and the dispute of a payment as it is now. What the ledger holds already writes nothing. */
async function replayReversals(ledger: LedgerService, p: RecordedPayment): Promise<void> {
  for (const { at, payload } of p.refunds) {
    const refund = refundOf(payload, { tenantId: p.tenantId, at });
    if (refund !== null) await ledger.refundShare(refund);
  }
  if (p.dispute !== null) await ledger.dispute(disputeOf(p.dispute.payload, { tenantId: p.tenantId, at: p.dispute.at }), { newest: true });
}

/**
 * The outbox handlers of the ledger, by event name. The app adds each one with
 * `outbox.on(name, handler)`. A refund that came before its settlement found no share line, so the
 * settled handler reads the payment again after its share line stands.
 */
export function paymentHandlers(ledger: () => LedgerService): Record<string, (env: PaymentEnvelope<never>) => Promise<void>> {
  const replayNow = async (tenantId: string, paymentId: string): Promise<void> => {
    const now = await ledger().recorded(tenantId, paymentId);
    if (now !== null) await replayReversals(ledger(), now);
  };
  return {
    'payments.settled': async (env: PaymentEnvelope<ShareFields>) => {
      const payment = settledPayment(env);
      if (payment === null) return;
      await ledger().earnShare(payment);
      await replayNow(payment.tenantId, payment.paymentId);
    },
    'payments.refunded': async (env: PaymentEnvelope<RefundedLike>) => {
      const place = placeOf(env);
      const refund = refundOf(env.payload, place);
      if (refund !== null) await ledger().refundShare(refund);
      else await replayNow(place.tenantId, env.payload.paymentId);
    },
    'payments.disputed': async (env: PaymentEnvelope<DisputedLike>) => {
      await ledger().dispute(disputeOf(env.payload, placeOf(env)));
    },
  };
}

/** The fact hook of CPA: a goal fact of a user writes the CPA line of the goal, in the transaction of the fact. */
export function cpaHook(ledger: () => LedgerService): FactHook {
  return {
    name: 'partners.ledger.cpa',
    async recorded(tx, fact) {
      const goalNumber = goalNumberOf(fact.kind);
      if (goalNumber === null || fact.userId === null) return;
      await ledger().earnGoal({ tenantId: fact.tenantId, partnerId: fact.partnerId, goalNumber, userId: fact.userId, at: fact.createdAt }, { tx });
    },
  };
}

/** What one run of the ledger job did. */
export interface LedgerRun {
  /** The payments of the feed that were replayed. */
  recovered: number;
  /** The waiting payments that left `waiting`. */
  paid: number;
}

/**
 * One run of the ledger job. The waiting payments first, which need no feed, then the payments
 * that changed in the last `lookbackMs` and miss a line, a refund line or a dispute. A payment that
 * fails does not stop the others: the run then throws after the last one.
 */
export async function runLedger(db: Db, ledger: LedgerService, feed: PaymentFeed | null, opts: { clock?: Clock; lookbackMs?: number } = {}): Promise<LedgerRun> {
  const to = (opts.clock ?? systemClock).date();
  const from = new Date(to.getTime() - (opts.lookbackMs ?? LEDGER_LOOKBACK_MS));
  const recover = async (p: RecordedPayment): Promise<void> => {
    const payment = sharePayment({ ...p.settled, reversed: false }, { tenantId: p.tenantId, at: p.settledAt });
    if (payment !== null && p.settledAt >= from) await ledger.earnShare(payment);
    await replayReversals(ledger, p);
  };
  // `to` takes the changes of this millisecond too.
  const [paid = 0, recovered = 0] = await runParts(
    () => payWaiting(db, ledger, to),
    async () => (feed === null ? 0 : recoverMissing(feed, { of: 'ledger', from, to: new Date(to.getTime() + 1) }, recover)),
  );
  return { recovered, paid };
}
