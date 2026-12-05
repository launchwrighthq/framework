import { auditLog, auditProvider } from '@launchwrighthq/audit';
import { DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { BootError, createApp, provider, z } from '@launchwrighthq/kernel';
import { type Actor, OWNER_ROLE_ID, PERMISSIONS, RBAC, rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { describe, expect, it } from 'vitest';
import { APPROVALS, approvalsProvider, defineApprovalKind, requests } from '../../src/index.mts';
import { broadcastPermissions, effects, sendBroadcast, TENANT_A } from '../support/kinds.mts';

/** A module that requires approvals and adds its leaf and its kind in register(). */
const broadcastsProvider = provider({
  name: 'broadcasts',
  requires: ['approvals'],
  register(app) {
    app.get(PERMISSIONS).register(broadcastPermissions);
    app.get(APPROVALS).register(sendBroadcast);
  },
});

const base = [dbProvider, rbacProvider, auditProvider, approvalsProvider];

async function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (e: unknown) => e,
  );
}

describe('approvalsProvider', () => {
  it('binds APPROVALS, registers its leaves, and runs a request end to end', async () => {
    const app = createApp({ providers: [broadcastsProvider, ...base], config: { db: { driver: 'pglite' } } });
    await app.boot();
    expect(app.get(PERMISSIONS).all()).toEqual(expect.arrayContaining(['approvals.read', 'approvals.review', 'broadcasts.approve']));
    expect(app.bindings().find((b) => b.token === 'approvals')).toMatchObject({ boundBy: 'approvals', lifetime: 'singleton' });

    await createTables(app.get(DB), [roles, rolePermissions, userRoles, auditLog, requests, effects]);
    const system: Actor = { userId: 'system', tenantId: TENANT_A, via: 'system' };
    await app.get(RBAC).assign(system, 'boss', OWNER_ROLE_ID);
    const approvals = app.get(APPROVALS);
    const boss: Actor = { userId: 'boss', tenantId: TENANT_A };
    const created = await approvals.request('broadcasts.send', { text: 'hi' }, { userId: 'u1', tenantId: TENANT_A });
    expect(await approvals.pendingCount(boss)).toBe(1);
    expect(await approvals.review(created.id, 'approve', boss)).toMatchObject({ state: 'approved' });
    expect(await approvals.pendingCount(boss)).toBe(0);
    await app.shutdown();
  });

  it('fails boot with BootError when a kind needs a permission that no module registers', async () => {
    const orphan = provider({
      name: 'orphan',
      requires: ['approvals'],
      register: (app) =>
        app.get(APPROVALS).register(defineApprovalKind({ kind: 'orphan.do', schema: z.object({}), permission: 'orphan.approve', apply: () => undefined })),
    });
    const app = createApp({ providers: [...base, orphan], config: { db: { driver: 'pglite' } } });
    const error = await failure(app.boot());
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ code: 'approvals.kind.permission', context: { kind: 'orphan.do', permission: 'orphan.approve' } });
    await app.shutdown();
  });

  it('fails boot with BootError when two modules register different kinds with one name', async () => {
    const twin = provider({
      name: 'twin',
      requires: ['broadcasts'],
      register: (app) =>
        app.get(APPROVALS).register(defineApprovalKind({ kind: 'broadcasts.send', schema: z.object({}), permission: 'broadcasts.approve', apply: () => undefined })),
    });
    const app = createApp({ providers: [...base, broadcastsProvider, twin], config: { db: { driver: 'pglite' } } });
    const error = await failure(app.boot());
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ code: 'approvals.kind.exists' });
    await app.shutdown();
  });

  it('fails with BootError that names the key for a bad config value', () => {
    const create = () => createApp({ providers: base, config: { db: { driver: 'pglite' }, approvals: { maxLimit: 0 } }, env: 'production' });
    expect(create).toThrow(BootError);
    expect(create).toThrow(expect.objectContaining({ context: expect.objectContaining({ key: 'approvals.maxLimit', envFile: '.env.production' }) }));
  });

  it('fails at createApp when the audit module is missing', () => {
    expect(() => createApp({ providers: [dbProvider, rbacProvider, approvalsProvider], config: { db: { driver: 'pglite' } } })).toThrow(
      expect.objectContaining({ code: 'kernel.provider.missing' }),
    );
  });
});
