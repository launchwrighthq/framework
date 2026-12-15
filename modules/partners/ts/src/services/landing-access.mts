// The landing access of a partner: the doors that its landing links may open and the templates that
// its builder may take. A placement refuses a door outside the doors, and the builder refuses a
// template outside the templates. A change locks the partner row and writes one audit line.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import type { Actor } from '@launchwrighthq/kernel';
import { eq } from 'drizzle-orm';
import { LANDING_DOORS, type LandingDoor, type PartnerRow } from '../schema.mts';
import { landingAccess } from '../schema/landing-access.mts';
import { partnerError } from './errors.mts';
import { lockPartner } from './links-rules.mts';

export interface LandingAccess {
  doors: LandingDoor[];
  /** Null: every template. */
  templates: string[] | null;
}

/** The access of a partner without a row: every door and every template. */
export const OPEN_ACCESS: LandingAccess = { doors: [...LANDING_DOORS], templates: null };

/** The landing access of a partner. */
export async function landingAccessOf(db: Db, partnerId: string): Promise<LandingAccess> {
  const [row] = await db.select({ doors: landingAccess.doors, templates: landingAccess.templates }).from(landingAccess).where(eq(landingAccess.partnerId, partnerId)).limit(1);
  return row === undefined ? { ...OPEN_ACCESS, doors: [...OPEN_ACCESS.doors] } : { doors: LANDING_DOORS.filter((d) => row.doors.includes(d)), templates: row.templates };
}

/** Refuses a door that the access of the partner leaves out: 400 `partners.placement.door`. */
export function refuseDoor(access: LandingAccess, door: LandingDoor | null): void {
  if (door !== null && !access.doors.includes(door)) throw partnerError(400, 'partners.placement.door', `This partner may not use the ${door} door.`, { door, allowed: access.doors });
}

/** Refuses a template that the access of the partner leaves out: 403 `partners.builder.template_denied`. */
export function refuseTemplate(access: LandingAccess, template: string): void {
  if (access.templates !== null && !access.templates.includes(template)) throw partnerError(403, 'partners.builder.template_denied', `This partner may not build with the ${template} template.`, { template, allowed: access.templates });
}

/**
 * Sets the landing access of a partner. A door list is 1 to 3 known doors; `templates` null gives
 * every template back. `known` are the template names of the app. Gives true when a value changed.
 */
export async function setLandingAccess(db: Db, audit: AuditLog, partner: PartnerRow, change: Partial<LandingAccess> & { reason?: string }, known: readonly string[], actor: Actor, now: Date): Promise<boolean> {
  if (change.doors !== undefined && (change.doors.length === 0 || change.doors.some((d) => !LANDING_DOORS.includes(d)))) {
    throw partnerError(400, 'partners.terms.invalid', 'Keep one door at least: web, pwa or telegram.', { field: 'doors' });
  }
  const unknown = change.templates?.find((t) => !known.includes(t));
  if (unknown !== undefined) throw partnerError(400, 'partners.terms.invalid', `No template ${unknown}.`, { field: 'templates', value: unknown });
  return db.transaction(async (tx) => {
    await lockPartner(tx, partner.id);
    const before = await landingAccessOf(tx, partner.id);
    const after: LandingAccess = {
      doors: change.doors === undefined ? before.doors : LANDING_DOORS.filter((d) => change.doors?.includes(d)),
      templates: change.templates === undefined ? before.templates : change.templates === null ? null : [...new Set(change.templates)].sort(),
    };
    if (JSON.stringify(after) === JSON.stringify(before)) return false;
    await tx
      .insert(landingAccess)
      .values({ tenantId: partner.tenantId, partnerId: partner.id, doors: after.doors, templates: after.templates, updatedAt: now })
      .onConflictDoUpdate({ target: landingAccess.partnerId, set: { doors: after.doors, templates: after.templates, updatedAt: now } });
    await audit.record({ actor, action: 'partners.terms.landing_access', entity: 'partners.partner', entityId: partner.id, before: { ...before }, after: { ...after }, tenantId: partner.tenantId, meta: { reason: change.reason ?? null } }, { tx });
    return true;
  });
}
