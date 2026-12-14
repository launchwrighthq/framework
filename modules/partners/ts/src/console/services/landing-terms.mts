// The landing terms of a partner that the operator sets: the builder switch and the generations
// per UTC day. A change locks the partner row, writes the columns and one audit line in one
// transaction; a change to the values in force writes nothing.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import type { Actor } from '@launchwrighthq/kernel';
import { and, eq } from 'drizzle-orm';
import { type PartnerRow, partners } from '../../schema.mts';
import { partnerError, partnerMissing } from '../../services/errors.mts';

/** The most generations per day that a partner may get. */
export const GENERATIONS_MAX = 100;

export interface LandingTerms {
  builder: boolean;
  /** Null: the default of the project. 0 stops new generations. */
  generationsPerDay: number | null;
}

export const landingTermsOf = (p: PartnerRow): LandingTerms => ({ builder: p.landingBuilder, generationsPerDay: p.landingGenerationsPerDay });

/** Sets the landing terms. Gives true when a value changed. */
export async function setLandingTerms(db: Db, audit: AuditLog, p: PartnerRow, change: Partial<LandingTerms> & { reason?: string }, actor: Actor, now: Date): Promise<boolean> {
  const perDay = change.generationsPerDay;
  if (perDay != null && (!Number.isInteger(perDay) || perDay < 0 || perDay > GENERATIONS_MAX)) {
    throw partnerError(400, 'partners.terms.invalid', `Generations per day is 0 to ${GENERATIONS_MAX}, or empty for the default.`, { field: 'generationsPerDay', value: perDay });
  }
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(partners).where(and(eq(partners.id, p.id), eq(partners.tenantId, p.tenantId))).for('update');
    if (row === undefined || row.status === 'removed') throw partnerMissing(p.slug);
    const before = landingTermsOf(row);
    const after: LandingTerms = { builder: change.builder ?? before.builder, generationsPerDay: perDay === undefined ? before.generationsPerDay : perDay };
    if (after.builder === before.builder && after.generationsPerDay === before.generationsPerDay) return false;
    await tx.update(partners).set({ landingBuilder: after.builder, landingGenerationsPerDay: after.generationsPerDay, updatedAt: now }).where(eq(partners.id, p.id));
    await audit.record({ actor, action: 'partners.terms.landings', entity: 'partners.partner', entityId: p.id, before: { ...before }, after: { ...after }, tenantId: p.tenantId, meta: { reason: change.reason ?? null } }, { tx });
    return true;
  });
}
