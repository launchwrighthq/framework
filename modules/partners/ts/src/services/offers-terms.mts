// The offer terms of a partner: the offers switch, the lifetime cap and the cap per 24 hours of the
// offers that its links give. The operator sets them on the Terms tab. The offer service reads them
// under the partner row lock at each grant.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import type { Actor } from '@launchwrighthq/kernel';
import { and, eq } from 'drizzle-orm';
import { type PartnerRow, partners } from '../schema.mts';
import { partnerError, partnerMissing } from './errors.mts';

/** The offer terms. A null cap is no cap. */
export type OfferTerms = {
  on: boolean;
  lifetime: number | null;
  perDay: number | null;
};

/** A change of the offer terms. `null` takes a cap away. */
export interface OfferTermsPatch {
  on?: boolean;
  lifetime?: number | null;
  perDay?: number | null;
  reason?: string;
}

/** The largest lifetime cap. */
export const OFFERS_LIFETIME_MAX = 1_000_000;
/** The largest cap per 24 hours. */
export const OFFERS_PER_DAY_MAX = 100_000;

export const offerTermsOf = (p: PartnerRow): OfferTerms => ({ on: p.offersEnabled, lifetime: p.offersMax, perDay: p.offersPerDay });

function checkCap(field: string, value: number | null | undefined, max: number): void {
  if (value === undefined || value === null) return;
  if (!Number.isInteger(value) || value < 1 || value > max) throw partnerError(400, 'partners.terms.invalid', `${field} is a whole number from 1 to ${max}, or blank for no cap.`, { field, value });
}

/**
 * Sets the offers switch and the caps of a live partner under the partner row lock. Writes
 * `partners.terms.offers` when a value changes. Gives the row after the change.
 */
export async function setOfferTerms(db: Db, deps: { audit: () => AuditLog; stamp?: (partnerId: string) => Promise<void> }, p: PartnerRow, patch: OfferTermsPatch, actor: Actor): Promise<PartnerRow> {
  checkCap('offersMax', patch.lifetime, OFFERS_LIFETIME_MAX);
  checkCap('offersPerDay', patch.perDay, OFFERS_PER_DAY_MAX);
  const out = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(partners).where(and(eq(partners.id, p.id), eq(partners.tenantId, p.tenantId))).for('update');
    if (row === undefined || row.status === 'removed') throw partnerMissing(p.slug);
    const before = offerTermsOf(row);
    const next: OfferTerms = { on: patch.on ?? before.on, lifetime: patch.lifetime === undefined ? before.lifetime : patch.lifetime, perDay: patch.perDay === undefined ? before.perDay : patch.perDay };
    if (next.on === before.on && next.lifetime === before.lifetime && next.perDay === before.perDay) return row;
    const [after] = await tx.update(partners).set({ offersEnabled: next.on, offersMax: next.lifetime, offersPerDay: next.perDay }).where(eq(partners.id, p.id)).returning();
    await deps.audit().record({ actor, action: 'partners.terms.offers', entity: 'partners.partner', entityId: p.id, before, after: next, tenantId: p.tenantId, meta: { reason: patch.reason ?? null } }, { tx });
    return after as PartnerRow;
  });
  await deps.stamp?.(p.id);
  return out;
}
