// The broadcast terms of a partner: the broadcasts switch and the cap of requests per UTC day. The
// operator sets them on the Terms tab. Off: the Broadcasts pages, routes and API entries answer 404
// to the partner, and a send that is under way stops at its next page.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import type { Actor } from '@launchwrighthq/kernel';
import { and, eq } from 'drizzle-orm';
import { type PartnerRow, partners } from '../schema.mts';
import { partnerError, partnerMissing } from './errors.mts';

/** A change of the broadcast terms. `perDay` null gives the default cap back; 0 stops requests. */
export interface BroadcastTermsPatch {
  on?: boolean;
  perDay?: number | null;
  reason?: string;
}

/** The largest cap of requests per UTC day. */
export const BROADCASTS_PER_DAY_MAX = 50;

/**
 * Sets the broadcasts switch and the daily cap of a live partner under the partner row lock. Writes
 * `partners.terms.broadcasts` when a value changes. Gives the row after the change.
 */
export async function setBroadcastTerms(db: Db, deps: { audit: () => AuditLog; stamp?: (partnerId: string) => Promise<void> }, p: PartnerRow, patch: BroadcastTermsPatch, actor: Actor): Promise<PartnerRow> {
  const perDay = patch.perDay;
  if (perDay !== undefined && perDay !== null && (!Number.isInteger(perDay) || perDay < 0 || perDay > BROADCASTS_PER_DAY_MAX)) {
    throw partnerError(400, 'partners.terms.broadcasts_per_day', `The daily cap of broadcasts is a whole number from 0 to ${BROADCASTS_PER_DAY_MAX}.`, { perDay });
  }
  const out = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(partners).where(and(eq(partners.id, p.id), eq(partners.tenantId, p.tenantId))).for('update');
    if (row === undefined || row.status === 'removed') throw partnerMissing(p.slug);
    const next = { broadcastsEnabled: patch.on ?? row.broadcastsEnabled, broadcastsPerDay: perDay === undefined ? row.broadcastsPerDay : perDay };
    if (next.broadcastsEnabled === row.broadcastsEnabled && next.broadcastsPerDay === row.broadcastsPerDay) return row;
    const [after] = await tx.update(partners).set(next).where(eq(partners.id, p.id)).returning();
    const before = { on: row.broadcastsEnabled, perDay: row.broadcastsPerDay };
    await deps.audit().record(
      { actor, action: 'partners.terms.broadcasts', entity: 'partners.partner', entityId: p.id, before, after: { on: next.broadcastsEnabled, perDay: next.broadcastsPerDay }, tenantId: p.tenantId, meta: { reason: patch.reason ?? null } },
      { tx },
    );
    return after as PartnerRow;
  });
  await deps.stamp?.(p.id);
  return out;
}
