import { DB } from '@launchwrighthq/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiConfig, apiOauthTokens, type CheckedRequest, OAUTH, OAuthService, s256, validRedirect } from '../../../src/index.mts';
import { bootApi, EDITOR, json, READER, type TestApi } from '../../support/api.mts';

let api: TestApi;
beforeEach(async () => {
  api = await bootApi({ api: { baseUrl: 'https://api.example.com' } });
});
afterEach(async () => api.close());

const VERIFIER = 'v'.repeat(43) + '-._~';
const REDIRECT = 'http://127.0.0.1:33418/callback';

async function register(): Promise<string> {
  const res = await api.hono.request('/oauth/register', json({ client_name: 'Desktop', redirect_uris: [REDIRECT] }));
  expect(res.status).toBe(201);
  return ((await res.json()) as { client_id: string }).client_id;
}

function authorizeQuery(clientId: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    client_id: clientId,
    redirect_uri: REDIRECT,
    response_type: 'code',
    code_challenge: s256(VERIFIER),
    code_challenge_method: 'S256',
    scope: 'notes.read',
    state: 'st-1',
    ...extra,
  };
}

async function approve(clientId: string, user = EDITOR.userId, extra: Record<string, string> = {}): Promise<URL> {
  const res = await api.hono.request('/oauth/authorize', json({ ...authorizeQuery(clientId, extra), decision: 'allow' }, { 'x-test-user': user }));
  expect(res.status).toBe(200);
  return new URL(((await res.json()) as { redirect: string }).redirect);
}

async function token(body: Record<string, string>): Promise<{ status: number; body: any }> {
  const res = await api.hono.request('/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  });
  expect(res.headers.get('cache-control')).toBe('no-store');
  return { status: res.status, body: await res.json() };
}

async function codeFlow(): Promise<{ clientId: string; tokens: any }> {
  const clientId = await register();
  const redirect = await approve(clientId);
  const code = redirect.searchParams.get('code') ?? '';
  const res = await token({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: VERIFIER });
  expect(res.status).toBe(200);
  return { clientId, tokens: res.body };
}

describe('OAuth 2.1 for MCP clients', () => {
  it('publishes the discovery documents', async () => {
    const as = (await (await api.hono.request('/.well-known/oauth-authorization-server')).json()) as Record<string, unknown>;
    expect(as).toMatchObject({
      issuer: 'https://api.example.com',
      authorization_endpoint: 'https://api.example.com/oauth/authorize',
      token_endpoint: 'https://api.example.com/oauth/token',
      registration_endpoint: 'https://api.example.com/oauth/register',
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    });
    expect(as.scopes_supported).toContain('notes.publish');
    const pr = (await (await api.hono.request('/.well-known/oauth-protected-resource')).json()) as Record<string, unknown>;
    expect(pr).toMatchObject({ resource: 'https://api.example.com/mcp', authorization_servers: ['https://api.example.com'] });
  });

  it('registers public clients with https or loopback redirects only', async () => {
    expect(validRedirect('https://app.example.com/cb')).toBe(true);
    expect(validRedirect('http://localhost:9/cb')).toBe(true);
    expect(validRedirect('http://evil.example.com/cb')).toBe(false);
    expect(validRedirect('https://app.example.com/cb#x')).toBe(false);
    expect(validRedirect('not a url')).toBe(false);
    const bad = await api.hono.request('/oauth/register', json({ redirect_uris: ['http://evil.example.com/cb'] }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: 'invalid_redirect_uri' });
    const secret = await api.hono.request('/oauth/register', json({ redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_basic' }));
    expect(await secret.json()).toMatchObject({ error: 'invalid_client_metadata' });
  });

  it('runs the code flow with PKCE, and the access token opens /mcp with via mcp and the granted scopes', async () => {
    const clientId = await register();
    const summary = await api.hono.request(`/oauth/authorize?${new URLSearchParams(authorizeQuery(clientId))}`, { headers: { accept: 'application/json' } });
    expect(await summary.json()).toEqual({ client: { client_id: clientId, name: 'Desktop' }, redirect_uri: REDIRECT, scopes: ['notes.read'], state: 'st-1' });
    const redirect = await approve(clientId);
    expect(redirect.origin + redirect.pathname).toBe(REDIRECT);
    expect(redirect.searchParams.get('state')).toBe('st-1');
    expect(redirect.searchParams.get('iss')).toBe('https://api.example.com');
    const code = redirect.searchParams.get('code') ?? '';
    expect(code).toMatch(/^lwo_c_/);
    const res = await token({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: VERIFIER });
    expect(res.body).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'notes.read' });
    const tools = await api.hono.request('/mcp', json({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization: `Bearer ${res.body.access_token}` }));
    expect(((await tools.json()) as any).result.tools.map((t: { name: string }) => t.name)).toEqual(['get_v1_notes', 'get_v1_notes_id']);
    const rows = await api.app.get(DB).select().from(apiOauthTokens);
    expect(rows.map((r) => r.hash)).not.toContain(res.body.access_token);
  });

  it('refuses a wrong verifier and spends the code on the first attempt', async () => {
    const clientId = await register();
    const code = (await approve(clientId)).searchParams.get('code') ?? '';
    const wrong = await token({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: 'w'.repeat(43) });
    expect(wrong).toMatchObject({ status: 400, body: { error: 'invalid_grant' } });
    const right = await token({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: VERIFIER });
    expect(right.body.error).toBe('invalid_grant');
  });

  it('ends the tokens of a code that is used twice', async () => {
    const clientId = await register();
    const code = (await approve(clientId)).searchParams.get('code') ?? '';
    const body = { grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: VERIFIER };
    const first = await token(body);
    expect(first.status).toBe(200);
    expect((await token(body)).body.error).toBe('invalid_grant');
    const res = await api.hono.request('/mcp', json({ jsonrpc: '2.0', id: 1, method: 'ping' }, { authorization: `Bearer ${first.body.access_token}` }));
    expect(res.status).toBe(401);
  });

  it('rotates the refresh token and ends the family when an old one comes back', async () => {
    const { clientId, tokens } = await codeFlow();
    const second = await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId });
    expect(second.status).toBe(200);
    expect(second.body.refresh_token).not.toBe(tokens.refresh_token);
    const reuse = await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId });
    expect(reuse.body.error).toBe('invalid_grant');
    const third = await token({ grant_type: 'refresh_token', refresh_token: second.body.refresh_token, client_id: clientId });
    expect(third.body.error).toBe('invalid_grant');
  });

  it('allows only S256 and redirects other faults to the client', async () => {
    const clientId = await register();
    const plain = await api.hono.request(`/oauth/authorize?${new URLSearchParams(authorizeQuery(clientId, { code_challenge_method: 'plain' }))}`);
    expect(plain.status).toBe(302);
    const location = new URL(plain.headers.get('location') ?? '');
    expect(location.searchParams.get('error')).toBe('invalid_request');
    expect(location.searchParams.get('state')).toBe('st-1');
    const unknownRedirect = await api.hono.request(`/oauth/authorize?${new URLSearchParams(authorizeQuery(clientId, { redirect_uri: 'https://evil.example.com/cb' }))}`);
    expect(unknownRedirect.status).toBe(400);
    expect(await unknownRedirect.json()).toMatchObject({ error: 'invalid_redirect_uri' });
    const unknownClient = await api.hono.request(`/oauth/authorize?${new URLSearchParams(authorizeQuery('lwc_nope'))}`);
    expect(await unknownClient.json()).toMatchObject({ error: 'invalid_client' });
  });

  it('needs a signed-in user to decide, refuses scopes the user lacks, and redirects a denial', async () => {
    const clientId = await register();
    const anonymous = await api.hono.request('/oauth/authorize', json({ ...authorizeQuery(clientId), decision: 'allow' }));
    expect(anonymous.status).toBe(401);
    const lacking = await approve(clientId, READER.userId, { scope: 'notes.publish' });
    expect(lacking.searchParams.get('error')).toBe('invalid_scope');
    const denied = await api.hono.request('/oauth/authorize', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-test-user': EDITOR.userId },
      body: new URLSearchParams({ ...authorizeQuery(clientId), decision: 'deny' }).toString(),
    });
    expect(denied.status).toBe(303);
    expect(new URL(denied.headers.get('location') ?? '').searchParams.get('error')).toBe('access_denied');
  });

  it('sends a valid request to the consent page', async () => {
    await api.close();
    api = await bootApi({ api: { oauth: { consentUrl: 'https://console.example.com/oauth/consent' } } });
    const clientId = await register();
    const res = await api.hono.request(`/oauth/authorize?${new URLSearchParams(authorizeQuery(clientId))}`);
    expect(res.status).toBe(302);
    const target = new URL(res.headers.get('location') ?? '');
    expect(target.origin + target.pathname).toBe('https://console.example.com/oauth/consent');
    expect(target.searchParams.get('client_id')).toBe(clientId);
  });

  it('refuses an unknown grant type', async () => {
    expect((await token({ grant_type: 'password' })).body.error).toBe('unsupported_grant_type');
  });
});

describe('granted scopes of approve and decide', () => {
  const checked = async (): Promise<CheckedRequest> => api.app.get(OAUTH).check(authorizeQuery(await register()));
  const exchangedScope = async (req: CheckedRequest, redirect: string): Promise<unknown> => {
    const code = new URL(redirect).searchParams.get('code') ?? '';
    return (await token({ grant_type: 'authorization_code', code, client_id: req.client.clientId, redirect_uri: REDIRECT, code_verifier: VERIFIER })).body.scope;
  };

  it('grants the scopes of the app in their order in place of the asked ones', async () => {
    const req = await checked();
    const redirect = await api.app.get(OAUTH).approve(EDITOR, req, undefined, { scopes: ['notes.write', 'notes.read', 'notes.write'] });
    expect(await exchangedScope(req, redirect)).toBe('notes.write notes.read');
  });

  it('redirects with invalid_scope for a granted scope the user does not hold', async () => {
    const redirect = await api.app.get(OAUTH).approve(READER, await checked(), undefined, { scopes: ['notes.read', 'notes.publish'] });
    expect(new URL(redirect).searchParams.get('error')).toBe('invalid_scope');
  });

  it('decides a stored request with the scopes of the app', async () => {
    const req = await checked();
    const id = await api.app.get(OAUTH).storeRequest(req);
    const redirect = await api.app.get(OAUTH).decide(EDITOR, id, 'allow', undefined, { scopes: ['notes.read', 'notes.write'] });
    expect(await exchangedScope(req, redirect)).toBe('notes.read notes.write');
  });

  it('throws api.oauth.scopes for an empty or bad list and keeps the request undecided', async () => {
    const oauth = api.app.get(OAUTH);
    const id = await oauth.storeRequest(await checked());
    await expect(oauth.decide(EDITOR, id, 'allow', undefined, { scopes: [] })).rejects.toMatchObject({ code: 'api.oauth.scopes' });
    await expect(oauth.decide(EDITOR, id, 'allow', undefined, { scopes: ['Not a scope'] })).rejects.toMatchObject({ code: 'api.oauth.scopes' });
    expect((await oauth.storedRequest(id))?.id).toBe(id);
  });
});

describe('OAuthService.revokeToken', () => {
  it('ends both tokens of the client and answers false for a token nobody holds', async () => {
    const { clientId, tokens } = await codeFlow();
    const oauth = api.app.get(OAUTH);
    expect(await oauth.revokeToken({ token: 'lwo_at_unknown', client_id: clientId })).toBe(false);
    expect(await oauth.revokeToken({ token: tokens.refresh_token, client_id: clientId })).toBe(true);
    expect(await oauth.verifyAccessToken(tokens.access_token)).toBeUndefined();
    expect((await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId })).body.error).toBe('invalid_grant');
  });

  it('refuses the token of another client and a request without a token', async () => {
    const { clientId, tokens } = await codeFlow();
    const oauth = api.app.get(OAUTH);
    await expect(oauth.revokeToken({ token: tokens.access_token, client_id: await register() })).rejects.toMatchObject({ error: 'invalid_client' });
    await expect(oauth.revokeToken({ client_id: clientId })).rejects.toMatchObject({ error: 'invalid_request' });
    expect(await oauth.verifyAccessToken(tokens.access_token)).toMatchObject({ userId: EDITOR.userId });
  });
});

describe('the keeps rule of an issuer', () => {
  it('ends the grant at the use of its token, and the grant stays ended', async () => {
    let member = true;
    const cfg = apiConfig.parse({ oauth: { grants: { enabled: true } } }).oauth;
    const oauth = new OAuthService(api.app.get(DB), { can: async () => true }, cfg, undefined, { keeps: async () => member });
    const req = await oauth.check(authorizeQuery(await register()));
    const code = new URL(await oauth.approve(EDITOR, req)).searchParams.get('code') ?? '';
    const tokens = await oauth.token({ grant_type: 'authorization_code', code, client_id: req.client.clientId, redirect_uri: REDIRECT, code_verifier: VERIFIER });
    expect(await oauth.verifyAccessToken(tokens.access_token)).toMatchObject({ userId: EDITOR.userId });
    member = false;
    expect(await oauth.verifyAccessToken(tokens.access_token)).toBeUndefined();
    member = true;
    expect(await oauth.grants(EDITOR.tenantId, EDITOR.userId)).toEqual([]);
    await expect(oauth.token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: req.client.clientId })).rejects.toMatchObject({ error: 'invalid_grant' });
  });
});
