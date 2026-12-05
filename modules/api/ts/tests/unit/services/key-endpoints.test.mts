import { buildHonoApp, routes } from '@launchwrighthq/http';
import { definePermissions, PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { API_KEYS, keyEndpoints } from '../../../src/index.mts';
import { bearer, bootApi, EDITOR, json, SYSTEM, type TestApi } from '../../support/api.mts';

let api: TestApi;
beforeEach(async () => {
  api = await bootApi();
  api.app.get(PERMISSIONS).register(definePermissions('keys', ['read', 'write']));
  const rbac = api.app.get(RBAC);
  const role = await rbac.createRole(SYSTEM, { slug: 'key-admin', label: 'Key admin', tenantId: EDITOR.tenantId });
  await rbac.grant(SYSTEM, role.id, ['keys.read', 'keys.write']);
  await rbac.assign(SYSTEM, EDITOR.userId, role.id, EDITOR.tenantId);
});
afterEach(async () => api.close());

function hono() {
  const keys = keyEndpoints({ read: 'keys.read', write: 'keys.write' });
  return buildHonoApp(api.app, [
    routes((r) =>
      r.api({ version: 'v1', auth: ['session', 'api-key'] }, (a) => {
        a.get('/keys', keys.list);
        a.post('/keys', keys.create);
        a.post('/keys/:id/rotate', keys.rotate);
        a.delete('/keys/:id', keys.revoke);
      }),
    ),
  ]);
}

describe('keyEndpoints', () => {
  it('lets a key create, list, rotate and revoke a weaker key', async () => {
    const manager = await api.app.get(API_KEYS).create(EDITOR, { name: 'manager', scopes: ['notes.read', 'keys.read', 'keys.write'] });
    const app = hono();
    const made = await app.request('/v1/keys', json({ name: 'child', scopes: ['notes.read'] }, bearer(manager.key)));
    expect(made.status).toBe(201);
    const child = (await made.json()) as { key: { id: string; scopes: string[] }; secret: string };
    expect(child.key.scopes).toEqual(['notes.read']);
    const list = (await (await app.request('/v1/keys', { headers: bearer(manager.key) })).json()) as { keys: Array<{ name: string; current: boolean }> };
    expect(list.keys.map((k) => [k.name, k.current]).sort()).toEqual([
      ['child', false],
      ['manager', true],
    ]);
    const rotated = (await (await app.request(`/v1/keys/${child.key.id}/rotate`, json({}, bearer(manager.key)))).json()) as { secret: string };
    expect(rotated.secret).not.toBe(child.secret);
    const revoked = await app.request(`/v1/keys/${child.key.id}`, { method: 'DELETE', headers: bearer(manager.key) });
    expect(((await revoked.json()) as { key: { revokedAt: string | null } }).key.revokedAt).not.toBeNull();
  });

  it('refuses a scope the calling key does not hold with 403', async () => {
    const manager = await api.app.get(API_KEYS).create(EDITOR, { name: 'manager', scopes: ['keys.write'] });
    const res = await hono().request('/v1/keys', json({ name: 'child', scopes: ['notes.publish'] }, bearer(manager.key)));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('api.key.not-held');
  });

  it('caps the expiry of a new key at the expiry of the calling key', async () => {
    const end = new Date(Date.now() + 3_600_000);
    const manager = await api.app.get(API_KEYS).create(EDITOR, { name: 'manager', scopes: ['notes.read', 'keys.write'], expiresAt: end });
    const app = hono();
    const made = await app.request('/v1/keys', json({ name: 'child', scopes: ['notes.read'] }, bearer(manager.key)));
    expect(((await made.json()) as { key: { expiresAt: string } }).key.expiresAt).toBe(end.toISOString());
    const late = await app.request('/v1/keys', json({ name: 'late', scopes: ['notes.read'], expiresAt: new Date(end.getTime() + 1000).toISOString() }, bearer(manager.key)));
    expect(late.status).toBe(400);
    expect(((await late.json()) as { error: { code: string } }).error.code).toBe('api.key.expiry');
  });

  it('refuses a session caller with api.key.caller', async () => {
    const res = await hono().request('/v1/keys', { headers: { 'x-test-user': EDITOR.userId } });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('api.key.caller');
  });
});
