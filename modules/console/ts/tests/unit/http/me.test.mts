import type { Stamp } from '@launchwrighthq/kernel';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import { type ConsoleExtension, consoleModules, installedModules, type Me, queueConsole } from '../../../src/index.mts';
import { bootConsole, OUTSIDER, OWNER, type TestConsole, VIEWER, VIEWER_LEAVES } from '../../support/console.mts';

const STAMP: Stamp = { version: '1.4.0', release: '1842-a1b2c3d', commit: null, builtAt: '2026-11-15T10:00:00.000Z' };

let t: TestConsole | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

describe('GET /v1/console/me', () => {
  it('gives the actor, the leaves in the tenant, the environment, the stamp and the modules', async () => {
    t = await bootConsole({ config: { stamp: STAMP, console: { environment: 'staging', modules: ['auth'] } } });
    const res = await t.call(VIEWER.userId, '/v1/console/me');
    expect(res.status).toBe(200);
    expect(res.headers.get('x-lw-release')).toBe(STAMP.release);
    const me = (await res.json()) as Me;
    expect(me.actor).toEqual({ userId: VIEWER.userId, tenantId: VIEWER.tenantId, via: 'session', impersonatorId: null });
    expect(me.permissions).toEqual([...VIEWER_LEAVES].sort());
    expect(me.tenant).toEqual({ id: VIEWER.tenantId });
    expect(me.environment).toBe('staging');
    expect(me.version).toBe(STAMP.version);
    expect(me.release).toBe(STAMP.release);
    expect(me.modules).toEqual(expect.arrayContaining(['api', 'audit', 'auth', 'config', 'console', 'db', 'http', 'rbac']));
    expect(me.modules).not.toContain('approvals');
  });

  it('gives the owner every leaf of the registry', async () => {
    t = await bootConsole();
    const me = (await (await t.call(OWNER.userId, '/v1/console/me')).json()) as Me;
    expect(me.permissions).toEqual(t.app.get(PERMISSIONS).all());
    expect(me.environment).toBe('test');
    expect([me.version, me.release]).toEqual(['0.0.0', 'dev']);
  });

  it('narrows the leaves to the scopes of a key or token', async () => {
    t = await bootConsole();
    const res = await t.call(OWNER.userId, '/v1/console/me', { headers: { 'x-test-scopes': 'console.enter,roles.read,not.held' } });
    expect(((await res.json()) as Me).permissions).toEqual(['console.enter', 'roles.read']);
  });

  it('answers 401 without an actor and 403 without console.enter', async () => {
    t = await bootConsole();
    expect((await t.call(null, '/v1/console/me')).status).toBe(401);
    const res = await t.call(OUTSIDER.userId, '/v1/console/me');
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: 'api.permission.denied' } });
  });

  it('reads the leaves at each request, so a revoke applies at once', async () => {
    t = await bootConsole();
    const { RBAC } = await import('@launchwrighthq/rbac');
    const before = (await (await t.call(VIEWER.userId, '/v1/console/me')).json()) as Me;
    expect(before.permissions).toContain('console.settings.read');
    const role = (await t.app.get(RBAC).rolesOf(VIEWER.userId, VIEWER.tenantId))[0];
    await t.app.get(RBAC).revoke({ userId: 'seed', tenantId: VIEWER.tenantId, via: 'system' }, role?.id ?? '', ['console.settings.read']);
    const after = (await (await t.call(VIEWER.userId, '/v1/console/me')).json()) as Me;
    expect(after.permissions).not.toContain('console.settings.read');
  });
});

describe('GET /v1/console/me operator', () => {
  it('gives the role label and no name or email when no extension knows the user', async () => {
    t = await bootConsole();
    const me = (await (await t.call(VIEWER.userId, '/v1/console/me')).json()) as Me;
    expect(me.operator).toEqual({ name: null, email: null, role: 'Viewer' });
  });

  it('takes the name and the email from the extension that gives an operator profile', async () => {
    const asked: Array<{ userId: string; tenantId: string }> = [];
    const people: ConsoleExtension = {
      module: 'people',
      endpoints: () => undefined,
      operator: async (_ctx, actor) => {
        asked.push(actor);
        return { name: 'Vera Viewer', email: '' };
      },
    };
    t = await bootConsole({ extensions: [people] });
    const me = (await (await t.call(VIEWER.userId, '/v1/console/me')).json()) as Me;
    expect(me.operator).toEqual({ name: 'Vera Viewer', email: null, role: 'Viewer' });
    expect(asked).toEqual([{ userId: VIEWER.userId, tenantId: VIEWER.tenantId }]);
  });
});

describe('GET /v1/console/me modules', () => {
  it('leaves queue out when the queueConsole extension is not mounted', async () => {
    t = await bootConsole({ config: { console: { modules: ['queue'] } } });
    expect(((await (await t.call(VIEWER.userId, '/v1/console/me')).json()) as Me).modules).not.toContain('queue');
  });

  it('lists queue when the queueConsole extension is mounted', async () => {
    t = await bootConsole({ extensions: [queueConsole] });
    expect(((await (await t.call(VIEWER.userId, '/v1/console/me')).json()) as Me).modules).toContain('queue');
  });
});

describe('consoleModules', () => {
  it('drops a mounted-only module that no extension mounts and keeps the others', () => {
    expect(consoleModules(['audit', 'queue', 'rbac'], ['audit'])).toEqual(['audit', 'rbac']);
    expect(consoleModules(['audit'], ['queue'])).toEqual(['audit', 'queue']);
  });
});

describe('installedModules', () => {
  it('lists the providers that bound a token, without kernel and app, plus extra names', async () => {
    t = await bootConsole();
    const names = installedModules(t.app, ['notifications']);
    expect(names).toEqual([...names].sort());
    expect(names).toContain('notifications');
    expect(names).toContain('console');
    expect(names).not.toContain('kernel');
    expect(names).not.toContain('app');
  });
});
