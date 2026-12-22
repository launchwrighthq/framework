import { readFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { currentTenant, DB, TENANT_SCOPE } from '@launchwrighthq/db';
import { ACTOR_HEADER, ACTOR_SIG_HEADER, buildHonoApp, HTTP_MIDDLEWARE, RATE_POLICIES, routes, signActor } from '@launchwrighthq/http';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACCOUNTS } from '@launchwrighthq/kernel';
import { API_KEY, API_KEYS, apiConfig, apiKeys, ApiKeyService, KeyFormat, keyActor, sha256Hex } from '../../../src/index.mts';
import { bearer, bootApi, EDITOR, json, READER, T1, T2, tenantHost, type TestApi } from '../../support/api.mts';
import { sharedRatePolicies } from '../../support/rate-policies.mts';

const FORWARD_KEY = 'forward-key-forward-key-forward-key';

let api: TestApi;
beforeEach(async () => {
  api = await bootApi();
});
afterEach(async () => api.close());

/** The app process that a forward test sends to. */
let target: Server | undefined;
afterEach(async () => {
  const server = target;
  target = undefined;
  if (server === undefined) return;
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

describe('API keys', () => {
  it('gives an lw_ key once and stores only its SHA-256', async () => {
    const { key, record } = await api.app.get(API_KEYS).create(EDITOR, { name: 'ci', scopes: ['notes.read', 'notes.read'] });
    expect(key).toMatch(API_KEY);
    expect(record).toMatchObject({ tenantId: T1, userId: EDITOR.userId, name: 'ci', prefix: key.slice(0, 15), scopes: ['notes.read'] });
    expect(record).not.toHaveProperty('hash');
    const [row] = await api.app.get(DB).select().from(apiKeys);
    expect(row?.hash).toBe(sha256Hex(key));
    expect(Object.values(row ?? {})).not.toContain(key);
  });

  it('refuses a scope the creator does not hold and a scope that is not a leaf', async () => {
    const keys = api.app.get(API_KEYS);
    await expect(keys.create(READER, { name: 'x', scopes: ['notes.publish'] })).rejects.toMatchObject({ code: 'api.key.not-held' });
    await expect(keys.create(EDITOR, { name: 'x', scopes: ['Notes'] })).rejects.toMatchObject({ code: 'api.key.scope' });
  });

  it('verifies a live key and refuses a wrong, revoked or expired one', async () => {
    const keys = api.app.get(API_KEYS);
    const { key, record } = await keys.create(EDITOR, { name: 'ci', scopes: [] });
    expect((await keys.verify(key))?.id).toBe(record.id);
    const forged = `${key.slice(0, 15)}${'A'.repeat(32)}`;
    expect(await keys.verify(forged)).toBeUndefined();
    expect(await keys.verify('lw_short')).toBeUndefined();
    expect(await keys.revoke(T1, record.id)).toBe(true);
    expect(await keys.revoke(T1, record.id)).toBe(false);
    expect(await keys.verify(key)).toBeUndefined();
    const old = await keys.create(EDITOR, { name: 'old', scopes: [], expiresAt: new Date(Date.now() - 1000) });
    expect(await keys.verify(old.key)).toBeUndefined();
  });

  it('writes last_used_at at most once per touchSeconds', async () => {
    let now = new Date('2026-11-11T10:00:00Z');
    const keys = new ApiKeyService(api.app.get(DB), { can: async () => true }, 60, () => now);
    const { key, record } = await keys.create(EDITOR, { name: 'ci', scopes: [] });
    expect(record.lastUsedAt).toBeNull();
    expect((await keys.verify(key))?.lastUsedAt).toEqual(now);
    const first = now;
    now = new Date(first.getTime() + 30_000);
    expect((await keys.verify(key))?.lastUsedAt).toEqual(first);
    now = new Date(first.getTime() + 61_000);
    expect((await keys.verify(key))?.lastUsedAt).toEqual(now);
  });

  it('lists the keys of a tenant without hashes', async () => {
    const keys = api.app.get(API_KEYS);
    await keys.create(EDITOR, { name: 'a', scopes: [] });
    await keys.create(READER, { name: 'b', scopes: [] });
    expect((await keys.list(T1)).map((k) => k.name).sort()).toEqual(['a', 'b']);
    expect((await keys.list(T1, READER.userId)).map((k) => k.name)).toEqual(['b']);
    expect(await keys.list('0190f0f0-0000-7000-8000-0000000000ff')).toEqual([]);
  });
});

describe('the api-key guard', () => {
  it('sets ctx.actor with via api-key, and answers 401 without or with a bad key', async () => {
    const key = await api.key(EDITOR, ['notes.read']);
    const hono = buildHonoApp(api.app, [routes((r) => r.api({ version: 'v9', auth: 'api-key' }, (a) => a.get('/me', ({ ctx }) => ({ actor: ctx.actor }))))]);
    const ok = (await (await hono.request('/v9/me', { headers: bearer(key) })).json()) as { actor: Record<string, unknown> };
    expect(ok.actor).toMatchObject({ id: EDITOR.userId, userId: EDITOR.userId, tenantId: T1, via: 'api-key', scopes: ['notes.read'] });
    const missing = await hono.request('/v9/me');
    expect(missing.status).toBe(401);
    expect(missing.headers.get('www-authenticate')).toBe('Bearer');
    const bad = await hono.request('/v9/me', { headers: bearer(`lw_${'x'.repeat(44)}`) });
    expect(bad.status).toBe(401);
    expect(bad.headers.get('www-authenticate')).toBe('Bearer error="invalid_token"');
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe('api.key.invalid');
  });

  it('sends no WWW-Authenticate when api.keys.wwwAuthenticate is false', async () => {
    await api.close();
    api = await bootApi({ api: { keys: { wwwAuthenticate: false } } });
    const hono = buildHonoApp(api.app, [routes((r) => r.api({ version: 'v9', auth: 'api-key' }, (a) => a.get('/me', () => ({}))))]);
    const missing = await hono.request('/v9/me');
    const bad = await hono.request('/v9/me', { headers: bearer(`lw_${'x'.repeat(44)}`) });
    expect([missing.status, missing.headers.has('www-authenticate'), bad.status, bad.headers.has('www-authenticate')]).toEqual([401, false, 401, false]);
  });

  it('leaves a request without a key to the other auth methods of the route', async () => {
    const hono = buildHonoApp(api.app, [
      routes((r) => r.api({ version: 'v9', auth: ['session', 'api-key'] }, (a) => a.get('/me', ({ ctx }) => ({ actor: ctx.actor?.id ?? null })))),
    ]);
    expect(await (await hono.request('/v9/me', { headers: { 'x-test-user': EDITOR.userId } })).json()).toEqual({ actor: EDITOR.userId });
  });

  it('forwards a key actor with its scope leaves under v2', async () => {
    const seen: IncomingHttpHeaders[] = [];
    const server = createServer((req, res) => {
      seen.push(req.headers);
      res.end('{}');
    });
    target = server;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await api.close();
    api = await bootApi({ api: { scopes: { aliases: { 'notes:read': 'notes.read' } } }, http: { forward: { key: FORWARD_KEY, targets: { 'admin.serve': base } } } });
    const key = await api.key(EDITOR, ['notes.write', 'notes:read']);
    const hono = buildHonoApp(api.app, [routes((r) => r.forward({ name: 'domain', prefix: '/fwd', target: 'admin.serve', auth: 'api-key' }))]);
    expect((await hono.request('/fwd/items', { headers: bearer(key) })).status).toBe(200);
    const value = String(seen[0]?.[ACTOR_HEADER]);
    expect(JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))).toEqual({
      userId: EDITOR.userId,
      sessionId: null,
      tenantId: T1,
      via: 'api-key',
      scopes: ['notes.write', 'notes.read'],
    });
    const seconds = Number(/^t=(\d+),/.exec(String(seen[0]?.[ACTOR_SIG_HEADER]))?.[1]);
    expect(seen[0]?.[ACTOR_SIG_HEADER]).toBe(signActor(FORWARD_KEY, seconds, 'GET', '/fwd/items', value, 'v2'));
  });
});

describe('the api-key guard on the host of a tenant', () => {
  /** The answer of `GET /v9/me` to a key of T1 on a host that gives `tenant`. */
  async function meOn(tenant: string | undefined): Promise<{ status: number; body: unknown }> {
    if (tenant !== undefined) api.app.instance(HTTP_MIDDLEWARE, [tenantHost(tenant), ...api.app.get(HTTP_MIDDLEWARE)]);
    const hono = buildHonoApp(api.app, [routes((r) => r.api({ version: 'v9', auth: 'api-key' }, (a) => a.get('/me', ({ ctx }) => ({ tenant: ctx.get(TENANT_SCOPE).tenantId, ambient: currentTenant() }))))]);
    const res = await hono.request('/v9/me', { headers: bearer(await api.key(EDITOR, ['notes.read'])) });
    return { status: res.status, body: await res.json() };
  }

  it('refuses the key of another tenant and names no tenant', async () => {
    const { status, body } = await meOn(T2);
    expect([status, (body as { error: { code: string } }).error.code]).toEqual([403, 'api.key.tenant']);
    expect(JSON.stringify(body)).not.toContain(T1);
  });

  it('writes no last_used_at for a refused key', async () => {
    await meOn(T2);
    expect((await api.app.get(API_KEYS).list(T1)).map((k) => k.lastUsedAt)).toEqual([null]);
  });

  it('accepts the key of the tenant of the host', async () => {
    expect(await meOn(T1)).toEqual({ status: 200, body: { tenant: T1, ambient: T1 } });
  });

  it('binds the tenant of the key on a host with no tenant', async () => {
    expect(await meOn(undefined)).toEqual({ status: 200, body: { tenant: T1, ambient: T1 } });
  });
});

describe('the key of a blocked or deleted user', () => {
  it('answers 403 api.key.suspended for the key of a blocked user', async () => {
    const key = await api.key(EDITOR, ['notes.read']);
    api.app.instance(ACCOUNTS, { status: async (_tenantId: string, userId: string) => (userId === EDITOR.userId ? 'blocked' : 'active') });
    const res = await api.hono.request('/v1/notes/c1', { headers: bearer(key) });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('api.key.suspended');
  });

  it('answers 403 api.key.suspended for the key of a deleted user', async () => {
    const key = await api.key(EDITOR, ['notes.read']);
    api.app.instance(ACCOUNTS, { status: async () => 'deleted' });
    await expect(api.app.get(API_KEYS).verify(key)).rejects.toMatchObject({ status: 403, code: 'api.key.suspended' });
  });

  it('keeps the key of an active user working', async () => {
    const key = await api.key(EDITOR, ['notes.read']);
    api.app.instance(ACCOUNTS, { status: async () => 'active' });
    expect((await api.hono.request('/v1/notes/c1', { headers: bearer(key) })).status).toBe(200);
  });
});

describe('ApiKeyService.rotate', () => {
  it('gives a new secret on the same row and stops the old key', async () => {
    const keys = api.app.get(API_KEYS);
    const { key, record } = await keys.create(EDITOR, { name: 'ci', scopes: ['notes.read'] });
    const rotated = await keys.rotate(T1, record.id);
    expect(rotated?.record).toMatchObject({ id: record.id, prefix: record.prefix, name: 'ci', scopes: ['notes.read'] });
    expect(rotated?.key.slice(0, 15)).toBe(record.prefix);
    expect(rotated?.key).not.toBe(key);
    expect(await keys.verify(key)).toBeUndefined();
    expect((await keys.verify(rotated?.key ?? ''))?.id).toBe(record.id);
  });

  it('gives undefined for a revoked key', async () => {
    const keys = api.app.get(API_KEYS);
    const { record } = await keys.create(EDITOR, { name: 'ci', scopes: [] });
    await keys.revoke(T1, record.id);
    expect(await keys.rotate(T1, record.id)).toBeUndefined();
  });
});

describe('KeyFormat', () => {
  it('builds the default lw_ format', () => {
    const { key, lookup } = new KeyFormat().generate();
    expect(key).toMatch(API_KEY);
    expect(lookup).toBe(key.slice(0, 15));
  });

  it('reads an older format through a configured pattern', () => {
    const format = new KeyFormat({ prefix: 'old_', lookupLength: 4, separator: '_', secretLength: 32, alphabet: 'base62', pattern: '^(old_[a-z]{4})_[A-Za-z0-9]{32}$' });
    expect(format.lookup(`old_abcd_${'Z'.repeat(32)}`)).toBe('old_abcd');
    expect(format.lookup(`old_ABCD_${'Z'.repeat(32)}`)).toBeUndefined();
  });
});

describe('key management by a key', () => {
  it('creates, lists, rotates and revokes keys no stronger than the calling key', async () => {
    const keys = api.app.get(API_KEYS);
    const { record } = await keys.create(EDITOR, { name: 'admin', scopes: ['notes.read', 'notes.write'] });
    const caller = keyActor(record);
    const child = await keys.createFor(caller, { name: 'child', scopes: ['notes.read'] });
    expect(child.record.scopes).toEqual(['notes.read']);
    const listed = await keys.listFor(caller);
    expect(listed.map((k) => [k.name, k.current]).sort()).toEqual([
      ['admin', true],
      ['child', false],
    ]);
    const rotated = await keys.rotateFor(caller, child.record.id);
    expect(await keys.verify(child.key)).toBeUndefined();
    expect((await keys.verify(rotated.key))?.id).toBe(child.record.id);
    expect((await keys.revokeFor(caller, child.record.id)).revokedAt).not.toBeNull();
  });

  it('refuses a scope the calling key does not hold', async () => {
    const keys = api.app.get(API_KEYS);
    const { record } = await keys.create(EDITOR, { name: 'small', scopes: ['notes.read'] });
    await expect(keys.createFor(keyActor(record), { name: 'x', scopes: ['notes.publish'] })).rejects.toMatchObject({ status: 403, code: 'api.key.not-held' });
    const big = await keys.create(EDITOR, { name: 'big', scopes: ['notes.read', 'notes.publish'] });
    await expect(keys.rotateFor(keyActor(record), big.record.id)).rejects.toMatchObject({ status: 403, code: 'api.key.not-held' });
  });

  it('gives a key-created key the expiry of its parent and refuses a later one', async () => {
    const keys = api.app.get(API_KEYS);
    const end = new Date(Date.now() + 3_600_000);
    const caller = keyActor((await keys.create(EDITOR, { name: 'short', scopes: ['notes.read'], expiresAt: end })).record);
    expect((await keys.createFor(caller, { name: 'child', scopes: ['notes.read'] })).record.expiresAt).toEqual(end);
    const early = new Date(end.getTime() - 60_000);
    expect((await keys.createFor(caller, { name: 'early', scopes: ['notes.read'], expiresAt: early })).record.expiresAt).toEqual(early);
    await expect(keys.createFor(caller, { name: 'late', scopes: ['notes.read'], expiresAt: new Date(end.getTime() + 1000) })).rejects.toMatchObject({
      status: 400,
      code: 'api.key.expiry',
    });
  });

  it('refuses to rotate a key of the same user that the calling key did not create', async () => {
    const keys = api.app.get(API_KEYS);
    const caller = keyActor((await keys.create(EDITOR, { name: 'short', scopes: ['notes.read'], expiresAt: new Date(Date.now() + 3_600_000) })).record);
    const lasting = await keys.create(EDITOR, { name: 'lasting', scopes: ['notes.read'] });
    await expect(keys.rotateFor(caller, lasting.record.id)).rejects.toMatchObject({ status: 403, code: 'api.key.not-child' });
    expect((await keys.verify(lasting.key))?.id).toBe(lasting.record.id);
  });

  it('ends a rotated key no later than the calling key', async () => {
    const keys = api.app.get(API_KEYS);
    const end = new Date(Date.now() + 3_600_000);
    const { record } = await keys.create(EDITOR, { name: 'parent', scopes: ['notes.read'], expiresAt: new Date(end.getTime() + 3_600_000) });
    const parent = keyActor(record);
    const child = await keys.createFor(parent, { name: 'child', scopes: ['notes.read'] });
    await api.app.get(DB).update(apiKeys).set({ expiresAt: end }).where(eq(apiKeys.id, record.id));
    expect((await keys.rotateFor(parent, child.record.id)).record.expiresAt).toEqual(end);
    expect((await keys.rotateFor(parent, record.id)).record.expiresAt).toEqual(end);
  });

  it('compares the scopes of a parent and a child key by leaf', async () => {
    await api.close();
    api = await bootApi({ api: { scopes: { aliases: { 'notes:read': 'notes.read' } } } });
    const keys = api.app.get(API_KEYS);
    const caller = keyActor((await keys.create(EDITOR, { name: 'alias', scopes: ['notes:read'] })).record);
    expect((await keys.createFor(caller, { name: 'leaf', scopes: ['notes.read'] })).record.scopes).toEqual(['notes.read']);
    await expect(keys.createFor(caller, { name: 'more', scopes: ['notes.write'] })).rejects.toMatchObject({ status: 403, code: 'api.key.not-held' });
  });

  it('refuses a caller that is not an API key', async () => {
    const keys = api.app.get(API_KEYS);
    await expect(keys.createFor({ id: EDITOR.userId, userId: EDITOR.userId, tenantId: T1, via: 'session' }, { name: 'x', scopes: [] })).rejects.toMatchObject({
      status: 403,
      code: 'api.key.caller',
    });
    const { record } = await keys.create(EDITOR, { name: 'k', scopes: [] });
    await expect(keys.listFor(keyActor(record, 'mcp'))).rejects.toMatchObject({ code: 'api.key.caller' });
  });

  it('answers 404 for a key of another user', async () => {
    const keys = api.app.get(API_KEYS);
    const mine = await keys.create(EDITOR, { name: 'mine', scopes: [] });
    const theirs = await keys.create(READER, { name: 'theirs', scopes: [] });
    await expect(keys.revokeFor(keyActor(mine.record), theirs.record.id)).rejects.toMatchObject({ status: 404, code: 'api.key.not-found' });
  });
});

describe('scope-only mode (api.authorize scopes)', () => {
  const NOBODY = { userId: 'u-nobody', tenantId: T1, via: 'session' as const };

  it('refuses a key scope whose leaf the session creator does not hold', async () => {
    await api.close();
    api = await bootApi({ api: { authorize: 'scopes', scopes: { aliases: { 'notes:publish': 'notes.publish' } } } });
    const keys = api.app.get(API_KEYS);
    await expect(keys.create(READER, { name: 'x', scopes: ['notes.publish'] })).rejects.toMatchObject({ code: 'api.key.not-held' });
    await expect(keys.create(READER, { name: 'x', scopes: ['notes:publish'] })).rejects.toMatchObject({ code: 'api.key.not-held' });
    await expect(keys.create(NOBODY, { name: 'x', scopes: ['notes.read'] })).rejects.toMatchObject({ code: 'api.key.not-held' });
    expect((await keys.create(READER, { name: 'ok', scopes: ['notes.read'] })).record.scopes).toEqual(['notes.read']);
  });

  it('bounds a key-created key by its parent key, not by the roles of the user', async () => {
    await api.close();
    api = await bootApi({ api: { authorize: 'scopes' } });
    const keys = api.app.get(API_KEYS);
    const caller = keyActor((await keys.create(READER, { name: 'parent', scopes: ['notes.read'] })).record);
    await expect(keys.createFor(caller, { name: 'more', scopes: ['notes.publish'] })).rejects.toMatchObject({ status: 403, code: 'api.key.not-held' });
    expect((await keys.createFor(caller, { name: 'same', scopes: ['notes.read'] })).record.scopes).toEqual(['notes.read']);
  });
});

describe('the bad-bearer limit', () => {
  let limited: TestApi | undefined;
  let replica: TestApi | undefined;
  afterEach(async () => {
    await limited?.close();
    await replica?.close();
    replica = undefined;
  });

  async function bootLimited(policies = sharedRatePolicies()): Promise<TestApi> {
    const t = await bootApi({ api: { badBearer: '2/min' } });
    t.app.instance(RATE_POLICIES, policies);
    return t;
  }

  it('holds the block across two replicas that share the ratelimit store', async () => {
    const policies = sharedRatePolicies();
    limited = await bootLimited(policies);
    replica = await bootLimited(policies);
    const good = (await limited.app.get(API_KEYS).create(EDITOR, { name: 'ok', scopes: ['notes.read'] })).key;
    const bad = { headers: bearer(`lw_${'x'.repeat(44)}`) };
    expect((await limited.hono.request('/v1/notes/c1', bad)).status).toBe(401);
    expect((await replica.hono.request('/v1/notes/c1', bad)).status).toBe(401);
    expect((await limited.hono.request('/v1/notes/c1', { headers: bearer(good) })).status).toBe(429);
  });

  it('counts a bad bearer on /mcp against the same limit', async () => {
    limited = await bootLimited();
    const good = (await limited.app.get(API_KEYS).create(EDITOR, { name: 'ok', scopes: ['notes.read'] })).key;
    const ping = (token: string): RequestInit => json({ jsonrpc: '2.0', id: 1, method: 'ping' }, bearer(token));
    expect((await limited.hono.request('/mcp', ping('lwo_at_nope'))).status).toBe(401);
    expect((await limited.hono.request('/mcp', ping(`lw_${'x'.repeat(44)}`))).status).toBe(401);
    const refused = await limited.hono.request('/mcp', ping(good));
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('refuses every bearer while the ratelimit store is down', async () => {
    const policies = sharedRatePolicies();
    limited = await bootLimited(policies);
    const good = (await limited.app.get(API_KEYS).create(EDITOR, { name: 'ok', scopes: ['notes.read'] })).key;
    policies.down = true;
    expect((await limited.hono.request('/v1/notes/c1', { headers: bearer(`lw_${'x'.repeat(44)}`) })).status).toBe(429);
    expect((await limited.hono.request('/v1/notes/c1', { headers: bearer(good) })).status).toBe(429);
  });

  it('fails a bearer request when no ratelimit store holds the count', async () => {
    limited = await bootApi({ api: { badBearer: '2/min' } });
    const res = await limited.hono.request('/v1/notes/c1', { headers: bearer(`lw_${'x'.repeat(44)}`) });
    expect(res.status).toBe(500);
  });

  it('refuses an address after too many bad keys, a good key included', async () => {
    limited = await bootLimited();
    const good = (await limited.app.get(API_KEYS).create(EDITOR, { name: 'ok', scopes: ['notes.read'] })).key;
    const bad = { headers: bearer(`lw_${'x'.repeat(44)}`) };
    expect((await limited.hono.request('/v1/notes/c1', bad)).status).toBe(401);
    expect((await limited.hono.request('/v1/notes/c1', { headers: bearer(good) })).status).toBe(200);
    expect((await limited.hono.request('/v1/notes/c1', bad)).status).toBe(401);
    const refused = await limited.hono.request('/v1/notes/c1', { headers: bearer(good) });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

interface KeyVectors {
  formats: { name: string; keys: Record<string, unknown>; cases: { key: string; lookup: string | null }[] }[];
}

/** The vectors that the Python `ApiKeyFormat` of `auth` reads too. */
const KEY_VECTORS = JSON.parse(readFileSync(new URL('../../../../../../contracts/drift/api-keys.json', import.meta.url), 'utf8')) as KeyVectors;

describe('KeyFormat drift vectors', () => {
  it.each(KEY_VECTORS.formats)('reads the lookup part of each key of the $name format as Python does', ({ keys, cases }) => {
    const format = new KeyFormat(apiConfig.shape.keys.parse(keys));
    expect(cases.map((c) => format.lookup(c.key) ?? null)).toEqual(cases.map((c) => c.lookup));
  });
});
