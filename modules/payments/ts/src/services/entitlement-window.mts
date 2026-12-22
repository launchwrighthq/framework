// The start of a grant that follows the other rows of its feature, and the locks of a grant.
import type { Db } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';

/** The time of an entitlement. A null `validUntil` has no end. */
export interface EntitlementWindow {
  validFrom: Date;
  validUntil: Date | null;
}

/**
 * Moves `wanted` to the first time where no row of `rows` overlaps it, and keeps its length. A row
 * with no end leaves nothing to follow, so `wanted` then stays as it is. `rows` holds the rows that
 * are not revoked, in the order of `validFrom`.
 *
 * It compares whole windows and not only the row that is in force. Two replicas read two clocks, so
 * the row of a purchase that settles at the same time can start a moment after `wanted`.
 */
export function afterRunning(wanted: EntitlementWindow, rows: readonly EntitlementWindow[]): EntitlementWindow {
  const length = wanted.validUntil === null ? Number.POSITIVE_INFINITY : wanted.validUntil.getTime() - wanted.validFrom.getTime();
  let start = wanted.validFrom.getTime();
  for (const row of rows) {
    if (row.validFrom.getTime() >= start + length) break;
    if (row.validUntil === null) return wanted;
    start = Math.max(start, row.validUntil.getTime());
  }
  return { validFrom: new Date(start), validUntil: wanted.validUntil === null ? null : new Date(start + length) };
}

/** Holds the lock of `parts` until the transaction of `tx` ends. A second holder waits. */
export async function lockGrant(tx: Db, scope: 'once' | 'running', parts: readonly string[]): Promise<void> {
  const key = JSON.stringify([`payments.entitlement.${scope}`, ...parts]);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
}
