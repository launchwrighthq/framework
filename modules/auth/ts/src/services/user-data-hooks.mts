// The user data hooks that `auth` binds itself: the sessions, the places and the status of the
// user, the magic links and email codes keyed by the user's email, and the audit rows, whose
// actor id is a text column that the markers cannot reach.
import { createHash } from 'node:crypto';
import { auditLog } from '@launchwrighthq/audit/schema';
import { type Db, type UserDataHook } from '@launchwrighthq/db';
import { and, eq, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import { emailCodes, magicLinks } from '../schema/challenges.mts';
import { devices } from '../schema/devices.mts';
import { events } from '../schema/ledger.mts';
import { users } from '../schema/users.mts';
import { sessions, trustedBrowsers } from '../schema/sessions.mts';

/** The status of an erased user. The session guard refuses it, and the purge deletes the row after the grace period. */
export const ERASED = 'erased';

/** The one-way hash that stands for an erased user in the audit rows. One user gives one hash, so the trail stays readable. */
export function erasedActor(userId: string): string {
  return `erased:${createHash('sha256').update(userId).digest('hex')}`;
}

/** The magic links and email codes of the tenant sent to one of `emails`. */
function sentTo(table: typeof magicLinks | typeof emailCodes, tenantId: string, emails: readonly string[]): SQL | undefined {
  return and(eq(table.tenantId, tenantId), inArray(sql`lower(${table.email})`, [...emails]));
}

/**
 * Ends the sessions and the trusted browsers of the user, deletes the magic links and the email
 * codes sent to the user's emails, empties the places (address and user agent) of the devices and
 * the security events, and sets the status `erased`. A place is a NOT NULL object that the code
 * reads by key, so it becomes `{}`, not JSON null. Restore sets the status back to `active`.
 * Export gives the magic links and the email codes without their token and code hashes.
 */
export const authUserDataHook: UserDataHook<Db> = {
  module: 'auth',
  order: 10,
  async export({ tx, tenantId, emails = [] }) {
    if (emails.length === 0) return { magicLinks: [], emailCodes: [] };
    const link = { id: magicLinks.id, email: magicLinks.email, createdAt: magicLinks.createdAt, expiresAt: magicLinks.expiresAt, usedAt: magicLinks.usedAt };
    const code = { id: emailCodes.id, email: emailCodes.email, attempts: emailCodes.attempts, createdAt: emailCodes.createdAt, expiresAt: emailCodes.expiresAt, usedAt: emailCodes.usedAt };
    return {
      magicLinks: await tx.select(link).from(magicLinks).where(sentTo(magicLinks, tenantId, emails)),
      emailCodes: await tx.select(code).from(emailCodes).where(sentTo(emailCodes, tenantId, emails)),
    };
  },
  async erase({ tx, tenantId, userId, now, emails = [] }) {
    if (emails.length > 0) {
      await tx.delete(magicLinks).where(sentTo(magicLinks, tenantId, emails));
      await tx.delete(emailCodes).where(sentTo(emailCodes, tenantId, emails));
    }
    await tx.delete(sessions).where(and(eq(sessions.tenantId, tenantId), eq(sessions.userId, userId)));
    await tx.delete(trustedBrowsers).where(eq(trustedBrowsers.userId, userId));
    await tx
      .update(devices)
      .set({ firstPlace: {}, lastPlace: {} })
      .where(and(eq(devices.tenantId, tenantId), eq(devices.userId, userId)));
    await tx
      .update(events)
      .set({ place: {} })
      .where(and(eq(events.tenantId, tenantId), eq(events.userId, userId)));
    await tx.update(users).set({ status: ERASED, updatedAt: now }).where(and(eq(users.tenantId, tenantId), eq(users.id, userId)));
  },
  async restore({ tx, tenantId, userId, now }) {
    await tx
      .update(users)
      .set({ status: 'active', updatedAt: now })
      .where(and(eq(users.tenantId, tenantId), eq(users.id, userId), eq(users.status, ERASED)));
  },
};

/** `value` without its `place` key, which `auth` writes with the address of a sign-in. */
function withoutPlace(value: typeof auditLog.before | typeof auditLog.after): SQL {
  return sql`case when jsonb_typeof(${value}) = 'object' then ${value} - 'place' else ${value} end`;
}

/**
 * Keeps the audit rows of the user and replaces the user id in them with `erasedActor`. The rows
 * of requests that the user sent lose their address: `ip`, and `place` in `before` and `after`.
 * In a row where another user impersonated the erased user, the address is the other user's.
 */
export const auditUserDataHook: UserDataHook<Db> = {
  module: 'audit',
  order: 90,
  async export({ tx, tenantId, userId }) {
    return tx.select().from(auditLog).where(and(eq(auditLog.tenantId, tenantId), eq(auditLog.actorId, userId)));
  },
  async erase({ tx, tenantId, userId }) {
    const hash = erasedActor(userId);
    const sentByUser = or(and(eq(auditLog.actorId, userId), isNull(auditLog.impersonatorId)), eq(auditLog.impersonatorId, userId));
    await tx
      .update(auditLog)
      .set({ ip: null, before: withoutPlace(auditLog.before), after: withoutPlace(auditLog.after) })
      .where(and(eq(auditLog.tenantId, tenantId), sentByUser));
    await tx.update(auditLog).set({ actorId: hash }).where(and(eq(auditLog.tenantId, tenantId), eq(auditLog.actorId, userId)));
    await tx.update(auditLog).set({ impersonatorId: hash }).where(and(eq(auditLog.tenantId, tenantId), eq(auditLog.impersonatorId, userId)));
  },
};
