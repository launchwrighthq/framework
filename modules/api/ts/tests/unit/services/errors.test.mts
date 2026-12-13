// The wire contract options: error codes, body shapes, colon scopes, the key format and the
// scope-only check. fixtures/wire/contract.json holds the wire examples.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildHonoApp, HTTP_ERROR_BODY, HttpError, routes } from '@launchwrighthq/http';
import { ACCOUNTS } from '@launchwrighthq/kernel';
import { RBAC } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import { API_KEYS, bodyShape, errorResponse, wireCode } from '../../../src/index.mts';
import { createNote, getNote } from '../../support/routes.mts';
import { bearer, bootApi, EDITOR, json, SYSTEM, type TestApi } from '../../support/api.mts';

interface Wire {
  config: Record<string, unknown>;
  keyPattern: string;
  bodies: Record<string, { status: number; body: unknown }>;
  invalidKeyText: string;
  invalidKeyExchanges: Array<{ request: { method: string; path: string; headers: Record<string, string> }; answer: { status: number; headers: Record<string, string>; body: unknown } }>;
}

/** The answer headers that a wire recording keeps. */
const RECORDED_HEADERS = ['content-type', 'www-authenticate', 'retry-after', 'location', 'pragma'];

const recordedHeaders = (res: Response): Record<string, string> =>
  Object.fromEntries(RECORDED_HEADERS.flatMap((name) => (res.headers.has(name) ? [[name, res.headers.get(name) as string]] : [])));

const wire = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'wire', 'contract.json'), 'utf8')) as Wire;

/** An account owner of a project that checks scopes only. `bootWire` gives it notes.read. */
const OWNER = { userId: 'u-owner', tenantId: EDITOR.tenantId, via: 'session' as const };

let api: TestApi | undefined;
afterEach(async () => api?.close());

async function bootWire(): Promise<TestApi> {
  api = await bootApi({ api: wire.config });
  const rbac = api.app.get(RBAC);
  const role = await rbac.createRole(SYSTEM, { slug: 'account', label: 'Account', tenantId: OWNER.tenantId });
  await rbac.grant(SYSTEM, role.id, ['notes.read']);
  await rbac.assign(SYSTEM, OWNER.userId, role.id, OWNER.tenantId);
  ownerRole = role.id;
  return api;
}

let ownerRole = '';

function hono(t: TestApi) {
  return buildHonoApp(t.app, [
    routes((r) => {
      r.api({ version: 'v1', auth: 'api-key' }, (a) => {
        a.get('/notes/:id', getNote);
        a.post('/notes', createNote);
      });
      r.group({ name: 'session', prefix: '/s', auth: 'api-key' }, (g) => g.post('/notes', createNote));
    }),
  ]);
}

describe('wireCode and bodyShape', () => {
  it('maps a module code and keeps an unmapped one', () => {
    const cfg = { errorCodes: { 'api.scope.missing': 'missing_scope' } };
    expect(wireCode(cfg, 'api.scope.missing')).toBe('missing_scope');
    expect(wireCode(cfg, 'api.other')).toBe('api.other');
  });

  it('picks the innermost group, then the version, then the default', () => {
    const cfg = { errorBody: { default: 'nested' as const, groups: { outer: 'flat' as const, inner: 'nested' as const, v2: 'flat' as const } } };
    expect(bodyShape(cfg, { groups: ['outer', 'inner'] })).toBe('nested');
    expect(bodyShape(cfg, { groups: ['outer'] })).toBe('flat');
    expect(bodyShape(cfg, { groups: [], version: 'v2' })).toBe('flat');
    expect(bodyShape(cfg, undefined)).toBe('nested');
  });

  it('spreads the fields of an HttpError in the flat shape', async () => {
    const err = Object.assign(new HttpError(403, 'auth.step-up', 'Confirm'), { fields: { factor: 'totp' } });
    const res = errorResponse({ errorCodes: {}, errorBody: { default: 'flat', groups: {} } }, err, undefined);
    expect(await res.json()).toEqual({ factor: 'totp', error: 'auth.step-up' });
  });
});

describe('the sample wire contract', () => {
  it('accepts a key of the configured format and refuses the default lw_ format', async () => {
    const t = await bootWire();
    const { key, record } = await t.app.get(API_KEYS).create(OWNER, { name: 'ci', scopes: ['notes:read'] });
    expect(key).toMatch(new RegExp(wire.keyPattern));
    expect(record.prefix).toBe(key.slice(0, 12));
    expect((await t.app.get(API_KEYS).verify(key))?.id).toBe(record.id);
    expect(await t.app.get(API_KEYS).verify(`lw_${'a'.repeat(44)}`)).toBeUndefined();
  });

  it('lets a colon scope name its leaf and checks only the scope for a key caller', async () => {
    const t = await bootWire();
    const key = (await t.app.get(API_KEYS).create(OWNER, { name: 'ci', scopes: ['notes:read'] })).key;
    await t.app.get(RBAC).unassign(SYSTEM, OWNER.userId, ownerRole, OWNER.tenantId);
    const res = await hono(t).request('/v1/notes/c1', { headers: bearer(key) });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: 'c1' });
  });

  it('answers a missing scope with the nested body of /v1', async () => {
    const t = await bootWire();
    const key = (await t.app.get(API_KEYS).create(OWNER, { name: 'ci', scopes: ['notes:read'] })).key;
    const res = await hono(t).request('/v1/notes', json({ name: 'Nova' }, bearer(key)));
    expect({ status: res.status, body: await res.json() }).toEqual(wire.bodies.missingScope);
  });

  it('answers a missing scope with the flat body of the session group', async () => {
    const t = await bootWire();
    const key = (await t.app.get(API_KEYS).create(OWNER, { name: 'ci', scopes: ['notes:read'] })).key;
    const res = await hono(t).request('/s/notes', json({ name: 'Nova' }, bearer(key)));
    expect({ status: res.status, body: await res.json() }).toEqual(wire.bodies.flatMissingScope);
  });

  it('answers a bad key with invalid_key from the guard', async () => {
    const t = await bootWire();
    const res = await hono(t).request('/v1/notes/c1', { headers: bearer('ap_live_Ab3d_Q2x7Lm0Pq9Rs8Tu7Vw6Xy5Za4Bc3De2F') });
    expect({ status: res.status, body: await res.json() }).toEqual(wire.bodies.invalidKey);
  });

  it('answers both invalid_key exchanges as recorded, without WWW-Authenticate', async () => {
    const t = await bootWire();
    // The recorded server words the refusal itself, so a shaper gives its text.
    t.app.instance(HTTP_ERROR_BODY, (e) => (e.code === 'invalid_key' ? { error: { code: e.code, message: wire.invalidKeyText } } : undefined));
    const app = hono(t);
    for (const { request, answer } of wire.invalidKeyExchanges) {
      const res = await app.request(request.path, { method: request.method, headers: request.headers });
      expect({ status: res.status, headers: recordedHeaders(res), body: await res.json() }).toEqual(answer);
    }
  });

  it('answers the key of a blocked account with account_suspended', async () => {
    const t = await bootWire();
    t.app.instance(ACCOUNTS, { status: async () => 'blocked' });
    const key = (await t.app.get(API_KEYS).create(OWNER, { name: 'ci', scopes: ['notes:read'] })).key;
    const res = await hono(t).request('/v1/notes/c1', { headers: bearer(key) });
    expect({ status: res.status, body: await res.json() }).toEqual(wire.bodies.accountSuspended);
  });

  it('keeps the RBAC check for a key caller under the default authorize', async () => {
    api = await bootApi({ api: { scopes: { aliases: { 'notes:read': 'notes.read' } } } });
    const key = (await api.app.get(API_KEYS).create(EDITOR, { name: 'ci', scopes: ['notes:read'] })).key;
    expect((await hono(api).request('/v1/notes/c1', { headers: bearer(key) })).status).toBe(200);
    const nobody = { ...OWNER, userId: 'u-nobody' };
    await expect(api.app.get(API_KEYS).create(nobody, { name: 'x', scopes: ['notes:read'] })).rejects.toMatchObject({ code: 'api.key.not-held' });
  });
});
