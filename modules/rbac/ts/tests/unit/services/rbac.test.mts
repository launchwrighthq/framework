import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import type { EventBus } from '@launchwrighthq/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type Actor,
  createPermissionRegistry,
  definePermissions,
  OWNER_ROLE_ID,
  type PermissionRegistry,
  rbacPermissions,
  RbacStore,
  rolePermissions,
  roles,
  userRoles,
} from '../../../src/index.mts';

const TENANT_A = '0190f0f0-0000-7000-8000-00000000000a';
const TENANT_B = '0190f0f0-0000-7000-8000-00000000000b';
const SYSTEM: Actor = { userId: 'system', tenantId: TENANT_A, via: 'system' };

let db: Db;
let registry: PermissionRegistry;
let rbac: RbacStore;

beforeEach(async () => {
  db = await createTestDb([roles, rolePermissions, userRoles]);
  registry = createPermissionRegistry([rbacPermissions, definePermissions('notes', ['read', 'write', 'publish'])]);
  rbac = new RbacStore(db, registry);
});

afterEach(async () => {
  await db.close();
});

/** A role with these leaves, made by the system actor. */
async function role(slug: string, perms: string[], tenantId?: string): Promise<string> {
  const created = await rbac.createRole(SYSTEM, { slug, label: slug, ...(tenantId ? { tenantId } : {}) });
  await rbac.grant(SYSTEM, created.id, perms);
  return created.id;
}

function actor(userId: string, tenantId = TENANT_A): Actor {
  return { userId, tenantId, via: 'session' };
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (e: unknown) => e,
  );
}

describe('RbacStore: holding leaves', () => {
  it('gives a user the union of the leaves of all their roles', async () => {
    const reader = await role('reader', ['notes.read']);
    const writer = await role('writer', ['notes.write']);
    await rbac.assign(SYSTEM, 'u1', reader);
    await rbac.assign(SYSTEM, 'u1', writer);
    await rbac.assign(SYSTEM, 'u1', writer);
    expect([...(await rbac.permissionsOf('u1', TENANT_A))].sort()).toEqual(['notes.read', 'notes.write']);
    expect((await rbac.rolesOf('u1', TENANT_A)).map((r) => r.slug)).toEqual(['reader', 'writer']);
    expect(await db.$count(userRoles)).toBe(2);
  });

  it('applies a tenant-scoped assignment only in that tenant', async () => {
    const reader = await role('reader', ['notes.read']);
    await rbac.assign(SYSTEM, 'u1', reader, TENANT_A);
    expect(await rbac.can(actor('u1', TENANT_A), 'notes.read')).toBe(true);
    expect(await rbac.can(actor('u1', TENANT_B), 'notes.read')).toBe(false);
    expect(await rbac.can(actor('u1', TENANT_B), 'notes.read', TENANT_A)).toBe(true);
    expect(await rbac.permissionsOf('u1')).toEqual(new Set());
  });

  it('applies a global assignment in every tenant', async () => {
    const reader = await role('reader', ['notes.read']);
    await rbac.assign(SYSTEM, 'u1', reader);
    expect(await rbac.can(actor('u1', TENANT_A), 'notes.read')).toBe(true);
    expect(await rbac.can(actor('u1', TENANT_B), 'notes.read')).toBe(true);
    expect(await rbac.permissionsOf('u1')).toEqual(new Set(['notes.read']));
  });

  it('reads the roles and the leaves of a user in one query', async () => {
    const reader = await role('reader', ['notes.read']);
    const writer = await role('writer', ['notes.write', 'notes.publish'], TENANT_A);
    await rbac.assign(SYSTEM, 'u1', reader);
    await rbac.assign(SYSTEM, 'u1', writer, TENANT_A);
    await rbac.assign(SYSTEM, 'u1', OWNER_ROLE_ID, TENANT_B);
    const client = (db.orm as unknown as { $client: { query: (...args: unknown[]) => Promise<unknown> } }).$client;
    const query = client.query.bind(client);
    let statements = 0;
    client.query = (...args: unknown[]) => {
      statements += 1;
      return query(...args);
    };
    const grants = await rbac.grantsOf('u1', TENANT_A);
    expect(statements).toBe(1);
    expect(grants.roles.map((r) => [r.slug, r.permissions])).toEqual([
      ['reader', ['notes.read']],
      ['writer', ['notes.publish', 'notes.write']],
    ]);
    expect([...grants.permissions].sort()).toEqual(['notes.publish', 'notes.read', 'notes.write']);
  });

  it('keeps a tenant role in its tenant', async () => {
    const local = await role('local', ['notes.read'], TENANT_A);
    await rbac.assign(SYSTEM, 'u1', local);
    expect(await rbac.can(actor('u1', TENANT_A), 'notes.read')).toBe(true);
    expect(await rbac.can(actor('u1', TENANT_B), 'notes.read')).toBe(false);
    expect(await failure(rbac.assign(SYSTEM, 'u2', local, TENANT_B))).toMatchObject({ code: 'rbac.role.tenant' });
  });

  it('gives the owner every leaf, also leaves registered later', async () => {
    await rbac.assign(SYSTEM, 'boss', OWNER_ROLE_ID);
    expect(await rbac.permissionsOf('boss', TENANT_B)).toEqual(new Set(registry.all()));
    registry.register(definePermissions('billing', ['refund']));
    expect(await rbac.can(actor('boss', TENANT_B), 'billing.refund')).toBe(true);
    expect((await rbac.rolesOf('boss'))[0]).toMatchObject({ id: OWNER_ROLE_ID, slug: 'owner', tenantId: null });
    expect(await db.$count(rolePermissions)).toBe(0);
  });

  it('gives an owner of one tenant every leaf in that tenant only', async () => {
    await rbac.assign(SYSTEM, 'lead', OWNER_ROLE_ID, TENANT_A);
    expect(await rbac.can(actor('lead', TENANT_A), 'roles.write')).toBe(true);
    expect(await rbac.can(actor('lead', TENANT_B), 'roles.write')).toBe(false);
  });

  it('throws rbac.permission.unknown for a leaf that the registry does not know', async () => {
    expect(await failure(rbac.can(actor('u1'), 'notes.delete'))).toMatchObject({ code: 'rbac.permission.unknown' });
  });

  it('reads the leaves of many users at once, with the tenant rule of permissionsOf', async () => {
    const reader = await role('reader', ['notes.read']);
    const writer = await role('writer', ['notes.write'], TENANT_A);
    await rbac.assign(SYSTEM, 'u1', reader);
    await rbac.assign(SYSTEM, 'u2', writer);
    await rbac.assign(SYSTEM, 'boss', OWNER_ROLE_ID, TENANT_B);
    const ids = ['u1', 'u2', 'boss', 'nobody'];
    const inA = await rbac.permissionsOfMany(ids, TENANT_A);
    expect(Object.fromEntries([...inA].map(([id, held]) => [id, [...held].sort()]))).toEqual({
      u1: ['notes.read'],
      u2: ['notes.write'],
      boss: [],
      nobody: [],
    });
    expect((await rbac.permissionsOfMany(ids, TENANT_B)).get('boss')).toEqual(new Set(registry.all()));
    for (const id of ids) expect(inA.get(id)).toEqual(await rbac.permissionsOf(id, TENANT_A));
    expect(await rbac.permissionsOfMany([])).toEqual(new Map());
  });

  it('leaves out stored leaves that the registry no longer knows', async () => {
    const reader = await role('reader', ['notes.read']);
    await db.insert(rolePermissions).values({ roleId: reader, permission: 'gone.read' });
    await rbac.assign(SYSTEM, 'u1', reader);
    expect(await rbac.permissionsOf('u1')).toEqual(new Set(['notes.read']));
  });
});

describe('RbacStore: grant only what you hold', () => {
  it('refuses a holder of roles.write a leaf they do not hold, and writes nothing', async () => {
    const admin = await role('admin', ['roles.write', 'notes.read']);
    const target = await role('target', []);
    await rbac.assign(SYSTEM, 'admin', admin);
    const error = await failure(rbac.grant(actor('admin'), target, ['notes.read', 'notes.publish']));
    expect(error).toMatchObject({ code: 'rbac.grant.not-held', context: { missing: ['notes.publish'] } });
    expect(await db.$count(rolePermissions)).toBe(2);
    await rbac.grant(actor('admin'), target, ['notes.read']);
    await rbac.assign(SYSTEM, 'x', target);
    expect(await rbac.permissionsOf('x')).toEqual(new Set(['notes.read']));
  });

  it('refuses a holder of roles.write to grant roles.assign, which they do not hold', async () => {
    const admin = await role('admin', ['roles.write']);
    await rbac.assign(SYSTEM, 'admin', admin);
    expect(await failure(rbac.grant(actor('admin'), admin, ['roles.assign']))).toMatchObject({ code: 'rbac.grant.not-held' });
  });

  it('refuses a grant without roles.write', async () => {
    const reader = await role('reader', ['notes.read']);
    await rbac.assign(SYSTEM, 'u1', reader);
    expect(await failure(rbac.grant(actor('u1'), reader, ['notes.read']))).toMatchObject({ code: 'rbac.denied' });
  });

  it('refuses an unknown leaf at grant, also for the system actor', async () => {
    const reader = await role('reader', []);
    expect(await failure(rbac.grant(SYSTEM, reader, ['notes.delete']))).toMatchObject({ code: 'rbac.permission.unknown' });
  });

  it('refuses a tenant admin an edit of a global role', async () => {
    const tenantAdmin = await role('tenant-admin', ['roles.write', 'notes.read'], TENANT_A);
    const global = await role('global', []);
    await rbac.assign(SYSTEM, 'ta', tenantAdmin);
    expect(await failure(rbac.grant(actor('ta'), global, ['notes.read']))).toMatchObject({ code: 'rbac.denied' });
    const local = await role('local', [], TENANT_A);
    await rbac.grant(actor('ta'), local, ['notes.read']);
  });

  it('refuses a grant to the owner role', async () => {
    await rbac.assign(SYSTEM, 'boss', OWNER_ROLE_ID);
    expect(await failure(rbac.grant(SYSTEM, OWNER_ROLE_ID, ['notes.read']))).toMatchObject({ code: 'rbac.role.owner' });
  });

  it('revokes only leaves the actor holds', async () => {
    const admin = await role('admin', ['roles.write', 'notes.read']);
    const target = await role('target', ['notes.read', 'notes.publish']);
    await rbac.assign(SYSTEM, 'admin', admin);
    expect(await failure(rbac.revoke(actor('admin'), target, ['notes.publish']))).toMatchObject({ code: 'rbac.revoke.not-held' });
    await rbac.revoke(actor('admin'), target, ['notes.read']);
    await rbac.assign(SYSTEM, 'x', target);
    expect(await rbac.permissionsOf('x')).toEqual(new Set(['notes.publish']));
  });
});

describe('RbacStore: assign only roles whose leaves you hold', () => {
  it('refuses a role with a leaf the actor does not hold', async () => {
    const assigner = await role('assigner', ['roles.assign', 'notes.read']);
    const reader = await role('reader', ['notes.read']);
    const publisher = await role('publisher', ['notes.read', 'notes.publish']);
    await rbac.assign(SYSTEM, 'a', assigner);
    await rbac.assign(actor('a'), 'u1', reader);
    expect(await failure(rbac.assign(actor('a'), 'u1', publisher))).toMatchObject({
      code: 'rbac.assign.not-held',
      context: { missing: ['notes.publish'] },
    });
    expect(await rbac.permissionsOf('u1')).toEqual(new Set(['notes.read']));
  });

  it('refuses the owner role to anyone but an owner', async () => {
    const assigner = await role('assigner', ['roles.assign', 'roles.write', 'roles.read']);
    await rbac.assign(SYSTEM, 'a', assigner);
    expect(await failure(rbac.assign(actor('a'), 'a', OWNER_ROLE_ID))).toMatchObject({ code: 'rbac.assign.not-held' });
    await rbac.assign(SYSTEM, 'boss', OWNER_ROLE_ID);
    await rbac.assign(actor('boss'), 'second', OWNER_ROLE_ID);
    expect(await rbac.can(actor('second'), 'notes.publish')).toBe(true);
  });

  it('refuses an assign without roles.assign', async () => {
    const reader = await role('reader', ['notes.read']);
    await rbac.assign(SYSTEM, 'u1', reader);
    expect(await failure(rbac.assign(actor('u1'), 'u2', reader))).toMatchObject({ code: 'rbac.denied' });
  });

  it('lets a tenant assigner assign only in their tenant', async () => {
    const assigner = await role('assigner', ['roles.assign', 'notes.read']);
    const reader = await role('reader', ['notes.read']);
    await rbac.assign(SYSTEM, 'a', assigner, TENANT_A);
    await rbac.assign(actor('a'), 'u1', reader, TENANT_A);
    expect(await failure(rbac.assign(actor('a'), 'u1', reader, TENANT_B))).toMatchObject({ code: 'rbac.denied' });
    expect(await failure(rbac.assign(actor('a'), 'u1', reader))).toMatchObject({ code: 'rbac.denied' });
  });

  it('unassigns with the same rule', async () => {
    const assigner = await role('assigner', ['roles.assign', 'notes.read']);
    const reader = await role('reader', ['notes.read']);
    await rbac.assign(SYSTEM, 'a', assigner);
    await rbac.assign(SYSTEM, 'boss', OWNER_ROLE_ID);
    expect(await failure(rbac.unassign(actor('a'), 'boss', OWNER_ROLE_ID))).toMatchObject({ code: 'rbac.unassign.not-held' });
    await rbac.assign(actor('a'), 'u1', reader);
    await rbac.unassign(actor('a'), 'u1', reader);
    expect(await rbac.permissionsOf('u1')).toEqual(new Set());
  });

  it('gives the leaves of a role that the actor does not hold, without roles.assign', async () => {
    const reader = await role('reader', ['notes.read']);
    const publisher = await role('publisher', ['notes.read', 'notes.publish']);
    await rbac.assign(SYSTEM, 'u1', reader);
    await rbac.assign(SYSTEM, 'boss', OWNER_ROLE_ID);
    expect((await rbac.assignCheck(actor('u1'), reader))?.missing).toEqual([]);
    expect((await rbac.assignCheck(actor('u1'), publisher))?.missing).toEqual(['notes.publish']);
    expect((await rbac.assignCheck(actor('u1'), OWNER_ROLE_ID))?.missing).toEqual(registry.all().filter((p) => p !== 'notes.read'));
    expect((await rbac.assignCheck(actor('boss'), OWNER_ROLE_ID))?.missing).toEqual([]);
  });

  it('gives undefined for an unknown role and for a role of another tenant', async () => {
    const other = await role('other', ['notes.read'], TENANT_B);
    expect(await rbac.assignCheck(SYSTEM, '0190f0f0-0000-7000-8000-0000000000ff')).toBeUndefined();
    expect(await rbac.assignCheck(SYSTEM, other, TENANT_A)).toBeUndefined();
  });

  it('throws rbac.role.missing for an unknown role id', async () => {
    expect(await failure(rbac.assign(SYSTEM, 'u1', '0190f0f0-0000-7000-8000-0000000000ff'))).toMatchObject({ code: 'rbac.role.missing' });
  });
});

describe('RbacStore: createRole', () => {
  it('checks the slug, the reserved owner slug, and repeats in one scope', async () => {
    expect(await failure(rbac.createRole(SYSTEM, { slug: 'Bad Slug', label: 'x' }))).toMatchObject({ code: 'rbac.role.slug' });
    expect(await failure(rbac.createRole(SYSTEM, { slug: 'owner', label: 'x' }))).toMatchObject({ code: 'rbac.role.reserved' });
    await rbac.createRole(SYSTEM, { slug: 'editor', label: 'Editor' });
    expect(await failure(rbac.createRole(SYSTEM, { slug: 'editor', label: 'Editor' }))).toMatchObject({ code: 'rbac.role.exists' });
    const local = await rbac.createRole(SYSTEM, { slug: 'editor', label: 'Editor', tenantId: TENANT_A });
    expect(local).toMatchObject({ slug: 'editor', tenantId: TENANT_A, permissions: [] });
  });

  it('needs roles.write in the tenant of the role', async () => {
    const writer = await role('writer', ['roles.write'], TENANT_A);
    await rbac.assign(SYSTEM, 'w', writer);
    await rbac.createRole(actor('w'), { slug: 'mine', label: 'Mine', tenantId: TENANT_A });
    expect(await failure(rbac.createRole(actor('w'), { slug: 'theirs', label: 'x', tenantId: TENANT_B }))).toMatchObject({ code: 'rbac.denied' });
    expect(await failure(rbac.createRole(actor('w'), { slug: 'global', label: 'x' }))).toMatchObject({ code: 'rbac.denied' });
  });
});

describe('the unique keys of rbac', () => {
  it('holds one role slug per tenant, with no tenant as one scope', async () => {
    const add = (slug: string, tenantId: string | null) => db.insert(roles).values({ slug, label: slug, tenantId });
    await add('editor', null);
    await add('editor', TENANT_A);
    await add('editor', TENANT_B);
    for (const tenantId of [null, TENANT_A]) expect(await failure(add('editor', tenantId))).toBeInstanceOf(Error);
    expect(await db.$count(roles)).toBe(3);
  });

  it('holds one assignment per user, role and tenant, with no tenant as one scope', async () => {
    const reader = await role('reader', ['notes.read']);
    const add = (tenantId: string | null) => db.insert(userRoles).values({ userId: 'u1', roleId: reader, tenantId });
    await add(null);
    await add(TENANT_A);
    for (const tenantId of [null, TENANT_A]) expect(await failure(add(tenantId))).toBeInstanceOf(Error);
    expect(await db.$count(userRoles)).toBe(2);
  });
});

describe('RbacStore: updateRole', () => {
  it('renames the label and keeps the slug, the leaves and the assignments', async () => {
    const id = await role('editor', ['notes.write'], TENANT_A);
    await rbac.assign(SYSTEM, 'u1', id);
    expect(await rbac.updateRole(SYSTEM, id, { label: 'Chief editor' })).toEqual({ id, slug: 'editor', label: 'Chief editor', tenantId: TENANT_A, permissions: ['notes.write'] });
    expect((await rbac.rolesOf('u1', TENANT_A)).map((r) => r.label)).toEqual(['Chief editor']);
  });

  it('refuses the owner role, an unknown role and an actor without roles.write in the tenant of the role', async () => {
    await rbac.ensureOwnerRole();
    expect(await failure(rbac.updateRole(SYSTEM, OWNER_ROLE_ID, { label: 'Boss' }))).toMatchObject({ code: 'rbac.role.reserved' });
    expect(await failure(rbac.updateRole(SYSTEM, TENANT_A, { label: 'x' }))).toMatchObject({ code: 'rbac.role.missing' });
    const other = await role('editor', [], TENANT_B);
    await rbac.assign(SYSTEM, 'admin', await role('admin', ['roles.write'], TENANT_A));
    expect(await failure(rbac.updateRole(actor('admin'), other, { label: 'x' }))).toMatchObject({ code: 'rbac.denied' });
    expect((await rbac.getRole(SYSTEM, other))?.label).toBe('editor');
  });

  it('writes one audit row and one event per change, and none for the same label', async () => {
    const records: unknown[] = [];
    const seen: unknown[] = [];
    const store = new RbacStore(db, registry, {
      audit: () => ({ record: async (input) => void records.push(input) }),
      events: { emit: async (event, payload) => void seen.push([event.name, payload]) },
    });
    const id = await role('editor', []);
    await store.updateRole(SYSTEM, id, { label: 'Chief' });
    await store.updateRole(SYSTEM, id, { label: 'Chief' });
    const was = { slug: 'editor', label: 'editor', tenantId: null };
    expect(records).toEqual([{ actor: SYSTEM, action: 'roles.update', entity: 'roles', entityId: id, before: was, after: { ...was, label: 'Chief' }, tenantId: TENANT_A }]);
    expect(seen).toEqual([['rbac.role_updated', { roleId: id, slug: 'editor', tenantId: null, label: 'Chief' }]]);
  });
});

describe('RbacStore: read API', () => {
  it('lists the global roles and the roles of the tenant, with their leaves, for roles.read', async () => {
    const reader = await role('reader', ['roles.read'], TENANT_A);
    await role('editor', ['notes.write', 'notes.read']);
    await role('other', ['notes.read'], TENANT_B);
    await rbac.ensureOwnerRole();
    await rbac.assign(SYSTEM, 'r', reader);
    const list = await rbac.listRoles(actor('r'));
    expect(list.map((r) => r.slug)).toEqual(['editor', 'owner', 'reader']);
    expect(list.find((r) => r.slug === 'editor')?.permissions).toEqual(['notes.read', 'notes.write']);
    expect(list.find((r) => r.slug === 'owner')?.permissions).toEqual(registry.all());
    expect(await failure(rbac.listRoles(actor('r'), TENANT_B))).toMatchObject({ code: 'rbac.denied' });
    expect(await failure(rbac.listRoles(actor('nobody')))).toMatchObject({ code: 'rbac.denied' });
  });

  it('reads one role in its tenant, and undefined for an unknown id', async () => {
    const reader = await role('reader', ['roles.read'], TENANT_A);
    const other = await role('other', ['notes.read'], TENANT_B);
    await rbac.assign(SYSTEM, 'r', reader);
    expect(await rbac.getRole(actor('r'), reader)).toMatchObject({ slug: 'reader', tenantId: TENANT_A, permissions: ['roles.read'] });
    expect(await rbac.getRole(actor('r'), '0190f0f0-0000-7000-8000-0000000000ff')).toBeUndefined();
    expect(await failure(rbac.getRole(actor('r'), other))).toMatchObject({ code: 'rbac.denied' });
  });

  it('lists the members of a role in the tenant: global and tenant assignments', async () => {
    const reader = await role('reader', ['roles.read']);
    await rbac.assign(SYSTEM, 'r', reader, TENANT_A);
    await rbac.assign(SYSTEM, 'g', reader);
    await rbac.assign(SYSTEM, 'b', reader, TENANT_B);
    expect(await rbac.roleMembers(actor('r'), reader)).toEqual([
      { userId: 'g', roleId: reader, tenantId: null },
      { userId: 'r', roleId: reader, tenantId: TENANT_A },
    ]);
    expect(await failure(rbac.roleMembers(actor('nobody'), reader))).toMatchObject({ code: 'rbac.denied' });
  });
});

describe('RbacStore: deleteRole', () => {
  it('refuses the owner role', async () => {
    await rbac.ensureOwnerRole();
    expect(await failure(rbac.deleteRole(SYSTEM, OWNER_ROLE_ID, { force: true }))).toMatchObject({ code: 'rbac.role.reserved' });
  });

  it('needs roles.write in the tenant of the role and every leaf of the role', async () => {
    const writer = await role('writer', ['roles.write', 'notes.read'], TENANT_A);
    await rbac.assign(SYSTEM, 'w', writer);
    const big = await role('big', ['notes.publish'], TENANT_A);
    const theirs = await role('theirs', [], TENANT_B);
    expect(await failure(rbac.deleteRole(actor('w'), big))).toMatchObject({ code: 'rbac.delete.not-held' });
    expect(await failure(rbac.deleteRole(actor('w'), theirs))).toMatchObject({ code: 'rbac.denied' });
    expect(await failure(rbac.deleteRole(actor('w'), '0190f0f0-0000-7000-8000-0000000000ff'))).toMatchObject({ code: 'rbac.role.missing' });
    const small = await role('small', ['notes.read'], TENANT_A);
    await rbac.deleteRole(actor('w'), small);
    expect(await db.$count(roles)).toBe(3);
  });

  it('refuses a role that a user still holds, unless force; force removes grants and assignments', async () => {
    const reader = await role('reader', ['notes.read']);
    await rbac.assign(SYSTEM, 'u1', reader, TENANT_A);
    expect(await failure(rbac.deleteRole(SYSTEM, reader))).toMatchObject({ code: 'rbac.role.assigned' });
    await rbac.deleteRole(SYSTEM, reader, { force: true });
    expect(await db.$count(roles)).toBe(0);
    expect(await db.$count(rolePermissions)).toBe(0);
    expect(await db.$count(userRoles)).toBe(0);
  });

  it('writes the audit row roles.delete through the audit sink, in the transaction', async () => {
    const records: unknown[] = [];
    const audited = new RbacStore(db, registry, {
      audit: () => ({
        record: async (input, opts) => {
          records.push({ ...input, tx: opts?.db !== undefined });
        },
      }),
    });
    const reader = await role('reader', ['notes.read'], TENANT_A);
    await rbac.assign(SYSTEM, 'u1', reader);
    await audited.deleteRole(SYSTEM, reader, { force: true });
    expect(records).toEqual([
      {
        actor: SYSTEM,
        action: 'roles.delete',
        entity: 'roles',
        entityId: reader,
        before: { slug: 'reader', label: 'reader', tenantId: TENANT_A, permissions: ['notes.read'], members: 1 },
        after: null,
        tenantId: TENANT_A,
        tx: true,
      },
    ]);
  });
});

describe('RbacStore: events', () => {
  it('emits one event per change and none for a change that writes no row', async () => {
    const seen: Array<[string, unknown]> = [];
    const events: Pick<EventBus, 'emit'> = {
      emit: async (e, payload) => {
        seen.push([e.name, payload]);
      },
    };
    const store = new RbacStore(db, registry, { events });
    const created = await store.createRole(SYSTEM, { slug: 'editor', label: 'Editor', tenantId: TENANT_A });
    await store.grant(SYSTEM, created.id, ['notes.read']);
    await store.grant(SYSTEM, created.id, ['notes.read']);
    await store.assign(SYSTEM, 'u1', created.id, TENANT_A);
    await store.assign(SYSTEM, 'u1', created.id, TENANT_A);
    await store.unassign(SYSTEM, 'u1', created.id, TENANT_A);
    await store.revoke(SYSTEM, created.id, ['notes.read']);
    await store.deleteRole(SYSTEM, created.id);
    expect(seen).toEqual([
      ['rbac.role_created', { roleId: created.id, slug: 'editor', tenantId: TENANT_A }],
      ['rbac.permissions_granted', { roleId: created.id, permissions: ['notes.read'] }],
      ['rbac.role_assigned', { userId: 'u1', roleId: created.id, tenantId: TENANT_A }],
      ['rbac.role_unassigned', { userId: 'u1', roleId: created.id, tenantId: TENANT_A }],
      ['rbac.permissions_revoked', { roleId: created.id, permissions: ['notes.read'] }],
      ['rbac.role_deleted', { roleId: created.id, slug: 'editor', tenantId: TENANT_A }],
    ]);
  });
});

describe('RbacStore: events in the transaction of the change', () => {
  /** An emit that throws stands for an outbox write that fails in the transaction of the change. */
  function failingStore(): RbacStore {
    const events: Pick<EventBus, 'emit'> = {
      emit: async () => {
        throw new Error('outbox write failed');
      },
    };
    return new RbacStore(db, registry, { events });
  }

  it('rolls back a created role when its event write fails', async () => {
    expect(await failure(failingStore().createRole(SYSTEM, { slug: 'editor', label: 'Editor' }))).toMatchObject({ message: 'outbox write failed' });
    expect(await db.$count(roles)).toBe(0);
  });

  it('rolls back a grant and a revoke when their event write fails', async () => {
    const editor = await role('editor', ['notes.read']);
    const store = failingStore();
    await failure(store.grant(SYSTEM, editor, ['notes.write']));
    await failure(store.revoke(SYSTEM, editor, ['notes.read']));
    expect((await db.select().from(rolePermissions)).map((r) => r.permission)).toEqual(['notes.read']);
  });

  it('rolls back an assign and an unassign when their event write fails', async () => {
    const editor = await role('editor', ['notes.read']);
    await rbac.assign(SYSTEM, 'u1', editor, TENANT_A);
    const store = failingStore();
    await failure(store.assign(SYSTEM, 'u2', editor, TENANT_A));
    await failure(store.unassign(SYSTEM, 'u1', editor, TENANT_A));
    expect((await db.select().from(userRoles)).map((r) => r.userId)).toEqual(['u1']);
  });

  it('rolls back a deleted role when its event write fails', async () => {
    const editor = await role('editor', ['notes.read']);
    await failure(failingStore().deleteRole(SYSTEM, editor));
    expect(await db.$count(roles)).toBe(1);
  });
});
