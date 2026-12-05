// The role grants of two users that become one: the `rbac` fold hook of `auth`
// calls it in the transaction of the merge step.
import { eq, inArray } from 'drizzle-orm';
import type { Db } from '@launchwrighthq/db';
import { userRoles } from '../schema.mts';

/**
 * Moves the role assignments of `from` to `into` as a union: an assignment that `into` holds
 * already (same role, same tenant or both global) is dropped, every other one moves. Safe to run
 * twice: the second run finds no row of `from`. Gives the count of moved rows.
 */
export async function foldRoleGrants(tx: Db, from: string, into: string): Promise<number> {
  if (from === into) return 0;
  const held = await tx.select({ roleId: userRoles.roleId, tenantId: userRoles.tenantId }).from(userRoles).where(eq(userRoles.userId, into));
  const rows = await tx.select({ id: userRoles.id, roleId: userRoles.roleId, tenantId: userRoles.tenantId }).from(userRoles).where(eq(userRoles.userId, from));
  const duplicate = rows.filter((r) => held.some((h) => h.roleId === r.roleId && h.tenantId === r.tenantId)).map((r) => r.id);
  if (duplicate.length > 0) await tx.delete(userRoles).where(inArray(userRoles.id, duplicate));
  const moved = await tx.update(userRoles).set({ userId: into }).where(eq(userRoles.userId, from)).returning({ id: userRoles.id });
  return moved.length;
}
