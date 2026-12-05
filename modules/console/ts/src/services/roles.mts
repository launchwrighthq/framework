// The roles and admins pages, over the read API of `rbac`. `RBAC` checks `roles.read` and the
// grant rules, so the console never reads the rbac tables itself.
import type { Actor } from '@launchwrighthq/kernel';
import { OWNER_ROLE_ID, type RbacService } from '@launchwrighthq/rbac';
import type { AdminView, Paged, RoleView } from './wire.mts';

export interface AdminQuery {
  /** Part of a user id. */
  q?: string | undefined;
  page: number;
  pageSize: number;
}

/** The roles of the actor's tenant (global roles and the tenant's own), with their leaves. */
export async function listRoles(rbac: RbacService, actor: Actor): Promise<RoleView[]> {
  return (await rbac.listRoles(actor)).map((r) => ({ ...r, owner: r.id === OWNER_ROLE_ID }));
}

/**
 * The users that hold a role in the actor's tenant (a tenant assignment or a global one), one
 * entry per user, sorted by user id. `q` keeps the user ids that hold it.
 */
export async function listAdmins(rbac: RbacService, actor: Actor, query: AdminQuery): Promise<Paged<AdminView>> {
  const roles = await rbac.listRoles(actor);
  const members = await Promise.all(roles.map((r) => rbac.roleMembers(actor, r.id)));
  const byUser = new Map<string, AdminView>();
  roles.forEach((role, i) => {
    for (const m of members[i] ?? []) {
      if (query.q && !m.userId.toLowerCase().includes(query.q.toLowerCase())) continue;
      const entry = byUser.get(m.userId) ?? { userId: m.userId, roles: [] };
      const global = m.tenantId === null;
      if (!entry.roles.some((x) => x.id === role.id && x.global === global)) {
        entry.roles.push({ id: role.id, slug: role.slug, label: role.label, tenantId: role.tenantId, global });
      }
      byUser.set(m.userId, entry);
    }
  });
  const all = [...byUser.values()].sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0));
  const start = (query.page - 1) * query.pageSize;
  return { rows: all.slice(start, start + query.pageSize), total: all.length };
}
