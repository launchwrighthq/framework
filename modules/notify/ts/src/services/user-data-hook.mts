// The user data hook of `notify`. A notification without a tenant gives rows with a NULL
// `tenant_id`, and the erasure of `auth` matches the tenant of the user, so it misses them. The
// hook matches the user id alone, as the fold hook does.
import { type Db, erasableTables, eraseRows, type UserDataHook } from '@launchwrighthq/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { deliveries, digestItems, inbox, quietWindows, subscriptions } from '../schema.mts';

/** The rows of `userId` without a tenant: the export of `auth` reads the rows of the user's tenant. */
async function rowsWithoutTenant(tx: Db, userId: string): Promise<Record<string, unknown[]>> {
  return {
    subscriptions: await tx
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.userId, userId), isNull(subscriptions.tenantId))),
    deliveries: await tx
      .select()
      .from(deliveries)
      .where(and(eq(deliveries.userId, userId), isNull(deliveries.tenantId))),
    digestItems: await tx
      .select()
      .from(digestItems)
      .where(and(eq(digestItems.userId, userId), isNull(digestItems.tenantId))),
    inbox: await tx
      .select()
      .from(inbox)
      .where(and(eq(inbox.userId, userId), isNull(inbox.tenantId))),
  };
}

/**
 * The hook (`order` 60):
 * - `export` gives the rows of the user that have no tenant.
 * - `erase` deletes the push subscriptions, the pending deliveries, the digest items, the inbox and
 *   the quiet window of the user, and wipes the personal columns of the other deliveries. The
 *   preferences and the mutes stay: they hold no personal data. A pending send job finds no row and
 *   does nothing.
 * - No `restore`: a user who comes back subscribes again.
 */
export const notifyUserDataHook: UserDataHook<Db> = {
  module: 'notify',
  order: 60,
  export: ({ tx, userId }) => rowsWithoutTenant(tx, userId),
  async erase({ tx, userId, now }) {
    await tx.delete(subscriptions).where(eq(subscriptions.userId, userId));
    await tx.delete(deliveries).where(and(eq(deliveries.userId, userId), eq(deliveries.state, 'pending')));
    await tx.delete(digestItems).where(eq(digestItems.userId, userId));
    await tx.delete(inbox).where(eq(inbox.userId, userId));
    await tx.delete(quietWindows).where(eq(quietWindows.userId, userId));
    for (const t of erasableTables([deliveries])) await eraseRows(tx, t, sql`${sql.identifier('user_id')} = ${userId}`, now);
  },
};
