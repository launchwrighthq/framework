// OAuth of the partner issuer end to end: the metadata of the partner host, a registered client,
// the consent of a partner session, the code exchange with PKCE S256, an MCP call with the token,
// the refresh, the end of a connected app, and the audit rows of the decision and of the end.
import { randomBytes } from 'node:crypto';
import { apiOauthGrants, s256 } from '@launchwrighthq/api';
import { AUDIT, auditLog } from '@launchwrighthq/audit';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { partnerOAuthConfig } from '../../../../src/api/index.mts';
import { PARTNER_SIGN_IN, PARTNERS, type PartnerRow } from '../../../../src/index.mts';
import { members } from '../../../../src/schema.mts';
import { Jar, tokenOf } from '../../../support/app.mts';
import { type ApiApp, apiApp, CONSOLE_HOST, OTHER_TENANT, PARTNER_HOST, SYSTEM, TENANT } from '../../../support/partner-api.mts';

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
async function consentRequest(clientId: string, verifier: string, as = jar): Promise<string> {
  const query = new URLSearchParams({ client_id: clientId, redirect_uri: REDIRECT, response_type: 'code', code_challenge: s256(verifier), code_challenge_method: 'S256', state: 's-1' });
  return (await (await t.call(`/v1/partner-console/oauth/consent?${query}`, { ...host, jar: as })).json()).request;
}

/** Consent and a code for a fresh PKCE pair. */
async function authorize(clientId: string, access: 'read' | 'write' = 'write', as = jar): Promise<{ code: string; verifier: string }> {
  const verifier = randomBytes(32).toString('base64url');
  const request = await consentRequest(clientId, verifier, as);
  const decided = await (await t.call(`/v1/partner-console/oauth/consent/${request}`, { ...host, jar: as, json: { decision: 'allow', access } })).json();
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
      revocation_endpoint: `${ORIGIN}/v1/partner-console/oauth/revoke`,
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

describe('a Log in as session on the consent page', () => {
  it('refuses to allow an app, and denies one', async () => {
    const op = (await t.signUp('login-as-operator')).userId;
    await t.grant(op, ['partners.login_as']);
    const link = await t.app.get(PARTNER_SIGN_IN).loginAs(partner, { userId: op, tenantId: TENANT, via: 'session' });
    const as = new Jar();
    await t.call('/auth/console/partner/enter', { ...host, json: { token: tokenOf(link.url) }, jar: as });
    const request = await consentRequest(await register(), 'v'.repeat(43), as);
    const decide = (decision: string) => t.call(`/v1/partner-console/oauth/consent/${request}`, { ...host, jar: as, json: { decision, access: 'write' } });
    const refused = await decide('allow');
    expect([refused.status, (await refused.json()).error.code]).toEqual([403, 'partners.twin.read_only']);
    expect(await t.db.select().from(apiOauthGrants)).toEqual([]);
    expect((await decide('deny')).status).toBe(200);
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

  it('ends the grant and its tokens when a code comes a second time', async () => {
    const clientId = await register();
    const { code, verifier } = await authorize(clientId);
    const tokens = await (await exchange(clientId, code, verifier)).json();
    expect((await (await exchange(clientId, code, verifier)).json()).error).toBe('invalid_grant');
    expect((await t.rpc(PARTNER_HOST, tokens.access_token, 'tools/list')).status).toBe(401);
    expect((await t.db.select().from(apiOauthGrants)).map((g) => [g.revokedAt !== null, g.revokedReason])).toEqual([[true, 'code_reuse']]);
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

/** The tokens of a new app that a person with the session `as` connected. */
async function connect(as = jar): Promise<{ clientId: string; access: string; refresh: string }> {
  const clientId = await register();
  const { code, verifier } = await authorize(clientId, 'write', as);
  const tokens = await (await exchange(clientId, code, verifier)).json();
  return { clientId, access: tokens.access_token, refresh: tokens.refresh_token };
}

const liveGrants = async () => (await t.db.select().from(apiOauthGrants)).filter((g) => g.revokedAt === null).map((g) => g.userId);

describe('POST /v1/partner-console/oauth/revoke', () => {
  const revoke = (json: unknown) => t.call('/v1/partner-console/oauth/revoke', { ...host, json });

  it('ends the grant of the token, and answers 200 for an unknown token', async () => {
    const app = await connect();
    expect((await revoke({ token: 'lwpo_at_unknown', client_id: app.clientId })).status).toBe(200);
    expect(await liveGrants()).toEqual([owner]);
    expect((await revoke({ token: app.refresh, client_id: app.clientId })).status).toBe(200);
    expect([await liveGrants(), (await t.rpc(PARTNER_HOST, app.access, 'tools/list')).status]).toEqual([[], 401]);
  });

  it('refuses the token of another client', async () => {
    const app = await connect();
    const res = await revoke({ token: app.access, client_id: await register() });
    expect([res.status, (await res.json()).error]).toEqual([400, 'invalid_client']);
    expect(await liveGrants()).toEqual([owner]);
  });
});

describe('the grants of people who lose the partner', () => {
  it('ends the apps of the owner and of every member when the partner is removed', async () => {
    const member = (await t.signUp('member')).userId;
    await t.member(partner, member, ['links.read', 'links.write']);
    await connect();
    await connect(await t.session(member));
    expect((await liveGrants()).sort()).toEqual([owner, member].sort());
    await t.app.get(PARTNERS).remove(TENANT, partner.id, SYSTEM);
    expect(await liveGrants()).toEqual([]);
  });

  it('ends a grant at its next use when its person has no partner', async () => {
    const member = (await t.signUp('member')).userId;
    await t.member(partner, member, ['links.read', 'links.write']);
    const app = await connect(await t.session(member));
    await t.db.update(members).set({ removedAt: t.clock.date() }).where(eq(members.userId, member));
    expect((await t.rpc(PARTNER_HOST, app.access, 'tools/list')).status).toBe(401);
    expect(await liveGrants()).toEqual([]);
  });
});

describe('audit of OAuth actions', () => {
  it('keeps the request undecided when the audit row fails', async () => {
    const clientId = await register();
    const request = await consentRequest(clientId, randomBytes(32).toString('base64url'));
    const decide = () => t.call(`/v1/partner-console/oauth/consent/${request}`, { ...host, jar, json: { decision: 'allow', access: 'read' } });
    const failing = vi.spyOn(t.app.get(AUDIT), 'record').mockRejectedValueOnce(new Error('the audit table is locked'));
    expect((await decide()).status).toBe(500);
    failing.mockRestore();
    expect((await decide()).status).toBe(200);
    expect((await oauthAudit()).map((r) => r.action)).toEqual(['partners.oauth_app.allow']);
  });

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
