// OAuth of the partner issuer end to end: the metadata of the partner host, a registered client,
// the consent of a partner session, the code exchange with PKCE S256, an MCP call with the token,
// the refresh, the end of a connected app, and the audit rows of the decision and of the end.
import { randomBytes } from 'node:crypto';
import { s256 } from '@launchwrighthq/api';
import { auditLog } from '@launchwrighthq/audit';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { partnerOAuthConfig } from '../../../../src/api/index.mts';
import type { PartnerRow } from '../../../../src/index.mts';
import type { Jar } from '../../../support/app.mts';
import { type ApiApp, apiApp, CONSOLE_HOST, OTHER_TENANT, PARTNER_HOST } from '../../../support/partner-api.mts';

const REDIRECT = 'http://127.0.0.1:7777/callback';
const ORIGIN = `https://${PARTNER_HOST}`;

let t: ApiApp;
let owner: string;
let partner: PartnerRow;
let jar: Jar;
beforeEach(async () => {
  t = await apiApp();
  owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
  jar = await t.session(owner);
});
afterEach(async () => {
  await t.close();
});

const host = { host: PARTNER_HOST };

async function register(): Promise<string> {
  const res = await t.call('/v1/partner-console/oauth/register', { ...host, json: { client_name: 'Agent', redirect_uris: [REDIRECT] } });
  return (await res.json()).client_id;
}

/** A stored consent request of the client for a PKCE verifier. Gives its id. */
async function consentRequest(clientId: string, verifier: string): Promise<string> {
  const query = new URLSearchParams({ client_id: clientId, redirect_uri: REDIRECT, response_type: 'code', code_challenge: s256(verifier), code_challenge_method: 'S256', state: 's-1' });
  return (await (await t.call(`/v1/partner-console/oauth/consent?${query}`, { ...host, jar })).json()).request;
}

/** Consent and a code for a fresh PKCE pair. */
async function authorize(clientId: string, access: 'read' | 'write' = 'write'): Promise<{ code: string; verifier: string }> {
  const verifier = randomBytes(32).toString('base64url');
  const request = await consentRequest(clientId, verifier);
  const decided = await (await t.call(`/v1/partner-console/oauth/consent/${request}`, { ...host, jar, json: { decision: 'allow', access } })).json();
  const url = new URL(decided.redirect);
  return { code: url.searchParams.get('code') ?? '', verifier };
}

/** The audit rows of the OAuth apps of the partner, oldest first. */
const oauthAudit = () =>
  t.db
    .select({ action: auditLog.action, actorId: auditLog.actorId, entityId: auditLog.entityId, before: auditLog.before, after: auditLog.after, meta: auditLog.meta })
    .from(auditLog)
    .where(eq(auditLog.entity, 'partners.oauth_app'))
    .orderBy(auditLog.at);

const exchange = async (clientId: string, code: string, verifier: string) =>
  t.call('/v1/partner-console/oauth/token', { ...host, json: { grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: verifier } });

describe('partner OAuth metadata', () => {
  it('names the partner endpoints and scopes on the partner host', async () => {
    const meta = await (await t.call('/.well-known/oauth-authorization-server', host)).json();
    expect(meta).toMatchObject({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/oauth/authorize`,
      token_endpoint: `${ORIGIN}/v1/partner-console/oauth/token`,
      registration_endpoint: `${ORIGIN}/v1/partner-console/oauth/register`,
      code_challenge_methods_supported: ['S256'],
      scopes_supported: ['partner.read', 'partner.write'],
    });
    const resource = await (await t.call('/.well-known/oauth-protected-resource/mcp', host)).json();
    expect(resource).toMatchObject({ resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN] });
  });
});

describe('GET /v1/partner-console/oauth/consent', () => {
  it('names the app, the person and what a token reads and changes', async () => {
    const clientId = await register();
    const query = new URLSearchParams({ client_id: clientId, redirect_uri: REDIRECT, response_type: 'code', code_challenge: s256('v'.repeat(43)), code_challenge_method: 'S256' });
    const body = await (await t.call(`/v1/partner-console/oauth/consent?${query}`, { ...host, jar })).json();
    expect(body).toMatchObject({ app: { clientId, name: 'Agent', redirectHost: '127.0.0.1:7777' }, as: { personId: owner, partner: { slug: partner.slug } }, access: ['read', 'write'] });
    expect(body.reads).toEqual(expect.arrayContaining(['Links', 'Stats']));
    expect(body.changes).toEqual(expect.arrayContaining(['Links', 'Goals']));
  });

  it('refuses a request of an unknown client with no redirect', async () => {
    const res = await t.call('/v1/partner-console/oauth/consent?client_id=lwpc_unknown&response_type=code', { ...host, jar });
    expect([res.status, await res.json()]).toEqual([400, { error: 'invalid_client', error_description: 'Unknown client_id', redirect: null }]);
  });
});

describe('POST /v1/partner-console/oauth/token', () => {
  it('exchanges a code with its PKCE verifier for partner tokens that open /mcp', async () => {
    const clientId = await register();
    const { code, verifier } = await authorize(clientId);
    const tokens = await (await exchange(clientId, code, verifier)).json();
    expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: partnerOAuthConfig().accessTtlSeconds, scope: 'partner.read partner.write' });
    const made = await t.rpc(PARTNER_HOST, tokens.access_token, 'tools/call', { name: 'links_create', arguments: { name: 'From agent' } });
    expect(made.body.result.structuredContent).toMatchObject({ name: 'From agent' });
  });

  it('gives a token that /mcp refuses on the host of another tenant', async () => {
    const clientId = await register();
    const { code, verifier } = await authorize(clientId);
    const tokens = await (await exchange(clientId, code, verifier)).json();
    t.onHostOf(OTHER_TENANT);
    const out = await t.rpc(PARTNER_HOST, tokens.access_token, 'tools/list');
    expect([out.status, out.body.error.code]).toEqual([403, 'api.key.tenant']);
  });

  it('refuses a wrong verifier and spends the code', async () => {
    const clientId = await register();
    const { code, verifier } = await authorize(clientId);
    expect((await (await exchange(clientId, code, `${verifier}x`)).json()).error).toBe('invalid_grant');
    expect((await (await exchange(clientId, code, verifier)).json()).error).toBe('invalid_grant');
  });

  it('refuses a code after its 60 seconds', async () => {
    const clientId = await register();
    const { code, verifier } = await authorize(clientId);
    await t.clock.advance(partnerOAuthConfig().codeTtlSeconds * 1000 + 1);
    expect((await (await exchange(clientId, code, verifier)).json()).error).toBe('invalid_grant');
  });

  it('rotates the refresh token and gives a read token no write tool', async () => {
    const clientId = await register();
    const { code, verifier } = await authorize(clientId, 'read');
    const first = await (await exchange(clientId, code, verifier)).json();
    const next = await (await t.call('/v1/partner-console/oauth/token', { ...host, json: { grant_type: 'refresh_token', refresh_token: first.refresh_token, client_id: clientId } })).json();
    expect(next.scope).toBe('partner.read');
    const tools = (await t.rpc(PARTNER_HOST, next.access_token, 'tools/list')).body.result.tools.map((tool: { name: string }) => tool.name);
    expect([tools.includes('links_list'), tools.includes('links_create')]).toEqual([true, false]);
  });

  it('gives a token that the operator /mcp refuses', async () => {
    const clientId = await register();
    const { code, verifier } = await authorize(clientId);
    const tokens = await (await exchange(clientId, code, verifier)).json();
    expect((await t.rpc(CONSOLE_HOST, tokens.access_token, 'tools/list')).status).toBe(401);
  });
});

describe('connected apps', () => {
  it('lists the app and ends it with its tokens', async () => {
    const clientId = await register();
    const { code, verifier } = await authorize(clientId);
    const tokens = await (await exchange(clientId, code, verifier)).json();
    const apps = await (await t.call('/v1/partner-console/apps', { ...host, jar })).json();
    expect(apps.rows).toEqual([expect.objectContaining({ clientId, clientName: 'Agent', access: 'write', personId: owner })]);
    expect((await t.call(`/v1/partner-console/apps/${apps.rows[0].id}`, { ...host, jar, method: 'DELETE' })).status).toBe(200);
    expect((await t.rpc(PARTNER_HOST, tokens.access_token, 'tools/list')).status).toBe(401);
  });
});

describe('audit of OAuth actions', () => {
  it('writes one row for an allowed consent with the client and no token', async () => {
    const clientId = await register();
    const { code, verifier } = await authorize(clientId, 'read');
    const tokens = await (await exchange(clientId, code, verifier)).json();
    const rows = await oauthAudit();
    expect(rows).toEqual([
      expect.objectContaining({ action: 'partners.oauth_app.allow', actorId: owner, after: { clientId, clientName: 'Agent', decision: 'allow', access: 'read', personId: owner }, meta: { partnerId: partner.id, slug: partner.slug } }),
    ]);
    expect(JSON.stringify(rows)).not.toContain(tokens.access_token);
  });

  it('writes one row for a denied consent', async () => {
    const clientId = await register();
    const request = await consentRequest(clientId, randomBytes(32).toString('base64url'));
    expect((await t.call(`/v1/partner-console/oauth/consent/${request}`, { ...host, jar, json: { decision: 'deny' } })).status).toBe(200);
    expect(await oauthAudit()).toEqual([expect.objectContaining({ action: 'partners.oauth_app.deny', entityId: request, after: { clientId, clientName: 'Agent', decision: 'deny', access: null, personId: owner } })]);
  });

  it('writes one row when a person ends a connected app', async () => {
    const clientId = await register();
    const { code, verifier } = await authorize(clientId);
    await exchange(clientId, code, verifier);
    const app =(await (await t.call('/v1/partner-console/apps', { ...host, jar })).json()).rows[0];
    await t.call(`/v1/partner-console/apps/${app.id}`, { ...host, jar, method: 'DELETE' });
    const ended = (await oauthAudit()).filter((r) => r.action === 'partners.oauth_app.revoke');
    expect(ended).toEqual([expect.objectContaining({ actorId: owner, entityId: app.id, before: { clientId, clientName: 'Agent', access: 'write', personId: owner }, after: null })]);
  });
});
