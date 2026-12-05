// The TS half of the cross-language test (modules/rbac/py/tests/integration/test_cross_language.py).
// Usage: node --import tsx cross-writer.mts <postgres url> <out dir> <name suffix>
// Creates the rbac tables under unique names, writes roles and assignments through RbacStore,
// writes <out dir>/snapshot.json, and prints what TS reads back as one JSON line.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { buildSnapshot, createDb, diffSnapshots, EMPTY_SNAPSHOT } from '@launchwrighthq/db';
import { type Actor, createPermissionRegistry, definePermissions, OWNER_ROLE_ID, rbacPermissions, RbacStore, rolePermissions, roles, userRoles } from '../../src/index.mts';

const [url, out, suffix] = process.argv.slice(2);
if (!url || !out || !suffix) throw new Error('usage: cross-writer.mts <postgres url> <out dir> <name suffix>');

const TENANT_A = '0190f0f0-0000-7000-8000-00000000000a';
const TENANT_B = '0190f0f0-0000-7000-8000-00000000000b';
const map = { rbac: { roles: `lwrbac_roles_${suffix}`, role_permissions: `lwrbac_role_permissions_${suffix}`, user_roles: `lwrbac_user_roles_${suffix}` } };
const snapshot = buildSnapshot([roles, rolePermissions, userRoles], map);
await writeFile(join(out, 'snapshot.json'), `${JSON.stringify(snapshot, null, 2)}\n`);

const registry = createPermissionRegistry([rbacPermissions, definePermissions('notes', ['read', 'write', 'publish'])]);
const db = await createDb({ driver: 'pg', url, tables: map });
try {
  for (const statement of await diffSnapshots(EMPTY_SNAPSHOT, snapshot)) await db.execute(sql.raw(statement));
  const rbac = new RbacStore(db, registry);
  const system: Actor = { userId: 'system', tenantId: TENANT_A, via: 'system' };

  const reader = await rbac.createRole(system, { slug: 'reader', label: 'Reader' });
  await rbac.grant(system, reader.id, ['notes.read']);
  const writer = await rbac.createRole(system, { slug: 'writer', label: 'Writer', tenantId: TENANT_A });
  await rbac.grant(system, writer.id, ['notes.write', 'roles.read']);
  const publisher = await rbac.createRole(system, { slug: 'publisher', label: 'Publisher' });
  await rbac.grant(system, publisher.id, ['notes.publish']);

  await rbac.assign(system, 'u1', reader.id);
  await rbac.assign(system, 'u1', writer.id);
  await rbac.assign(system, 'u1', publisher.id, TENANT_B);
  await rbac.assign(system, 'boss', OWNER_ROLE_ID);
  await rbac.assign(system, 'lead', OWNER_ROLE_ID, TENANT_B);

  const cases: Array<{ user: string; tenant: string | null; permissions: string[]; owner: boolean }> = [];
  for (const user of ['u1', 'boss', 'lead', 'nobody']) {
    for (const tenant of [null, TENANT_A, TENANT_B]) {
      const held = await rbac.permissionsOf(user, tenant ?? undefined);
      const owner = (await rbac.rolesOf(user, tenant ?? undefined)).some((r) => r.id === OWNER_ROLE_ID);
      cases.push({ user, tenant, permissions: [...held].sort(), owner });
    }
  }
  process.stdout.write(`${JSON.stringify({ cases })}\n`);
} finally {
  await db.close();
}
