// The reversals that came before their payment: what a settlement reads from the tombstone and the
// stored events of its refs, and how a stored reversal that gave up is tried again.
import type { Db } from '@launchwrighthq/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { type PaymentRow, providerEvents, reversals } from '../schema.mts';
import { eventFromJson } from './stored-events.mts';

export interface EarlierReversal {
  /** True when the refunds cover the whole payment, or a dispute was lost. */
  whole: boolean;
}

/**
 * The refund or the dispute of `payment` that came before it, or null. A stored event that used up
 * its attempts goes back to the retry pass at `now`, because its payment is settled from here on.
 */
export async function takeEarlierReversal(tx: Db, payment: PaymentRow, now: Date): Promise<EarlierReversal | null> {
  const refs = [payment.chargeRef, payment.providerRef].filter((r): r is string => typeof r === 'string' && r !== '');
  if (refs.length === 0) return null;
  const [stone] = await tx
    .select({ kind: reversals.kind })
    .from(reversals)
    .where(and(eq(reversals.driver, payment.driver), inArray(reversals.ref, refs)))
    .limit(1);
  if (stone === undefined) return null;
  // The ref that `processStored` gave the tombstone.
  const ref = sql`coalesce(${providerEvents.event} ->> 'chargeRef', ${providerEvents.event} ->> 'providerRef')`;
  const mine = and(eq(providerEvents.driver, payment.driver), inArray(sql`${providerEvents.event} ->> 'status'`, ['refunded', 'disputed']), inArray(ref, refs));
  const waiting = await tx.select({ event: providerEvents.event }).from(providerEvents).where(mine);
  await tx
    .update(providerEvents)
    .set({ state: 'retry', attempts: 0, nextAt: now })
    .where(and(mine, eq(providerEvents.state, 'unmatched')));
  // Without its stored event, a refund tombstone counts as whole: refunded money earns nothing.
  if (waiting.length === 0) return { whole: stone.kind === 'refund' };
  const parts = new Map<string, bigint>();
  let whole = false;
  for (const row of waiting) {
    const event = eventFromJson(row.event);
    if (event.status === 'disputed') whole ||= event.dispute?.state === 'lost';
    else if (event.refund) parts.set(event.refund.ref, event.refund.amount.minor);
    else whole = true;
  }
  return { whole: whole || [...parts.values()].reduce((sum, minor) => sum + minor, 0n) >= payment.amount };
}
