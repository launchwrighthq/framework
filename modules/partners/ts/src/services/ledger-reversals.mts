// What takes money of a payment back: the values of its next refund line, the refunded sum of a
// payment that waits for a rate, and the disputes. Each function runs in the transaction of the caller.
import type { Db } from '@launchwrighthq/db';
import { and, eq, lt, ne } from 'drizzle-orm';
import { type DisputeState, ledger, type PaymentDisputeRow, paymentDisputes, unearned } from '../schema.mts';
import { partOf, type TakenBack } from './ledger-base.mts';

/** A refund of a payment, or its lost dispute. */
export interface RefundedPayment {
  tenantId: string;
  paymentId: string;
  /** The refund or the dispute, as the payment provider names it. */
  refundRef: string;
  /** What all refunds took so far, this one included. */
  back: TakenBack;
  at: Date;
}

/** A change of a dispute. */
export interface DisputedPayment {
  tenantId: string;
  paymentId: string;
  disputeRef: string;
  state: DisputeState;
  /** The user who paid. With it, a dispute that comes before the settlement is kept. */
  userId: string | null;
  at: Date;
}

/** What a refund changes: the partner, and the refund line to insert. `line` null: a waiting payment took the refund. */
export interface RefundChange {
  partnerId: string;
  line: (typeof ledger.$inferInsert & { kind: 'refund' }) | null;
}

/** The partner that holds the share line of a payment, or its row in `partners.unearned`. Null: the ledger does not know the payment. */
export async function earnerOf(db: Db, tenantId: string, paymentId: string): Promise<string | null> {
  const [line] = await db
    .select({ id: ledger.partnerId })
    .from(ledger)
    .where(and(eq(ledger.tenantId, tenantId), eq(ledger.paymentId, paymentId), eq(ledger.kind, 'share')));
  if (line !== undefined) return line.id;
  const [row] = await db
    .select({ id: unearned.partnerId })
    .from(unearned)
    .where(and(eq(unearned.tenantId, tenantId), eq(unearned.paymentId, paymentId)));
  return row?.id ?? null;
}

/**
 * What refund `r` changes. The row of `partners.unearned` and the share line are locked in this
 * order, so two refunds of one payment follow each other. A waiting row keeps the refunded sum.
 * Null: the ledger holds nothing of the payment, or its refund lines cover `r` already.
 */
export async function refundChange(tx: Db, r: RefundedPayment): Promise<RefundChange | null> {
  const [waiting] = await tx
    .select()
    .from(unearned)
    .where(and(eq(unearned.tenantId, r.tenantId), eq(unearned.paymentId, r.paymentId)))
    .for('update');
  if (waiting?.state === 'waiting') {
    const refunded = partOf(waiting.priceMinor, r.back);
    if (refunded <= waiting.refundedMinor) return null;
    const closed = refunded >= waiting.priceMinor ? { state: 'closed', resolvedAt: r.at } : {};
    await tx
      .update(unearned)
      .set({ refundedMinor: refunded, ...closed })
      .where(and(eq(unearned.tenantId, r.tenantId), eq(unearned.id, waiting.id)));
    return { partnerId: waiting.partnerId, line: null };
  }
  const ofPayment = and(eq(ledger.tenantId, r.tenantId), eq(ledger.paymentId, r.paymentId));
  const [share] = await tx
    .select()
    .from(ledger)
    .where(and(ofPayment, eq(ledger.kind, 'share')))
    .for('update');
  if (share === undefined) return null;
  const earlier = await tx
    .select()
    .from(ledger)
    .where(and(ofPayment, eq(ledger.kind, 'refund')));
  const taken = earlier.reduce((n, l) => n - BigInt(l.amountMinor), 0n);
  const amount = partOf(BigInt(share.amountMinor), r.back) - taken;
  if (amount <= 0n) return null;
  const baseTaken = earlier.reduce((n, l) => n + (l.baseMinor ?? 0n), 0n);
  // A provider can give a refund and a dispute one name. The number of the line keeps the key free.
  const refundRef = earlier.some((l) => l.refundRef === r.refundRef) ? `${r.refundRef}#${earlier.length + 1}` : r.refundRef;
  const { tenantId, partnerId, currency, paymentId, baseCurrency, baseKind, rate, rateDay, rateSource, userId, termsId } = share;
  return {
    partnerId,
    line: {
      kind: 'refund',
      amountMinor: -Number(amount),
      refundRef,
      baseMinor: share.baseMinor === null ? null : partOf(share.baseMinor, r.back) - baseTaken,
      earnedAt: r.at,
      availableAt: r.at,
      ...{ tenantId, partnerId, currency, paymentId, baseCurrency, baseKind, rate, rateDay, rateSource, userId, termsId },
    },
  };
}

/** Writes the state of a dispute. A decided dispute never opens again, and a lost one stays lost. */
export async function markDispute(tx: Db, d: DisputedPayment): Promise<void> {
  const decidedAt = d.state === 'open' ? null : d.at;
  const insert = tx.insert(paymentDisputes).values({ tenantId: d.tenantId, paymentId: d.paymentId, disputeRef: d.disputeRef, state: d.state, openedAt: d.at, decidedAt });
  if (d.state === 'open') {
    await insert.onConflictDoNothing();
    return;
  }
  await insert.onConflictDoUpdate({
    target: [paymentDisputes.tenantId, paymentDisputes.paymentId, paymentDisputes.disputeRef],
    set: { state: d.state, decidedAt },
    setWhere: d.state === 'won' ? eq(paymentDisputes.state, 'open') : ne(paymentDisputes.state, 'lost'),
  });
}

/**
 * Ends the open disputes that came before dispute `d` of the payment. A payment takes one dispute
 * at a time, and a lost one takes the whole payment, so an older one with a successor was won.
 */
export async function endOlderDisputes(tx: Db, d: DisputedPayment): Promise<void> {
  await tx
    .update(paymentDisputes)
    .set({ state: 'won', decidedAt: d.at })
    .where(
      and(
        eq(paymentDisputes.tenantId, d.tenantId),
        eq(paymentDisputes.paymentId, d.paymentId),
        eq(paymentDisputes.state, 'open'),
        ne(paymentDisputes.disputeRef, d.disputeRef),
        lt(paymentDisputes.openedAt, d.at),
      ),
    );
}

/** The lost dispute of a payment, or null. */
export async function lostDisputeOf(tx: Db, tenantId: string, paymentId: string): Promise<PaymentDisputeRow | null> {
  const [row] = await tx
    .select()
    .from(paymentDisputes)
    .where(and(eq(paymentDisputes.tenantId, tenantId), eq(paymentDisputes.paymentId, paymentId), eq(paymentDisputes.state, 'lost')))
    .limit(1);
  return row ?? null;
}
