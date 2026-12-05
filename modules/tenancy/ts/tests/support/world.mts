// A PGlite database with the tenancy and rbac tables, the default tenant, and an rbac store.
import { type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { type Actor, createPermissionRegistry, rbacPermissions, RbacStore, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { domains, seedDefaultTenant, tenancyPermissions, tenants } from '../../src/index.mts';

export const SYSTEM: Actor = { userId: 'system', tenantId: DEFAULT_TENANT_ID, via: 'system' };

export interface TestWorld {
  db: Db;
  rbac: RbacStore;
  /** An actor that holds `leaves` in `tenantId` only, through a tenant role. */
  member(userId: string, tenantId: string, leaves: string[]): Promise<Actor>;
}

export async function world(): Promise<TestWorld> {
  const db = await createTestDb([tenants, domains, roles, rolePermissions, userRoles]);
  const rbac = new RbacStore(db, createPermissionRegistry([rbacPermissions, tenancyPermissions]));
  await seedDefaultTenant(db);
  return {
    db,
    rbac,
    async member(userId, tenantId, leaves) {
      const role = await rbac.createRole(SYSTEM, { slug: `r-${userId}`, label: userId, tenantId });
      await rbac.grant(SYSTEM, role.id, leaves);
      await rbac.assign(SYSTEM, userId, role.id, tenantId);
      return { userId, tenantId };
    },
  };
}
