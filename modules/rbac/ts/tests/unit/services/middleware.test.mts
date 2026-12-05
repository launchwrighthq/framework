import { createContainer, type Token } from '@launchwrighthq/kernel';
import { describe, expect, it, vi } from 'vitest';
import {
  type Actor,
  createPermissionRegistry,
  definePermissions,
  PERMISSIONS,
  type PermissionContext,
  RBAC,
  type RbacService,
  requirePermission,
} from '../../../src/index.mts';

const TENANT = '0190f0f0-0000-7000-8000-00000000000a';

/** A request scope whose RBAC holds `held` for user `u1` in TENANT. */
function context(actor: Actor | undefined, held: string[]): PermissionContext & { calls: unknown[][] } {
  const calls: unknown[][] = [];
  const container = createContainer();
  const fake: Pick<RbacService, 'can'> = {
    async can(a, p, tenantId) {
      calls.push([a.userId, p, tenantId]);
      return a.userId === 'u1' && a.tenantId === TENANT && held.includes(p);
    },
  };
  container.instance(RBAC as Token<unknown>, fake);
  return { actor, container, calls };
}

describe('requirePermission', () => {
  it('runs next when the actor holds the leaf', async () => {
    const ctx = context({ userId: 'u1', tenantId: TENANT }, ['notes.read']);
    const next = vi.fn(async () => new Response('ok'));
    const res = await requirePermission('notes.read')(ctx, next);
    expect(await res.text()).toBe('ok');
    expect(ctx.calls).toEqual([['u1', 'notes.read', undefined]]);
  });

  it('answers 403 with the leaf when the actor does not hold it', async () => {
    const next = vi.fn(async () => new Response('ok'));
    const res = await requirePermission('notes.write')(context({ userId: 'u1', tenantId: TENANT }, ['notes.read']), next);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden', permission: 'notes.write' });
    expect(next).not.toHaveBeenCalled();
  });

  it('answers 401 when no actor is signed in', async () => {
    const next = vi.fn(async () => new Response('ok'));
    const res = await requirePermission('notes.read')(context(undefined, ['notes.read']), next);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'unauthenticated' });
    expect(next).not.toHaveBeenCalled();
  });

  it('reads the leaves once per request when the context carries vars', async () => {
    const container = createContainer();
    let reads = 0;
    const fake: Pick<RbacService, 'grantsOf'> = {
      async grantsOf() {
        reads += 1;
        return { roles: [], permissions: new Set(['notes.read']) };
      },
    };
    container.instance(RBAC as Token<unknown>, fake);
    container.instance(PERMISSIONS as Token<unknown>, createPermissionRegistry([definePermissions('notes', ['read', 'write'])]));
    const ctx = { actor: { userId: 'u1', tenantId: TENANT }, container, vars: new Map<string, unknown>() };
    const next = vi.fn(async () => new Response('ok'));
    expect((await requirePermission('notes.read')(ctx, next)).status).toBe(200);
    expect((await requirePermission('notes.write')(ctx, next)).status).toBe(403);
    expect(reads).toBe(1);
  });

  it('throws at once for a malformed leaf', () => {
    expect(() => requirePermission('notes')).toThrow(expect.objectContaining({ code: 'rbac.permission.malformed' }));
  });
});
