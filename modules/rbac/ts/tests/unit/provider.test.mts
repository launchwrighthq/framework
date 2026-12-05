import { AUDIT, auditLog, auditProvider } from '@launchwrighthq/audit';
import { createTables } from '@launchwrighthq/db/testing';
import { DB, dbProvider } from '@launchwrighthq/db';
import { BootError, createApp, provider } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import {
  type Actor,
  definePermissions,
  OWNER_ROLE_ID,
  PERMISSIONS,
  RBAC,
  rbacProvider,
  rolePermissions,
  roles,
  userRoles,
} from '../../src/index.mts';

const notes = definePermissions('notes', ['read', 'write']);

/** A module that requires rbac and adds its leaves in register(). */
const notesProvider = provider({
  name: 'notes',
  requires: ['rbac'],
  register(app) {
    app.get(PERMISSIONS).register(notes);
  },
});

async function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (e: unknown) => e,
  );
}

describe('rbacProvider', () => {
  it('binds the registry with the leaves of rbac, of other modules and of config', async () => {
    const app = createApp({
      providers: [notesProvider, rbacProvider, dbProvider],
      config: { db: { driver: 'pglite' }, rbac: { permissions: ['reports.export'] } },
    });
    await app.boot();
    expect(app.get(PERMISSIONS).all()).toEqual([
      'notes.read',
      'notes.write',
      'reports.export',
      'roles.assign',
      'roles.read',
      'roles.write',
    ]);
    expect(app.bindings().find((b) => b.token === 'rbac')).toMatchObject({ boundBy: 'rbac', lifetime: 'singleton' });

    await createTables(app.get(DB), [roles, rolePermissions, userRoles]);
    const system: Actor = { userId: 'system', tenantId: '00000000-0000-0000-0000-000000000000', via: 'system' };
    const rbac = app.get(RBAC);
    await rbac.assign(system, 'boss', OWNER_ROLE_ID);
    expect(await rbac.can({ userId: 'boss', tenantId: system.tenantId }, 'notes.write')).toBe(true);
    await app.shutdown();
  });

  it('accepts the same leaf from two modules', async () => {
    const twin = provider({
      name: 'twin',
      requires: ['rbac'],
      register: (app) => app.get(PERMISSIONS).register(definePermissions('notes', ['read'])),
    });
    const app = createApp({ providers: [dbProvider, rbacProvider, notesProvider, twin], config: { db: { driver: 'pglite' } } });
    await app.boot();
    expect(app.get(PERMISSIONS).all().filter((p) => p === 'notes.read')).toHaveLength(1);
    await app.shutdown();
  });

  it('fails boot with BootError for a malformed leaf from a module', async () => {
    const bad = provider({
      name: 'bad',
      requires: ['rbac'],
      register: (app) => app.get(PERMISSIONS).register({ ...notes, leaves: ['notes'] }),
    });
    const app = createApp({ providers: [dbProvider, rbacProvider, bad], config: { db: { driver: 'pglite' } } });
    const error = await failure(app.boot());
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ code: 'rbac.permission.malformed' });
  });

  it('fails boot with BootError that names the key for a malformed leaf in config', () => {
    const create = () =>
      createApp({ providers: [dbProvider, rbacProvider], config: { db: { driver: 'pglite' }, rbac: { permissions: ['nodot'] } }, env: 'production' });
    expect(create).toThrow(BootError);
    expect(create).toThrow(expect.objectContaining({ context: expect.objectContaining({ key: 'rbac.permissions.0', envFile: '.env.production' }) }));
  });

  it('writes the audit row of deleteRole through AUDIT when audit is installed', async () => {
    const app = createApp({ providers: [dbProvider, rbacProvider, auditProvider], config: { db: { driver: 'pglite' } } });
    await app.boot();
    await createTables(app.get(DB), [roles, rolePermissions, userRoles, auditLog]);
    const tenantId = '0190f0f0-0000-7000-8000-00000000000a';
    const system: Actor = { userId: 'system', tenantId, via: 'system' };
    const rbac = app.get(RBAC);
    const role = await rbac.createRole(system, { slug: 'temp', label: 'Temp', tenantId });
    await rbac.deleteRole(system, role.id);
    const page = await app.get(AUDIT).query({ tenantId, limit: 10 });
    expect(page.rows).toMatchObject([{ action: 'roles.delete', entity: 'roles', entityId: role.id, actorId: 'system', via: 'system' }]);
    await app.shutdown();
  });

  it('fails at createApp when the db module is missing', () => {
    expect(() => createApp({ providers: [rbacProvider], config: {} })).toThrow(expect.objectContaining({ code: 'kernel.provider.missing' }));
  });
});
