// The accounts of one person: the kept user and every user that a merge folded into it. A merge
// leaves the personal columns of the folded user in its row, so an export or an erasure of the
// person covers all of them.
import type { Db } from '@launchwrighthq/db';
import { and, eq, inArray, isNotNull, notInArray, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { devices, visitors } from '../schema/devices.mts';
import { users } from '../schema/users.mts';

/**
 * The ids of the person: `userId` first, then every user whose `merged_into_id` leads to it. With
 * `lock`, each row is locked, so no session and no merge joins the person before the commit. Empty
 * when the tenant has no such user.
 */
export async function accountsOf(db: Db, tenantId: string, userId: string, mode: 'lock' | 'read'): Promise<string[]> {
  const rowsOf = (match: SQL): Promise<Array<{ id: string }>> => {
    const query = db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), match))
      .orderBy(users.id);
    return mode === 'lock' ? query.for('update').execute() : query.execute();
  };
  const ids = new Set<string>();
  let fresh = await rowsOf(eq(users.id, userId));
  while (fresh.length > 0) {
    for (const { id } of fresh) ids.add(id);
    const found = await rowsOf(
      inArray(
        users.mergedIntoId,
        fresh.map((r) => r.id),
      ),
    );
    fresh = found.filter((r) => !ids.has(r.id));
  }
  return [...ids];
}

/**
 * Deletes the visitors that belong to the users of `owners`, before those users go. The foreign key
 * would only empty `user_id`, and the next person who signs in on that browser would get the first
 * touch and the referral. A device of another user on that browser stays and loses the visitor.
 */
export async function deleteVisitorsOf(db: Db, owners: SQL): Promise<number> {
  const ownersIn = (tenantId: AnyPgColumn) =>
    db
      .select({ id: users.id })
      .from(users)
      .where(and(owners, eq(users.tenantId, tenantId)));
  const theirs = db
    .select({ id: visitors.id })
    .from(visitors)
    .where(and(eq(visitors.tenantId, devices.tenantId), inArray(visitors.userId, ownersIn(visitors.tenantId))));
  await db
    .update(devices)
    .set({ visitorId: null })
    .where(and(inArray(devices.visitorId, theirs), isNotNull(devices.userId), notInArray(devices.userId, ownersIn(devices.tenantId))));
  const gone = await db
    .delete(visitors)
    .where(inArray(visitors.userId, ownersIn(visitors.tenantId)))
    .returning({ id: visitors.id });
  return gone.length;
}
