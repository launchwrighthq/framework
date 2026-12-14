// The state of a delivery row: open, delivered, failed or closed, and the writes that close many
// rows at once. A row is open until `delivered_at` or `dead_at`. A row closed before a send
// carries `closed_reason`; a row that failed its last attempt carries none and can be sent again.
import type { Db } from '@launchwrighthq/db';
import { and, eq, isNotNull, isNull, type SQL } from 'drizzle-orm';
import { deliveries } from '../schema.mts';

export const DELIVERY_OUTCOMES = ['delivered', 'retrying', 'failed', 'closed'] as const;
export type DeliveryOutcome = (typeof DELIVERY_OUTCOMES)[number];

/** The rows that are still open. */
export const openDeliveries = and(isNull(deliveries.deliveredAt), isNull(deliveries.deadAt)) as SQL;

/** The outcome of a row as the Deliveries page shows it. */
export function outcomeOf(r: { deliveredAt: Date | null; deadAt: Date | null; closedReason: string | null }): DeliveryOutcome {
  if (r.deliveredAt !== null) return 'delivered';
  if (r.deadAt === null) return 'retrying';
  return r.closedReason === null ? 'failed' : 'closed';
}

/** The filter of each outcome. */
export const OUTCOME_WHERE: Record<DeliveryOutcome, SQL> = {
  delivered: isNotNull(deliveries.deliveredAt),
  retrying: openDeliveries,
  failed: and(isNotNull(deliveries.deadAt), isNull(deliveries.closedReason)) as SQL,
  closed: and(isNotNull(deliveries.deadAt), isNotNull(deliveries.closedReason)) as SQL,
};

/** Which rows a close takes: those of one postback, one integration, or one partner. */
export type CloseScope = { postbackId: string } | { integrationId: string } | { partnerId: string };

/** Closes every open row of the scope with `reason`, in the transaction of the caller. Gives the count. */
export async function closeOpenDeliveries(tx: Db, scope: CloseScope, reason: string, at: Date): Promise<number> {
  const owned =
    'postbackId' in scope ? eq(deliveries.postbackId, scope.postbackId) : 'integrationId' in scope ? eq(deliveries.integrationId, scope.integrationId) : eq(deliveries.partnerId, scope.partnerId);
  const closed = await tx
    .update(deliveries)
    .set({ deadAt: at, lastError: reason, closedReason: reason, leaseUntil: null })
    .where(and(owned, openDeliveries))
    .returning({ id: deliveries.id });
  return closed.length;
}
