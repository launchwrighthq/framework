// The tenants of an audience answer. An operator with `audience.read` in a global role reads
// every tenant, or one tenant with `tenant=`. Any other operator reads the tenant of the session,
// or another tenant only with `audience.read` there.
import { rbacActor } from '@launchwrighthq/api';
import { users } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { HttpError, type RequestContext } from '@launchwrighthq/http';
import { RBAC } from '@launchwrighthq/rbac';
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';

const LEAF = 'audience.read';

/** `column in (...tenantIds)`; false for no id. */
export function inTenants(column: SQLWrapper, tenantIds: readonly string[]): SQL {
  if (tenantIds.length === 0) return sql`false`;
  return sql`${column} in (${sql.join(
    tenantIds.map((t) => sql`${t}::uuid`),
    sql`, `,
  )})`;
}

/**
 * The tenants that the request reads: one tenant, or null for every tenant. `requested` is the
 * `tenant=` query value. A tenant that the operator may not read gives 403 `audience.tenant.denied`.
 */
export async function requestTenants(ctx: RequestContext, requested: string | undefined): Promise<readonly string[] | null> {
  const actor = rbacActor(ctx);
  const rbac = ctx.get(RBAC);
  const global = actor.via === 'system' || (await rbac.permissionsOf(actor.userId)).has(LEAF);
  if (requested === undefined) return global ? null : [actor.tenantId];
  if (global || requested === actor.tenantId || (await rbac.can(actor, LEAF, requested))) return [requested];
  throw new HttpError(403, 'audience.tenant.denied', 'You may not read the audience of this tenant.', { context: { tenant: requested } });
}

/** The ids of `tenants`, or of every tenant that has a user when it is null. */
export async function tenantList(db: Db, tenants: readonly string[] | null): Promise<string[]> {
  if (tenants !== null) return [...tenants];
  const rows = (await db.execute(sql`select distinct ${users.tenantId}::text as id from ${users} order by 1`)) as unknown as { rows: Array<{ id: string }> };
  return rows.rows.map((r) => r.id);
}

/** The cache key part of `tenants`. */
export function tenantKey(tenants: readonly string[] | null): string {
  return tenants === null ? 'all' : [...tenants].sort().join(',');
}
