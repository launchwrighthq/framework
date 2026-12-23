// The OAuth routes of the partner issuer, under the partner console prefix, so they answer on the
// partner host. Register, token and revoke are public. The consent routes need a partner session: the
// console page `/oauth/authorize` reads the request, then posts the decision of the person.
import { charge, type CheckedRequest, OAuthError, redirectWith, registerHandlerOf, tokenHandlerOf } from '@launchwrighthq/api';
import { type HandlerFn, HttpError, type RequestContext } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { PARTNER_PREFIX, sessionScope } from '../../partner/services/kind.mts';
import { PARTNER_KIND } from '../../services/partners.mts';
import { partnerError } from '../../services/errors.mts';
import { holdsLeaf } from '../../services/leaves.mts';
import { type ConsentDecision, PARTNER_SCOPES } from '../../services/oauth-apps.mts';
import { PARTNERS } from '../../tokens.mts';
import { PARTNER_API, PARTNER_OAUTH, PARTNER_OAUTH_APPS } from '../tokens.mts';
import { API_GROUPS, isWrite } from '../services/catalogue.mts';

/** The rates per client address of the public routes. */
const RATES = { register: '120/hour', token: '1200/hour', revoke: '1200/hour' } as const;

const issuer = {
  service: (ctx: RequestContext) => ctx.get(PARTNER_OAUTH),
  scopes: () => [...PARTNER_SCOPES],
  rate: (_ctx: RequestContext, route: 'register' | 'token') => RATES[route],
};

export const partnerRegisterHandler: HandlerFn = registerHandlerOf(issuer);
export const partnerTokenHandler: HandlerFn = tokenHandlerOf(issuer);

const NO_STORE = { 'cache-control': 'no-store' };

/**
 * `POST /v1/partner-console/oauth/revoke` (RFC 7009) `{ token, client_id }`: the client ends the
 * grant of its access or refresh token. An unknown token answers 200 too.
 */
export const partnerRevokeHandler: HandlerFn = async ({ ctx, input }) => {
  await charge(ctx, RATES.revoke, 'oauth.revoke');
  const body = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const text = (name: 'token' | 'client_id') => (typeof body[name] === 'string' ? { [name]: body[name] } : {});
  try {
    await ctx.get(PARTNER_OAUTH).revokeToken({ ...text('token'), ...text('client_id') });
  } catch (err) {
    if (err instanceof OAuthError) return Response.json({ error: err.error, error_description: err.description }, { status: 400, headers: NO_STORE });
    throw err;
  }
  return new Response(null, { status: 200, headers: NO_STORE });
};

/** The origin of the partner issuer: `https://<partners.host>`, else the request origin. */
function issuerOrigin(ctx: RequestContext): string {
  const host = ctx.get(PARTNER_API).host;
  return host === undefined ? ctx.url.origin : `https://${host}`;
}

function sessionOf(ctx: RequestContext): NonNullable<ReturnType<typeof sessionScope>> {
  const session = sessionScope(ctx);
  if (session === null) throw new HttpError(401, 'auth.required', 'Authentication is required.');
  return session;
}

/** The groups that the person reads and changes through a token: by the leaves of the entries. */
function areasOf(ctx: RequestContext, permissions: ReadonlySet<string>): { reads: string[]; changes: string[] } {
  const reads = new Set<string>();
  const changes = new Set<string>();
  for (const e of ctx.get(PARTNER_API).entries) {
    if (e.group === 'account' || (e.leaf !== null && !holdsLeaf(permissions, e.leaf))) continue;
    (isWrite(e) ? changes : reads).add(API_GROUPS[e.group]);
  }
  return { reads: [...reads], changes: [...changes] };
}

/** A refusal of the consent page: the OAuth error, and the redirect that carries it when the client may get it. */
function refusal(err: OAuthError, ctx: RequestContext): Response {
  const redirect = err.redirect === undefined ? null : redirectWith(err.redirect.uri, { error: err.error, error_description: err.description, state: err.redirect.state, iss: issuerOrigin(ctx) });
  return Response.json({ error: err.error, error_description: err.description, redirect }, { status: 400, headers: NO_STORE });
}

/** The resource of a request must be absent or the `/mcp` address of the partner host (RFC 8707). */
function checkResource(ctx: RequestContext, req: CheckedRequest): void {
  if (req.resource !== undefined && req.resource !== `${issuerOrigin(ctx)}/mcp`) {
    throw new OAuthError('invalid_target', 'resource must be the /mcp address of this server', { uri: req.redirectUri, state: req.state });
  }
}

/**
 * `GET /v1/partner-console/oauth/consent?<authorization request>`: checks and stores the request,
 * then gives what the consent page shows: the app, who the token acts as, what it reads and
 * changes, and the access levels the person may give.
 */
export const getConsent: HandlerFn = async ({ ctx }) => {
  const session = sessionOf(ctx);
  const oauth = ctx.get(PARTNER_OAUTH);
  let req: CheckedRequest;
  try {
    req = await oauth.check(ctx.query);
    checkResource(ctx, req);
  } catch (err) {
    if (err instanceof OAuthError) return refusal(err, ctx);
    throw err;
  }
  const request = await oauth.storeRequest(req);
  const people = await ctx.get(PARTNERS).people(session.org.tenantId, [session.accountId]);
  const person = people.get(session.accountId);
  const areas = areasOf(ctx, session.permissions);
  return Response.json(
    {
      request,
      app: { clientId: req.client.clientId, name: req.client.name, redirectHost: new URL(req.redirectUri).host, registeredAt: req.client.createdAt.toISOString() },
      as: { personId: session.accountId, name: person?.name ?? null, email: person?.email ?? null, partner: { slug: session.org.slug, name: session.org.name }, operatorId: session.actorId === session.accountId ? null : session.actorId },
      ...areas,
      access: areas.changes.length > 0 ? ['read', 'write'] : ['read'],
    },
    { headers: NO_STORE },
  );
};

/**
 * `POST /v1/partner-console/oauth/consent/:id` `{ decision, access }`: the one decision of the person,
 * audited. Gives `{ redirect }`. An operator in a Log in as session may only deny: a token acts as the
 * person and outlives the session.
 */
export const decideConsent: HandlerFn = async ({ ctx, input }) => {
  const session = sessionOf(ctx);
  const body = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  if (body.decision !== 'allow' && body.decision !== 'deny') throw new HttpError(400, 'api.oauth.decision', 'decision must be allow or deny');
  if (body.decision === 'allow' && session.actorId !== session.accountId) throw partnerError(403, 'partners.twin.read_only', 'An app token acts as a person of the partner: an operator cannot allow one.');
  const access = body.access === 'write' ? 'write' : 'read';
  if (body.decision === 'allow' && access === 'write' && areasOf(ctx, session.permissions).changes.length === 0) {
    throw new HttpError(400, 'partners.api.write_not_held', 'You hold no leaf that changes data, so an app cannot get write access.');
  }
  const actor = { userId: session.actorId, tenantId: session.org.tenantId, via: 'session' as const };
  const scopes = access === 'write' ? [...PARTNER_SCOPES] : ['partner.read'];
  const decision: ConsentDecision = { requestId: ctx.params.id ?? '', decision: body.decision, personId: session.accountId, actor, issuer: issuerOrigin(ctx), scopes };
  try {
    const redirect = await ctx.get(PARTNER_OAUTH_APPS).decide(session.org, decision);
    return Response.json({ redirect }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'api.oauth.request.missing') throw new HttpError(404, err.code, err.message, { cause: err });
    if (err instanceof LaunchwrightError && err.code === 'api.oauth.request.decided') throw new HttpError(409, err.code, err.message, { cause: err });
    throw err;
  }
};

/** The paths of the routes above under the API version. */
export const OAUTH_ROUTES = { register: `${PARTNER_PREFIX}/oauth/register`, token: `${PARTNER_PREFIX}/oauth/token`, revoke: `${PARTNER_PREFIX}/oauth/revoke`, consent: `${PARTNER_PREFIX}/oauth/consent` } as const;

/** The session audience of the consent routes. */
export const CONSENT_AUDIENCE = PARTNER_KIND;
