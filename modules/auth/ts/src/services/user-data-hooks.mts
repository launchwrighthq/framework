// The user data hooks that `auth` binds itself: the sessions and the status of the user, and the
// audit rows, whose actor id is a text column that the markers cannot reach.
import { createHash } from 'node:crypto';
import { auditLog } from '@launchwrighthq/audit/schema';
import { type Db, type UserDataHook } from '@launchwrighthq/db';
import { and, eq } from 'drizzle-orm';
import { users } from '../schema/users.mts';
import { sessions, trustedBrowsers } from '../schema/sessions.mts';

/** The status of an erased user. The session guard refuses it, and the purge deletes the row after the grace period. */
export const ERASED = 'erased';

/** The one-way hash that stands for an erased user in the audit rows. One user gives one hash, so the trail stays readable. */
export function erasedActor(userId: string): string {
  return `erased:${createHash('sha256').update(userId).digest('hex')}`;
}

/** Ends the sessions and the trusted browsers of the user, and sets the status `erased`. Restore sets it back to `active`. */
export const authUserDataHook: UserDataHook<Db> = {
  module: 'auth',
  order: 10,
  async erase({ tx, tenantId, userId, now }) {
    await tx.delete(sessions).where(and(eq(sessions.tenantId, tenantId), eq(sessions.userId, userId)));
    await tx.delete(trustedBrowsers).where(eq(trustedBrowsers.userId, userId));
    await tx.update(users).set({ status: ERASED, updatedAt: now }).where(and(eq(users.tenantId, tenantId), eq(users.id, userId)));
  },
  async restore({ tx, tenantId, userId, now }) {
    await tx
      .update(users)
      .set({ status: 'active', updatedAt: now })
      .where(and(eq(users.tenantId, tenantId), eq(users.id, userId), eq(users.status, ERASED)));
  },
};

/** Keeps the audit rows of the user and replaces the user id in them with `erasedActor`. */
export const auditUserDataHook: UserDataHook<Db> = {
  module: 'audit',
  order: 90,
  async export({ tx, tenantId, userId }) {
    return tx.select().from(auditLog).where(and(eq(auditLog.tenantId, tenantId), eq(auditLog.actorId, userId)));
  },
  async erase({ tx, tenantId, userId }) {
    const hash = erasedActor(userId);
    await tx.update(auditLog).set({ actorId: hash }).where(and(eq(auditLog.tenantId, tenantId), eq(auditLog.actorId, userId)));
    await tx.update(auditLog).set({ impersonatorId: hash }).where(and(eq(auditLog.tenantId, tenantId), eq(auditLog.impersonatorId, userId)));
  },
};
