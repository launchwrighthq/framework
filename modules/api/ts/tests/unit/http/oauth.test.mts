// The OAuth options: native redirects, client metadata documents, grants, stored authorization
// requests, rate limits, the account check, and the wire examples of fixtures/wire/oauth.json.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DB } from '@launchwrighthq/db';
import { buildHonoApp, HTTP_MIDDLEWARE } from '@launchwrighthq/http';
import { ACCOUNTS } from '@launchwrighthq/kernel';
import { PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import { apiConfig, apiRoutes, OAUTH, OAuthService, s256, type StoredRequest, validRedirect } from '../../../src/index.mts';
import { bootApi, EDITOR, json, READER, T2, tenantHost, type TestApi } from '../../support/api.mts';

const VERIFIER = 'v'.repeat(43) + '-._~';
const REDIRECT = 'http://127.0.0.1:33418/callback';
const NATIVE = 'cursor://anysphere.cursor-mcp/oauth/callback';
const DOC_URL = 'https://client.example.com/oauth/client.json';

let api: TestApi | undefined;
afterEach(async () => api?.close());

async function boot(oauth: Record<string, unknown> = {}): Promise<TestApi> {
  api = await bootApi({ api: { baseUrl: 'https://api.example.com', oauth } });
  return api;
}

async function register(t: TestApi, redirect = REDIRECT): Promise<Response> {
  return t.hono.request('/oauth/register', json({ client_name: 'Desktop', redirect_uris: [redirect] }));
}

async function clientOf(t: TestApi): Promise<string> {
  return ((await (await register(t)).json()) as { client_id: string }).client_id;
}

function query(clientId: string, redirect = REDIRECT): Record<string, string> {
  return { client_id: clientId, redirect_uri: redirect, response_type: 'code', code_challenge: s256(VERIFIER), code_challenge_method: 'S256', scope: 'notes.read', state: 's1' };
}

async function codeOf(t: TestApi, clientId: string): Promise<string> {
  const res = await t.hono.request('/oauth/authorize', json({ ...query(clientId), decision: 'allow' }, { 'x-test-user': EDITOR.userId }));
  return new URL(((await res.json()) as { redirect: string }).redirect).searchParams.get('code') ?? '';
}

async function exchange(t: TestApi, clientId: string, code: string): Promise<{ status: number; body: Record<string, string> }> {
  const res = await t.hono.request('/oauth/token', json({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: VERIFIER }));
  return { status: res.status, body: (await res.json()) as Record<string, string> };
}

async function tokens(t: TestApi): Promise<Record<string, string>> {
  const clientId = await clientOf(t);
  return (await exchange(t, clientId, await codeOf(t, clientId))).body;
}

const mcpPing = (token: string): RequestInit => json({ jsonrpc: '2.0', id: 1, method: 'ping' }, { authorization: `Bearer ${token}` });

describe('validRedirect', () => {
  it('accepts a native app scheme only with the native option', () => {
    expect(validRedirect(NATIVE)).toBe(false);
    expect(validRedirect(NATIVE, { native: true })).toBe(true);
  });

  it.each(['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'cursor://x/cb#frag'])('refuses %s as a native redirect', (uri) => {
    expect(validRedirect(uri, { native: true })).toBe(false);
  });
});

describe('POST /oauth/register', () => {
  it('registers a native redirect under oauth.nativeRedirects', async () => {
    const t = await boot({ nativeRedirects: true });
    expect((await register(t, NATIVE)).status).toBe(201);
  });

  it('refuses a native redirect by default', async () => {
    const t = await boot();
    expect((await register(t, NATIVE)).status).toBe(400);
  });

  it('answers 429 past the register rate of the address', async () => {
    const t = await boot({ rateLimit: { register: '1/min' } });
    expect((await register(t)).status).toBe(201);
    const res = await register(t);
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).not.toBeNull();
  });
});

describe('POST /oauth/token', () => {
  it('answers 429 past the token rate of the address', async () => {
    const t = await boot({ rateLimit: { token: '1/min' } });
    const clientId = await clientOf(t);
    expect((await exchange(t, clientId, 'nope')).status).toBe(400);
    expect((await exchange(t, clientId, 'nope')).status).toBe(429);
  });

  it('refuses a refresh for a blocked user', async () => {
    const t = await boot();
    const clientId = await clientOf(t);
    const set = (await exchange(t, clientId, await codeOf(t, clientId))).body;
    t.app.instance(ACCOUNTS, { status: async () => 'blocked' });
    const res = await t.hono.request('/oauth/token', json({ grant_type: 'refresh_token', refresh_token: set.refresh_token, client_id: clientId }));
    expect({ status: res.status, error: ((await res.json()) as { error: string }).error }).toEqual({ status: 400, error: 'invalid_grant' });
  });
});

describe('POST /mcp on the host of a tenant', () => {
  it('refuses a token and an API key of another tenant', async () => {
    const t = await boot();
    const set = await tokens(t);
    const key = await t.key(EDITOR, ['notes.read']);
    t.app.instance(HTTP_MIDDLEWARE, [tenantHost(T2), ...t.app.get(HTTP_MIDDLEWARE)]);
    const hono = buildHonoApp(t.app, [apiRoutes(t.app, t.catalogue)]);
    for (const bearer of [set.access_token ?? '', key]) {
      const res = await hono.request('/mcp', mcpPing(bearer));
      expect([res.status, ((await res.json()) as { error: { code: string } }).error.code]).toEqual([403, 'api.key.tenant']);
    }
  });
});

describe('POST /mcp with an OAuth token of a blocked user', () => {
  it('answers 403 api.key.suspended for the token of a blocked user', async () => {
    const t = await boot();
    const set = await tokens(t);
    expect((await t.hono.request('/mcp', mcpPing(set.access_token ?? ''))).status).toBe(200);
    t.app.instance(ACCOUNTS, { status: async () => 'blocked' });
    const res = await t.hono.request('/mcp', mcpPing(set.access_token ?? ''));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('api.key.suspended');
  });
});

describe('oauth.tokenPrefixes', () => {
  const MIGRATED = { access: 'rm_oat_', refresh: 'rm_ort_' };
  const refresh = async (t: TestApi, refreshToken: string, clientId: string): Promise<{ status: number; body: Record<string, string> }> => {
    const res = await t.hono.request('/oauth/token', json({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId }));
    return { status: res.status, body: (await res.json()) as Record<string, string> };
  };

  it('mints lwo_at_ and lwo_rt_ tokens by default', async () => {
    const set = await tokens(await boot());
    expect(set.access_token).toMatch(/^lwo_at_[A-Za-z0-9_-]{43}$/);
    expect(set.refresh_token).toMatch(/^lwo_rt_[A-Za-z0-9_-]{43}$/);
  });

  it('mints lwc_ client ids and lwo_c_ codes by default', async () => {
    const t = await boot();
    const clientId = await clientOf(t);
    expect([clientId, await codeOf(t, clientId)]).toEqual([expect.stringMatching(/^lwc_[A-Za-z0-9_-]{24}$/), expect.stringMatching(/^lwo_c_[A-Za-z0-9_-]{43}$/)]);
  });

  it('mints client ids and codes with the configured prefixes and a uuid body', async () => {
    const t = await boot({ tokenPrefixes: { code: 'ap_oac_', client: 'ap_client_' }, clientIdBody: 'uuid' });
    const clientId = await clientOf(t);
    const code = await codeOf(t, clientId);
    expect([clientId, code]).toEqual([expect.stringMatching(/^ap_client_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/), expect.stringMatching(/^ap_oac_[A-Za-z0-9_-]{43}$/)]);
    expect((await exchange(t, clientId, code)).status).toBe(200);
  });

  it('mints and accepts tokens with the configured prefixes', async () => {
    const t = await boot({ tokenPrefixes: MIGRATED });
    const clientId = await clientOf(t);
    const set = (await exchange(t, clientId, await codeOf(t, clientId))).body;
    expect(set.access_token?.startsWith(MIGRATED.access)).toBe(true);
    expect(set.refresh_token?.startsWith(MIGRATED.refresh)).toBe(true);
    expect((await t.hono.request('/mcp', mcpPing(set.access_token ?? ''))).status).toBe(200);
    const next = await refresh(t, set.refresh_token ?? '', clientId);
    expect(next.status).toBe(200);
    expect(next.body.access_token?.startsWith(MIGRATED.access)).toBe(true);
    expect(next.body.refresh_token?.startsWith(MIGRATED.refresh)).toBe(true);
    expect((await t.hono.request('/mcp', mcpPing(next.body.access_token ?? ''))).status).toBe(200);
  });

  it('refuses a live token whose prefix the config does not name', async () => {
    // The tokens are live rows of the default service, so only the prefix check refuses them.
    const t = await boot();
    const clientId = await clientOf(t);
    const set = (await exchange(t, clientId, await codeOf(t, clientId))).body;
    const cfg = apiConfig.parse({ oauth: { tokenPrefixes: MIGRATED } }).oauth;
    const migrated = new OAuthService(t.app.get(DB), t.app.get(RBAC), cfg, () => new Date());
    expect(await migrated.verifyAccessToken(set.access_token ?? '')).toBeUndefined();
    await expect(migrated.token({ grant_type: 'refresh_token', refresh_token: set.refresh_token ?? '', client_id: clientId })).rejects.toMatchObject({ error: 'invalid_grant' });
    expect((await refresh(t, set.refresh_token ?? '', clientId)).status).toBe(200);
  });
});

describe('oauth.scopes', () => {
  const metadata = async (t: TestApi): Promise<string[]> => ((await (await t.hono.request('/.well-known/oauth-authorization-server')).json()) as { scopes_supported: string[] }).scopes_supported;

  it('lists every leaf sorted and gives no register scope by default', async () => {
    const t = await boot();
    const client = (await (await register(t)).json()) as Record<string, unknown>;
    expect([await metadata(t), 'scope' in client]).toEqual([[...t.app.get(PERMISSIONS).all()].sort(), false]);
  });

  it('lists the offered scopes in their order and names them in the register answer', async () => {
    const t = await boot({ scopes: ['notes.write', 'notes.read'] });
    const client = (await (await register(t)).json()) as Record<string, unknown>;
    expect([await metadata(t), client.scope]).toEqual([['notes.write', 'notes.read'], 'notes.write notes.read']);
  });

  it('refuses an offered scope that is neither a leaf nor an alias', () => {
    const parsed = apiConfig.safeParse({ oauth: { scopes: ['notes:read'] } });
    expect(parsed.error?.issues.map((i) => i.path.join('.'))).toEqual(['oauth.scopes.0']);
  });
});

describe('POST /oauth/authorize under api.authorize scopes', () => {
  it('refuses a scope whose leaf the user does not hold', async () => {
    api = await bootApi({ api: { baseUrl: 'https://api.example.com', authorize: 'scopes' } });
    const clientId = await clientOf(api);
    const res = await api.hono.request('/oauth/authorize', json({ ...query(clientId), scope: 'notes.publish', decision: 'allow' }, { 'x-test-user': READER.userId }));
    expect(new URL(((await res.json()) as { redirect: string }).redirect).searchParams.get('error')).toBe('invalid_scope');
  });
});

describe('client ID metadata documents', () => {
  function withDocument(t: TestApi, doc: unknown, calls: string[]): void {
    const fetch = async (url: string | URL): Promise<Response> => {
      calls.push(String(url));
      return Response.json(doc);
    };
    const cfg = apiConfig.parse({ oauth: { metadataDocuments: true } }).oauth;
    t.app.instance(OAUTH, new OAuthService(t.app.get(DB), t.app.get(RBAC), cfg, () => new Date(), { fetch }));
  }

  it('reads the client of an https client_id once and checks its redirect', async () => {
    const t = await boot({ metadataDocuments: true });
    const calls: string[] = [];
    withDocument(t, { client_id: DOC_URL, client_name: 'Docs client', redirect_uris: [REDIRECT] }, calls);
    const first = await t.app.get(OAUTH).client(DOC_URL);
    expect(first).toMatchObject({ clientId: DOC_URL, name: 'Docs client', redirectUris: [REDIRECT] });
    await t.app.get(OAUTH).client(DOC_URL);
    expect(calls).toEqual([DOC_URL]);
    const meta = (await (await t.hono.request('/.well-known/oauth-authorization-server')).json()) as Record<string, unknown>;
    expect(meta.client_id_metadata_document_supported).toBe(true);
  });

  it('refuses a document whose client_id is not its own URL', async () => {
    const t = await boot({ metadataDocuments: true });
    withDocument(t, { client_id: 'https://other.example.com/c.json', redirect_uris: [REDIRECT] }, []);
    expect(await t.app.get(OAUTH).client(DOC_URL)).toBeUndefined();
  });

  it('reads no document when the option is off', async () => {
    const t = await boot();
    expect(await t.app.get(OAUTH).client(DOC_URL)).toBeUndefined();
  });
});

describe('grants', () => {
  it('lists a connected app and ends its tokens on revoke', async () => {
    const t = await boot({ grants: { enabled: true } });
    const set = await tokens(t);
    const user = { 'x-test-user': EDITOR.userId };
    const list = (await (await t.hono.request('/oauth/grants', { headers: user })).json()) as { grants: Array<{ id: string; clientName: string }> };
    expect(list.grants.map((g) => g.clientName)).toEqual(['Desktop']);
    expect((await t.hono.request('/mcp', mcpPing(set.access_token ?? ''))).status).toBe(200);
    expect((await t.hono.request(`/oauth/grants/${list.grants[0]?.id}`, { method: 'DELETE', headers: user })).status).toBe(204);
    expect((await t.hono.request('/mcp', mcpPing(set.access_token ?? ''))).status).toBe(401);
    expect(((await (await t.hono.request('/oauth/grants', { headers: user })).json()) as { grants: unknown[] }).grants).toEqual([]);
  });

  it('denies a new consent at the grant cap of the user', async () => {
    const t = await boot({ grants: { enabled: true, max: 1 } });
    await tokens(t);
    const clientId = await clientOf(t);
    const res = await t.hono.request('/oauth/authorize', json({ ...query(clientId), decision: 'allow' }, { 'x-test-user': EDITOR.userId }));
    expect(new URL(((await res.json()) as { redirect: string }).redirect).searchParams.get('error')).toBe('access_denied');
  });

  it('serves no grant route by default', async () => {
    const t = await boot();
    expect((await t.hono.request('/oauth/grants', { headers: { 'x-test-user': EDITOR.userId } })).status).toBe(404);
  });
});

describe('stored authorization requests', () => {
  it('sends only the request id to the consent page and decides it once', async () => {
    const t = await boot({ storedRequests: true, consentUrl: 'https://app.example.com/consent' });
    const clientId = await clientOf(t);
    const res = await t.hono.request(`/oauth/authorize?${new URLSearchParams(query(clientId)).toString()}`);
    const location = new URL(res.headers.get('location') ?? '');
    expect([...location.searchParams.keys()]).toEqual(['request']);
    const id = location.searchParams.get('request') ?? '';
    const user = { 'x-test-user': EDITOR.userId };
    const read = (await (await t.hono.request(`/oauth/requests/${id}`, { headers: user })).json()) as Record<string, unknown>;
    expect(read).toMatchObject({ id, redirect_uri: REDIRECT, scopes: ['notes.read'], state: 's1' });
    const decided = await t.hono.request(`/oauth/requests/${id}`, json({ decision: 'allow' }, user));
    const code = new URL(((await decided.json()) as { redirect: string }).redirect).searchParams.get('code') ?? '';
    expect((await exchange(t, clientId, code)).status).toBe(200);
    expect((await t.hono.request(`/oauth/requests/${id}`, json({ decision: 'allow' }, user))).status).toBe(409);
    expect((await t.hono.request(`/oauth/requests/${id}`, { headers: user })).status).toBe(404);
  });
});

interface OAuthWire {
  config: Record<string, unknown> & { oauth: Record<string, unknown> };
  register: { body: Record<string, unknown>; status: number };
  authorize: { query: Record<string, string>; status: number; consentPrefix: string };
  consent: { client: { name: string; redirectHost: string }; ttlSeconds: number };
  decision: { redirect: string; state: string };
  grant: { client: { name: string }; scopes: string[]; lastUsedAt: null };
  migration: {
    config: Record<string, unknown>;
    patterns: { client: string; code: string; access: string; refresh: string };
    scopesSupported: string[];
    register: { status: number; body: Record<string, unknown> };
    levels: Record<string, string[]>;
    decision: { level: string; redirect: string };
    token: { status: number; body: Record<string, unknown> };
  };
  metadataDocuments: {
    valid: { url: string; document: unknown; name: string };
    native: { url: string; document: unknown; name: string };
    refused: Array<{ url: string; document: unknown }>;
  };
}

const wire = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'wire', 'oauth.json'), 'utf8')) as OAuthWire;

describe('the OAuth wire examples', () => {
  it('runs the flow from consent redirect to the connected apps list', async () => {
    const t = (api = await bootApi({ api: wire.config }));
    const registered = await t.hono.request('/oauth/register', json(wire.register.body));
    expect(registered.status).toBe(wire.register.status);
    const clientId = ((await registered.json()) as { client_id: string }).client_id;
    const query = new URLSearchParams({ ...wire.authorize.query, client_id: clientId, code_challenge: s256(VERIFIER) });
    const authorized = await t.hono.request(`/oauth/authorize?${query.toString()}`);
    expect(authorized.status).toBe(wire.authorize.status);
    const location = authorized.headers.get('location') ?? '';
    expect(location.startsWith(wire.authorize.consentPrefix)).toBe(true);
    const id = location.slice(wire.authorize.consentPrefix.length);
    const user = { 'x-test-user': EDITOR.userId };
    const consent = (await (await t.hono.request(`/oauth/requests/${id}`, { headers: user })).json()) as StoredRequest;
    expect([consent.client.name, new URL(consent.redirect_uri).host]).toEqual([wire.consent.client.name, wire.consent.client.redirectHost]);
    expect(Number.isNaN(Date.parse(consent.client.registered_at))).toBe(false);
    const left = Date.parse(consent.expires_at) - Date.now();
    expect(left).toBeGreaterThan((wire.consent.ttlSeconds - 60) * 1000);
    expect(left).toBeLessThanOrEqual(wire.consent.ttlSeconds * 1000);
    const decided = new URL(((await (await t.hono.request(`/oauth/requests/${id}`, json({ decision: 'allow' }, user))).json()) as { redirect: string }).redirect);
    expect([`${decided.origin}${decided.pathname}`, decided.searchParams.get('state')]).toEqual([wire.decision.redirect, wire.decision.state]);
    const code = decided.searchParams.get('code') ?? '';
    const exchanged = await t.hono.request(
      '/oauth/token',
      json({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: wire.decision.redirect, code_verifier: VERIFIER, resource: wire.authorize.query.resource }),
    );
    expect(exchanged.status).toBe(200);
    const grants = ((await (await t.hono.request('/oauth/grants', { headers: user })).json()) as { grants: Array<{ clientName: string; scopes: string[]; lastUsedAt: string | null }> }).grants;
    expect(grants.map((g) => ({ client: { name: g.clientName }, scopes: g.scopes, lastUsedAt: g.lastUsedAt }))).toEqual([wire.grant]);
  });

  it('answers the metadata, register, decision and token exchanges of a moved server as recorded', async () => {
    const m = wire.migration;
    const t = (api = await bootApi({ api: m.config }));
    for (const path of ['/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource']) {
      expect(((await (await t.hono.request(path)).json()) as { scopes_supported: string[] }).scopes_supported).toEqual(m.scopesSupported);
    }
    const registered = await t.hono.request('/oauth/register', json(wire.register.body));
    const client = (await registered.json()) as Record<string, unknown>;
    const clientId = String(client.client_id);
    expect([clientId, typeof client.client_id_issued_at]).toEqual([expect.stringMatching(new RegExp(m.patterns.client)), 'number']);
    expect({ status: registered.status, body: { ...client, client_id: '<client:1>', client_id_issued_at: '<clock>' } }).toEqual(m.register);
    const query = new URLSearchParams({ ...wire.authorize.query, client_id: clientId, code_challenge: s256(VERIFIER) });
    const location = (await t.hono.request(`/oauth/authorize?${query.toString()}`)).headers.get('location') ?? '';
    const id = new URL(location).searchParams.get('request') ?? '';
    // The app's own consent route picks the level and decides through the service, with no issuer.
    const redirect = await t.app.get(OAUTH).decide(EDITOR, id, 'allow', undefined, { scopes: m.levels[m.decision.level] ?? [] });
    const code = new URL(redirect).searchParams.get('code') ?? '';
    expect([code, redirect.replace(code, '<code:1>')]).toEqual([expect.stringMatching(new RegExp(m.patterns.code)), m.decision.redirect]);
    const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: wire.decision.redirect, code_verifier: VERIFIER, client_id: clientId, resource: wire.authorize.query.resource ?? '' });
    const exchanged = await t.hono.request('/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() });
    const set = (await exchanged.json()) as Record<string, unknown>;
    expect([set.access_token, set.refresh_token]).toEqual([expect.stringMatching(new RegExp(m.patterns.access)), expect.stringMatching(new RegExp(m.patterns.refresh))]);
    expect({ status: exchanged.status, body: { ...set, access_token: '<access:1>', refresh_token: '<refresh:1>' } }).toEqual(m.token);
  });

  it('judges the metadata documents of the wire examples', async () => {
    const t = (api = await bootApi({ api: wire.config }));
    const docs = new Map([wire.metadataDocuments.valid, wire.metadataDocuments.native, ...wire.metadataDocuments.refused].map((d) => [d.url, d.document]));
    const fetch = async (url: string | URL): Promise<Response> => Response.json(docs.get(String(url)));
    const cfg = apiConfig.parse(wire.config).oauth;
    const oauth = new OAuthService(t.app.get(DB), t.app.get(RBAC), cfg, () => new Date(), { fetch });
    for (const doc of [wire.metadataDocuments.valid, wire.metadataDocuments.native]) expect((await oauth.client(doc.url))?.name).toBe(doc.name);
    for (const doc of wire.metadataDocuments.refused) expect(await oauth.client(doc.url)).toBeUndefined();
  });
});
