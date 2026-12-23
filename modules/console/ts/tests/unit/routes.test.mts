import { AUDIT } from '@launchwrighthq/audit';
import { DYNAMIC_CONFIG } from '@launchwrighthq/config';
import { afterEach, describe, expect, it } from 'vitest';
import type { AdminView, ApiKeyView, RoleList, SettingView } from '../../src/index.mts';
import { bootConsole, json, OUTSIDER, OWNER, T1, T2, type TestConsole, VIEWER } from '../support/console.mts';

let t: TestConsole;
afterEach(async () => {
  await t.close();
});

describe('preferences', () => {
  it('saves a value per user and tenant, and gives null when there is none', async () => {
    t = await bootConsole();
    expect(await (await t.call(VIEWER.userId, '/v1/console/preferences/grid.audit')).json()).toEqual({ key: 'grid.audit', value: null });
    const layout = { order: ['at', 'action'], hidden: ['via'] };
    const put = await t.call(VIEWER.userId, '/v1/console/preferences/grid.audit', json('PUT', { value: layout }));
    expect(put.status).toBe(200);
    expect(await (await t.call(VIEWER.userId, '/v1/console/preferences/grid.audit')).json()).toEqual({ key: 'grid.audit', value: layout });
    await t.call(VIEWER.userId, '/v1/console/preferences/grid.audit', json('PUT', { value: { order: [], hidden: [] } }));
    expect(((await (await t.call(VIEWER.userId, '/v1/console/preferences/grid.audit')).json()) as { value: unknown }).value).toEqual({ order: [], hidden: [] });
    expect(await (await t.call(OWNER.userId, '/v1/console/preferences/grid.audit')).json()).toEqual({ key: 'grid.audit', value: null });
  });

  it('deletes the saved value when a console saves null', async () => {
    t = await bootConsole();
    await t.call(VIEWER.userId, '/v1/console/preferences/grid.audit', json('PUT', { value: { order: ['at'], hidden: [] } }));
    const reset = await t.call(VIEWER.userId, '/v1/console/preferences/grid.audit', json('PUT', { value: null }));
    expect(reset.status).toBe(200);
    expect(await reset.json()).toEqual({ key: 'grid.audit', value: null });
    expect(await (await t.call(VIEWER.userId, '/v1/console/preferences/grid.audit')).json()).toEqual({ key: 'grid.audit', value: null });
    expect((await t.call(VIEWER.userId, '/v1/console/preferences/grid.audit', json('PUT', { value: null }))).status).toBe(200);
  });

  it('refuses a bad key with 400 and a value over the size limit with 400', async () => {
    t = await bootConsole({ config: { console: { preferences: { maxBytes: 256 } } } });
    const bad = await t.call(VIEWER.userId, '/v1/console/preferences/Bad%20Key');
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: { code: 'api.input.invalid' } });
    const big = await t.call(VIEWER.userId, '/v1/console/preferences/grid.x', json('PUT', { value: 'x'.repeat(300) }));
    expect(big.status).toBe(400);
    expect(await big.json()).toMatchObject({ error: { code: 'console.preference.size' } });
  });

  it('refuses a caller without console.enter', async () => {
    t = await bootConsole();
    expect((await t.call(OUTSIDER.userId, '/v1/console/preferences/grid.audit')).status).toBe(403);
  });
});

describe('roles and admins', () => {
  it('lists the roles of the tenant with their leaves and the catalogue', async () => {
    t = await bootConsole();
    const list = (await (await t.call(VIEWER.userId, '/v1/console/roles')).json()) as RoleList;
    const slugs = list.rows.map((r) => r.slug);
    expect(slugs).toEqual(expect.arrayContaining(['owner', 'viewer', 'outsider']));
    expect(list.rows.find((r) => r.slug === 'owner')).toMatchObject({ owner: true, permissions: list.catalogue });
    expect(list.rows.find((r) => r.slug === 'viewer')?.permissions).toContain('console.enter');
    expect(list.catalogue).toContain('roles.write');
  });

  it('creates a role, grants and revokes leaves, and audits each write', async () => {
    t = await bootConsole();
    const created = await t.call(OWNER.userId, '/v1/console/roles', json('POST', { slug: 'editor', label: 'Editor' }));
    expect(created.status).toBe(200);
    const role = (await created.json()) as { id: string; tenantId: string };
    expect(role.tenantId).toBe(T1);
    expect((await t.call(OWNER.userId, `/v1/console/roles/${role.id}/grant`, json('POST', { permissions: ['console.enter', 'roles.read'] }))).status).toBe(200);
    expect((await t.call(OWNER.userId, `/v1/console/roles/${role.id}/revoke`, json('POST', { permissions: ['roles.read'] }))).status).toBe(200);
    const list = (await (await t.call(OWNER.userId, '/v1/console/roles')).json()) as RoleList;
    expect(list.rows.find((r) => r.slug === 'editor')?.permissions).toEqual(['console.enter']);
    const page = await t.app.get(AUDIT).query({ tenantId: T1, limit: 10 });
    expect(page.rows.map((r) => r.action)).toEqual(expect.arrayContaining(['roles.create', 'roles.grant', 'roles.revoke']));
  });

  it('turns rbac refusals into 403 and 409', async () => {
    t = await bootConsole();
    const dup = await t.call(OWNER.userId, '/v1/console/roles', json('POST', { slug: 'viewer', label: 'Again' }));
    expect(dup.status).toBe(409);
    expect(await dup.json()).toMatchObject({ error: { code: 'rbac.role.exists' } });
    expect((await t.call(VIEWER.userId, '/v1/console/roles', json('POST', { slug: 'nope', label: 'No' }))).status).toBe(403);
  });

  it('deletes a role through rbac: owner refused, assigned needs force, audited', async () => {
    t = await bootConsole();
    const roles = (await (await t.call(OWNER.userId, '/v1/console/roles')).json()) as RoleList;
    const owner = roles.rows.find((r) => r.owner);
    const viewer = roles.rows.find((r) => r.slug === 'viewer');
    const refused = await t.call(OWNER.userId, `/v1/console/roles/${owner?.id}/delete`, json('POST', { force: true }));
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: { code: 'rbac.role.reserved' } });
    const assigned = await t.call(OWNER.userId, `/v1/console/roles/${viewer?.id}/delete`, json('POST', {}));
    expect(assigned.status).toBe(409);
    expect(await assigned.json()).toMatchObject({ error: { code: 'rbac.role.assigned' } });
    expect((await t.call(VIEWER.userId, `/v1/console/roles/${viewer?.id}/delete`, json('POST', { force: true }))).status).toBe(403);
    expect((await t.call(OWNER.userId, `/v1/console/roles/${viewer?.id}/delete`, json('POST', { force: true }))).status).toBe(200);
    const after = (await (await t.call(OWNER.userId, '/v1/console/roles')).json()) as RoleList;
    expect(after.rows.map((r) => r.slug)).not.toContain('viewer');
    const page = await t.app.get(AUDIT).query({ tenantId: T1, action: 'roles.delete', limit: 10 });
    expect(page.rows).toMatchObject([{ entityId: viewer?.id, actorId: OWNER.userId }]);
  });

  it('lists the users that hold a role, pages and filters them, and assigns', async () => {
    t = await bootConsole();
    const page = (await (await t.call(VIEWER.userId, '/v1/console/admins?pageSize=2')).json()) as { rows: AdminView[]; total: number };
    expect(page.total).toBe(3);
    expect(page.rows.map((r) => r.userId)).toEqual(['u-outsider', 'u-owner']);
    const owner = (await (await t.call(VIEWER.userId, '/v1/console/admins?q=OWN')).json()) as { rows: AdminView[] };
    expect(owner.rows).toEqual([{ userId: 'u-owner', roles: [expect.objectContaining({ slug: 'owner', global: true })] }]);
    const roles = (await (await t.call(OWNER.userId, '/v1/console/roles')).json()) as RoleList;
    const viewer = roles.rows.find((r) => r.slug === 'viewer');
    expect((await t.call(OWNER.userId, '/v1/console/admins/assign', json('POST', { userId: 'u-new', roleId: viewer?.id }))).status).toBe(200);
    const after = (await (await t.call(OWNER.userId, '/v1/console/admins?q=u-new')).json()) as { rows: AdminView[] };
    expect(after.rows[0]?.roles).toEqual([expect.objectContaining({ slug: 'viewer', global: false })]);
    expect((await t.call(OWNER.userId, '/v1/console/admins/unassign', json('POST', { userId: 'u-new', roleId: viewer?.id }))).status).toBe(200);
    expect(((await (await t.call(OWNER.userId, '/v1/console/admins?q=u-new')).json()) as { rows: AdminView[] }).rows).toEqual([]);
  });
});

describe('settings', () => {
  it('describes every key and changes and resets one with a reason', async () => {
    t = await bootConsole();
    const fields = (await (await t.call(VIEWER.userId, '/v1/console/settings')).json()) as SettingView[];
    expect(fields.find((f) => f.key === 'feed.mode')).toMatchObject({ type: 'enum', options: ['fast', 'safe'], effective: 'safe', source: 'default' });
    expect((await t.call(VIEWER.userId, '/v1/console/settings/feed.mode', json('PUT', { value: 'fast', reason: 'try' }))).status).toBe(403);
    expect((await t.call(OWNER.userId, '/v1/console/settings/feed.mode', json('PUT', { value: 'fast', reason: 'spring' }))).status).toBe(200);
    expect(t.app.get(DYNAMIC_CONFIG).get('feed.mode')).toBe('fast');
    const bad = await t.call(OWNER.userId, '/v1/console/settings/feed.mode', json('PUT', { value: 'nope', reason: 'x' }));
    expect(bad.status).toBe(400);
    expect((await t.call(OWNER.userId, '/v1/console/settings/feed.limit', json('PUT', { value: 5, reason: 'small', scope: 'tenant' }))).status).toBe(200);
    expect(t.app.get(DYNAMIC_CONFIG).get('feed.limit', { tenantId: T1 })).toBe(5);
    expect(t.app.get(DYNAMIC_CONFIG).get('feed.limit')).toBe(20);
    const reset = await t.call(OWNER.userId, '/v1/console/settings/feed.mode/reset', json('POST', { reason: 'done' }));
    expect(await reset.json()).toEqual({ key: 'feed.mode', removed: true });
    expect(t.app.get(DYNAMIC_CONFIG).get('feed.mode')).toBe('safe');
    expect((await t.call(OWNER.userId, '/v1/console/settings/feed.mode', json('PUT', { value: 'fast', reason: ' ' }))).status).toBe(400);
  });

  it('writes an audit row with the value before and after, the reason and the address for a change and a reset', async () => {
    t = await bootConsole();
    // `lwRemoteAddr` is the peer address that the Node server gives; without trusted proxies it is the client address.
    const put = { ...json('PUT', { value: 'fast', reason: 'spring' }), headers: { 'x-test-user': OWNER.userId, 'content-type': 'application/json' } };
    expect((await t.hono.request('/v1/console/settings/feed.mode', put, { lwRemoteAddr: '203.0.113.7' })).status).toBe(200);
    expect((await t.call(OWNER.userId, '/v1/console/settings/feed.mode/reset', json('POST', { reason: 'done' }))).status).toBe(200);
    const page = await t.app.get(AUDIT).query({ tenantId: T1, entity: 'config', limit: 10 });
    const rows = page.rows.map((r) => ({ action: r.action, entityId: r.entityId, actorId: r.actorId, before: r.before, after: r.after, meta: r.meta, reason: r.reason, ip: r.ip }));
    expect(rows).toEqual([
      {
        action: 'console.settings.reset',
        entityId: 'feed.mode',
        actorId: OWNER.userId,
        before: { value: 'fast' },
        after: { value: 'safe' },
        meta: { reason: 'done', scope: 'global', removed: true },
        reason: 'done',
        ip: null,
      },
      {
        action: 'console.settings.set',
        entityId: 'feed.mode',
        actorId: OWNER.userId,
        before: { value: 'safe' },
        after: { value: 'fast' },
        meta: { reason: 'spring', scope: 'global' },
        reason: 'spring',
        ip: '203.0.113.7',
      },
    ]);
  });

  it('writes no audit row for a refused setting change', async () => {
    t = await bootConsole();
    expect((await t.call(OWNER.userId, '/v1/console/settings/feed.mode', json('PUT', { value: 'nope', reason: 'x' }))).status).toBe(400);
    expect((await t.app.get(AUDIT).query({ tenantId: T1, entity: 'config', limit: 10 })).rows).toEqual([]);
  });

  it('lists the history of a key, newest first, without the rows of another tenant', async () => {
    t = await bootConsole();
    const config = t.app.get(DYNAMIC_CONFIG);
    await config.set('feed.limit', 7, 'op:other', 'other tenant', { scope: 'tenant', scopeId: T2 });
    expect((await t.call(OWNER.userId, '/v1/console/settings/feed.limit', json('PUT', { value: 9, reason: 'global change' }))).status).toBe(200);
    expect((await t.call(OWNER.userId, '/v1/console/settings/feed.limit', json('PUT', { value: 5, reason: 'own tenant', scope: 'tenant' }))).status).toBe(200);
    const res = await t.call(VIEWER.userId, '/v1/console/settings/feed.limit/history');
    expect(res.status).toBe(200);
    const rows = (await res.json()) as Array<{ scope: string; newValue: unknown; reason: string; updatedBy: string }>;
    expect(rows.map((r) => [r.scope, r.newValue, r.reason, r.updatedBy])).toEqual([
      ['tenant', 5, 'own tenant', OWNER.userId],
      ['global', 9, 'global change', OWNER.userId],
    ]);
    expect((await t.call(VIEWER.userId, '/v1/console/settings/feed.nope/history')).status).toBe(400);
  });

  it('describes a flag and changes its rollout with a reason', async () => {
    t = await bootConsole();
    const flag = { enabled: true, rollout: { by: 'user', percent: 30 } };
    const fields = (await (await t.call(VIEWER.userId, '/v1/console/settings')).json()) as SettingView[];
    expect(fields.find((f) => f.key === 'feed.beta')).toMatchObject({ type: 'flag', effective: { enabled: false }, scope: 'tenant' });
    expect((await t.call(OWNER.userId, '/v1/console/settings/feed.beta', json('PUT', { value: flag }))).status).toBe(400);
    expect((await t.call(OWNER.userId, '/v1/console/settings/feed.beta', json('PUT', { value: { enabled: 'yes' }, reason: 'bad' }))).status).toBe(400);
    expect((await t.call(OWNER.userId, '/v1/console/settings/feed.beta', json('PUT', { value: flag, reason: 'beta', scope: 'tenant' }))).status).toBe(200);
    const config = t.app.get(DYNAMIC_CONFIG);
    expect(config.get('feed.beta', { tenantId: T1 })).toEqual(flag);
    expect(config.flags.enabled('feed.beta', { tenantId: T2, userId: 'u-1' })).toBe(false);
    expect((await config.history('feed.beta'))[0]).toMatchObject({ reason: 'beta', updatedBy: OWNER.userId });
    const after = (await (await t.call(OWNER.userId, '/v1/console/settings')).json()) as SettingView[];
    expect(after.find((f) => f.key === 'feed.beta')).toMatchObject({ effective: flag, source: 'tenant' });
  });
});

describe('API keys', () => {
  it('creates a key once, lists it without the secret, and revokes it', async () => {
    t = await bootConsole();
    const created = await t.call(OWNER.userId, '/v1/console/api-keys', json('POST', { name: 'ci', scopes: ['roles.read'] }));
    expect(created.status).toBe(200);
    const { key, record } = (await created.json()) as { key: string; record: ApiKeyView };
    expect(key).toMatch(/^lw_/);
    const list = (await (await t.call(OWNER.userId, '/v1/console/api-keys')).json()) as ApiKeyView[];
    expect(list).toEqual([expect.objectContaining({ id: record.id, name: 'ci', scopes: ['roles.read'], revokedAt: null })]);
    expect(JSON.stringify(list)).not.toContain(key);
    expect((await t.call(OWNER.userId, `/v1/console/api-keys/${record.id}/revoke`, json('POST', {}))).status).toBe(200);
    expect((await t.call(OWNER.userId, `/v1/console/api-keys/${record.id}/revoke`, json('POST', {}))).status).toBe(404);
    const audit = await t.app.get(AUDIT).query({ tenantId: T1, limit: 10 });
    expect(JSON.stringify(audit.rows)).not.toContain(key);
    expect((await t.call(VIEWER.userId, '/v1/console/api-keys')).status).toBe(403);
  });
});
