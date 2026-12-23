import { currentTenant, DB, type Db, TENANT_SCOPE } from '@launchwrighthq/db';
import { buildHonoApp, type HttpGuard, HTTP_GUARDS, type RouteEntry, routes } from '@launchwrighthq/http';
import { definePermissions, PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTH_SECOND_FACTORS, permissionGuard, sessionActorOf, SESSIONS, sessionGuard, USERS } from '../../../src/index.mts';
import { FakeSecondFactor } from '../../../src/testing/index.mts';
import { Jar, TENANT, type TestApp, testApp } from '../../support/app.mts';

const SYSTEM = { userId: 'system', tenantId: TENANT, via: 'system' as const };

const route = (o: Partial<RouteEntry>): RouteEntry => ({ kind: 'handler', method: 'GET', path: '/x', basePrefix: '', groups: [], locales: 'none', middleware: [], ssr: false, ...o });

describe('guards', () => {
  it('enforce auth only for a session-only route, and permission for a permission route', () => {
    expect(sessionGuard(route({}))).toBeUndefined();
    expect(sessionGuard(route({ auth: ['api-key'] }))).toBeUndefined();
    expect(sessionGuard(route({ auth: ['session'] }))?.enforces).toEqual(['auth']);
    expect(sessionGuard(route({ auth: ['session', 'api-key'] }))?.enforces).toEqual([]);
    expect(permissionGuard(route({ permission: 'notes.read' }))?.enforces).toEqual(['permission']);
  });

  describe('on requests', () => {
    let t: TestApp;
    afterEach(async () => t.close());

    it('sets the actor for a mixed route, and the other guard decides', async () => {
      const apiKeyGuard: HttpGuard = (r) =>
        r.auth?.includes('api-key')
          ? {
              enforces: ['auth'],
              middleware: async (ctx, next) => (ctx.actor ? next() : Response.json({ error: 'no actor' }, { status: 401 })),
            }
          : undefined;
      const table = routes((r) => {
        r.group({ auth: ['session', 'api-key'] }, (g) => g.get('/mixed', ({ ctx }) => ({ actor: ctx.actor?.id })));
        r.group({ auth: 'session', permission: 'notes.read' }, (g) => g.get('/notes', () => ({ ok: true })));
      });
      t = await testApp();
      t.app.instance(HTTP_GUARDS, [...t.app.get(HTTP_GUARDS), apiKeyGuard]);
      t.app.get(PERMISSIONS).register(definePermissions('notes', ['read']));
      const hono = buildHonoApp(t.app, [table]);
      const user = await t.app.get(USERS).create(TENANT, { email: 'g@example.com' });
      const { token } = await t.app.get(SESSIONS).create({ tenantId: TENANT, userId: user.id, method: 'test', place: {} });
      const jar = new Jar();
      jar.cookies.set('__Host-lw_session', token);
      const ok = await hono.request('https://app.example.com/mixed', { headers: jar.headers() });
      expect(await ok.json()).toEqual({ actor: user.id });
      expect((await hono.request('https://app.example.com/mixed')).status).toBe(401);
      const denied = await hono.request('https://app.example.com/notes', { headers: jar.headers() });
      expect(denied.status).toBe(403);
      expect((await hono.request('https://app.example.com/notes')).status).toBe(401);
    });

    it('puts the surface of the session on the actor', async () => {
      t = await testApp();
      const table = routes((r) => r.group({ auth: 'session' }, (g) => g.get('/surface', ({ ctx }) => ({ surface: sessionActorOf(ctx)?.surface }))));
      const hono = buildHonoApp(t.app, [table]);
      const user = await t.app.get(USERS).create(TENANT, { email: 's@example.com' });
      const asked = async (surface?: 'miniapp') => {
        const { token } = await t.app.get(SESSIONS).create({ tenantId: TENANT, userId: user.id, method: 'test', place: {}, ...(surface === undefined ? {} : { surface }) });
        const jar = new Jar();
        jar.cookies.set('__Host-lw_session', token);
        return (await hono.request('https://app.example.com/surface', { headers: jar.headers() })).json();
      };
      expect([await asked('miniapp'), await asked()]).toEqual([{ surface: 'miniapp' }, { surface: 'browser' }]);
    });

    it('makes the tenant of the session the tenant of the request, apart from parallel requests of another tenant', async () => {
      t = await testApp({ sections: { db: { driver: 'pglite' } } });
      const api = routes((r) =>
        r.group({ auth: 'session' }, (g) =>
          g.get('/tenant', async ({ ctx }) => {
            await new Promise((resolve) => setImmediate(resolve));
            return [currentTenant(), ctx.get(TENANT_SCOPE).tenantId];
          }),
        ),
      );
      const hono = buildHonoApp(t.app, [api]);
      const jarOf = async (tenantId: string) => {
        const user = await t.app.get(USERS).create(tenantId, { email: 'same@example.com' });
        const { token } = await t.app.get(SESSIONS).create({ tenantId, userId: user.id, method: 'test', place: {} });
        const jar = new Jar();
        jar.cookies.set('__Host-lw_session', token);
        return { tenantId, jar };
      };
      const jars = [await jarOf(TENANT), await jarOf('0190f0f0-0000-7000-8000-00000000000b')];
      const asked = [...jars, ...jars, ...jars];
      const answers = await Promise.all(asked.map(async ({ jar }) => (await hono.request('https://app.example.com/tenant', { headers: jar.headers() })).json()));
      expect(answers).toEqual(asked.map(({ tenantId }) => [tenantId, tenantId]));
    });

    it('reads the roles and leaves once for the second-factor check and the permission guard', async () => {
      const table = routes((r) => r.group({ auth: 'session', permission: 'notes.read' }, (g) => g.get('/notes', () => ({ ok: true }))));
      t = await testApp({ auth: { totp: { requiredFor: ['operator'] }, secondFactor: { default: 'fake' } } });
      t.app.get(PERMISSIONS).register(definePermissions('notes', ['read']));
      const hono = buildHonoApp(t.app, [table]);
      const user = await t.app.get(USERS).create(TENANT, { email: 'op@example.com' });
      const rbac = t.app.get(RBAC);
      const role = await rbac.createRole(SYSTEM, { slug: 'operator', label: 'Operator' });
      await rbac.grant(SYSTEM, role.id, ['notes.read']);
      await rbac.assign(SYSTEM, user.id, role.id, TENANT);
      (t.app.get(AUTH_SECOND_FACTORS).driver() as FakeSecondFactor).enable(user.id, '135790');
      const { token } = await t.app.get(SESSIONS).create({ tenantId: TENANT, userId: user.id, method: 'test', place: {} });
      const jar = new Jar();
      jar.cookies.set('__Host-lw_session', token);
      const statements = recordQueries(t.app.get(DB));
      const res = await hono.request('https://app.example.com/notes', { headers: jar.headers() });
      expect(res.status).toBe(200);
      expect(statements.filter((s) => s.includes('user_roles'))).toHaveLength(1);
      expect(statements.filter((s) => s.includes('role_permissions'))).toHaveLength(1);
    });
  });
});

/** The SQL text of each statement that `db` (a PGlite Db) runs from now on, outside a transaction. */
function recordQueries(db: Db): string[] {
  const client = (db.orm as unknown as { $client: { query: (...args: unknown[]) => Promise<unknown> } }).$client;
  const statements: string[] = [];
  const query = client.query.bind(client);
  client.query = (...args: unknown[]) => {
    statements.push(String(args[0]));
    return query(...args);
  };
  return statements;
}
