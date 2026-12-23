// The role grants of two users that become one: the `rbac` fold hook of `auth`
// calls it in the transaction of the merge step.
import { eq } from 'drizzle-orm';
import type { Db } from '@launchwrighthq/db';
import { userRoles } from '../schema.mts';

/**
 * Moves the role assignments of `from` to `into` as a union: an assignment that `into` holds
 * already (same role, same tenant or both global) is dropped, every other one moves with its id. The
 * insert skips a row that another call gives `into` at the same time, where an update would fail on
 * the unique key. Safe to run twice: the second run finds no row of `from`. Gives the count of moved
 * rows.
 */
export async function foldRoleGrants(tx: Db, from: string, into: string): Promise<number> {
  if (from === into) return 0;
  const rows = await tx.delete(userRoles).where(eq(userRoles.userId, from)).returning();
  if (rows.length === 0) return 0;
  const moved = await tx
    .insert(userRoles)
    .values(rows.map((r) => ({ ...r, userId: into })))
    .onConflictDoNothing()
    .returning({ id: userRoles.id });
  return moved.length;
}
