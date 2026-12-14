// The OAuth 2.1 routes for MCP clients: discovery, registration, authorization and token.
import { type HandlerFn, HttpError, type RequestContext } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { rbacActor } from '../services/actor.mts';
import { apiSettings, charge } from '../services/endpoint.mts';
import { type AuthorizeRequest, type CheckedRequest, OAuthError, type OAuthService, redirectWith, type TokenRequest } from '../services/oauth.mts';
import { OAUTH } from '../tokens.mts';
import { originOf } from './docs.mts';

const NO_STORE = { 'cache-control': 'no-store', pragma: 'no-cache' };

/** The string fields of a handler input. Other values are left out. */
function strings(input: unknown): Record<string, string> {
  if (typeof input !== 'object' || input === null) return {};
  return Object.fromEntries(Object.entries(input).filter((e): e is [string, string] => typeof e[1] === 'string'));
}

const oauthBody = (err: OAuthError, status = 400): Response =>
  Response.json({ error: err.error, error_description: err.description }, { status, headers: NO_STORE });

/** RFC 8414 `/.well-known/oauth-authorization-server`. */
export function authorizationServerHandler(prefix: string): HandlerFn {
  return ({ ctx }) => {
    const base = `${originOf(ctx)}${prefix}`;
    return {
      issuer: originOf(ctx),
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      ...(apiSettings(ctx.container).oauth.metadataDocuments ? { client_id_metadata_document_supported: true } : {}),
      ...scopesSupported(ctx),
    };
  };
}

/** Config `api.oauth.scopes` in its order, else the leaves of the permission registry and the aliases, sorted. */
function scopesSupported(ctx: RequestContext): { scopes_supported?: string[] } {
  const offered = apiSettings(ctx.container).oauth.scopes;
  if (offered !== undefined) return { scopes_supported: offered };
  if (!ctx.container.has(PERMISSIONS)) return {};
  const aliases = Object.keys(apiSettings(ctx.container).scopes.aliases);
  return { scopes_supported: [...new Set([...ctx.get(PERMISSIONS).all(), ...aliases])].sort() };
}

/**
 * The OAuth service and the rules of one issuer. The module's own issuer reads `OAUTH` and config
 * `api.oauth`; a second issuer, such as the one of a console kind, gives its own.
 */
export interface OAuthIssuer {
  service(ctx: RequestContext): OAuthService;
  /** The `scope` of the register answer. Absent: none. */
  scopes?(ctx: RequestContext): readonly string[] | undefined;
  /** A rate or a `ratelimit` policy per client address of `POST /oauth/register` and `POST /oauth/token`. */
  rate?(ctx: RequestContext, route: 'register' | 'token'): string | undefined;
}

const moduleIssuer: OAuthIssuer = {
  service: (ctx) => ctx.get(OAUTH),
  scopes: (ctx) => apiSettings(ctx.container).oauth.scopes,
  rate: (ctx, route) => apiSettings(ctx.container).oauth.rateLimit[route],
};

/** Charges the rate of an OAuth route per client address, when the issuer sets one. */
async function limitOAuth(ctx: RequestContext, issuer: OAuthIssuer, route: 'register' | 'token'): Promise<void> {
  const spec = issuer.rate?.(ctx, route);
  if (spec !== undefined) await charge(ctx, spec, `oauth.${route}`);
}

/** RFC 9728 `/.well-known/oauth-protected-resource`: the MCP server is the resource. */
export function protectedResourceHandler(prefix: string): HandlerFn {
  return ({ ctx }) => ({
    resource: `${originOf(ctx)}${prefix}/mcp`,
    authorization_servers: [originOf(ctx)],
    bearer_methods_supported: ['header'],
    resource_name: apiSettings(ctx.container).title,
    ...scopesSupported(ctx),
  });
}

/** `POST /oauth/register` (RFC 7591) of one issuer. With its scopes, the answer has `scope`. */
export function registerHandlerOf(issuer: OAuthIssuer): HandlerFn {
  return async ({ ctx, input }) => {
    await limitOAuth(ctx, issuer, 'register');
    try {
      const client = await issuer.service(ctx).register((input ?? {}) as Record<string, unknown>);
      const offered = issuer.scopes?.(ctx);
      return Response.json(
        {
          client_id: client.clientId,
          client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
          client_name: client.name,
          redirect_uris: client.redirectUris,
          token_endpoint_auth_method: 'none',
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          ...(offered !== undefined ? { scope: offered.join(' ') } : {}),
        },
        { status: 201, headers: NO_STORE },
      );
    } catch (err) {
      if (err instanceof OAuthError) return oauthBody(err);
      throw err;
    }
  };
}

/** `POST /oauth/register` (RFC 7591). With config `api.oauth.scopes`, the answer has `scope`. */
export const registerHandler: HandlerFn = registerHandlerOf(moduleIssuer);

/** Checks the request. A fault the redirect may carry becomes a 302 to the client; any other is a 400. */
async function checked(ctx: RequestContext, q: AuthorizeRequest): Promise<CheckedRequest | Response> {
  try {
    return await ctx.get(OAUTH).check(q);
  } catch (err) {
    if (!(err instanceof OAuthError)) throw err;
    if (err.redirect === undefined) return oauthBody(err);
    const location = redirectWith(err.redirect.uri, { error: err.error, error_description: err.description, state: err.redirect.state, iss: originOf(ctx) });
    return new Response(null, { status: 302, headers: { location } });
  }
}

/**
 * `GET /oauth/authorize`. A valid request goes to `api.oauth.consentUrl` with the same query. A
 * request that accepts JSON, or any request without a consent page, gets the request summary for
 * a consent page to show.
 */
export const authorizeHandler: HandlerFn = async ({ ctx }) => {
  const req = await checked(ctx, ctx.query);
  if (req instanceof Response) return req;
  const cfg = apiSettings(ctx.container).oauth;
  // A stored request: the consent page gets only its id, and reads the rest from the server.
  const request = cfg.storedRequests ? await ctx.get(OAUTH).storeRequest(req) : undefined;
  const wantsJson = (ctx.req.headers.get('accept') ?? '').includes('application/json');
  if (cfg.consentUrl !== undefined && !wantsJson) {
    const target = new URL(cfg.consentUrl, ctx.url);
    if (request !== undefined) target.searchParams.set('request', request);
    else for (const [k, v] of Object.entries(ctx.query)) target.searchParams.set(k, v);
    return new Response(null, { status: 302, headers: { location: target.toString() } });
  }
  return {
    ...(request !== undefined ? { request } : {}),
    client: { client_id: req.client.clientId, name: req.client.name },
    redirect_uri: req.redirectUri,
    scopes: req.scopes ?? null,
    state: req.state ?? null,
  };
};

/** The answer of a decision: a 303 for a form post, else `{ redirect }`. */
function decided(ctx: RequestContext, redirect: string): Response {
  const form = (ctx.req.headers.get('content-type') ?? '').startsWith('application/x-www-form-urlencoded');
  if (form) return new Response(null, { status: 303, headers: { location: redirect } });
  return Response.json({ redirect }, { headers: NO_STORE });
}

/** `GET /oauth/requests/:id`: the stored request for the consent page. 404 when it is unknown, expired or decided. */
export const requestHandler: HandlerFn = async ({ ctx }) => {
  rbacActor(ctx);
  const found = await ctx.get(OAUTH).storedRequest(ctx.params.id ?? '');
  if (found === undefined) throw new HttpError(404, 'api.oauth.request.missing', 'The authorization request is unknown, expired or decided');
  return Response.json(found, { headers: NO_STORE });
};

/** `POST /oauth/requests/:id`: the decision (`allow` or `deny`) of the signed-in user, once. */
export const decideHandler: HandlerFn = async ({ ctx, input }) => {
  const actor = rbacActor(ctx);
  const decision = strings(input).decision;
  if (decision !== 'allow' && decision !== 'deny') throw new HttpError(400, 'api.oauth.decision', 'decision must be allow or deny');
  try {
    return decided(ctx, await ctx.get(OAUTH).decide(actor, ctx.params.id ?? '', decision, originOf(ctx)));
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'api.oauth.request.missing') throw new HttpError(404, err.code, err.message, { cause: err });
    if (err instanceof LaunchwrightError && err.code === 'api.oauth.request.decided') throw new HttpError(409, err.code, err.message, { cause: err });
    throw err;
  }
};

/** `GET /oauth/grants`: the connected apps of the signed-in user. */
export const grantsHandler: HandlerFn = async ({ ctx }) => {
  const actor = rbacActor(ctx);
  return { grants: await ctx.get(OAUTH).grants(actor.tenantId, actor.userId) };
};

/** `DELETE /oauth/grants/:id`: the signed-in user ends a grant and its tokens. */
export const revokeGrantHandler: HandlerFn = async ({ ctx }) => {
  const actor = rbacActor(ctx);
  if (!(await ctx.get(OAUTH).revokeGrant(actor.tenantId, actor.userId, ctx.params.id ?? '', 'user'))) {
    throw new HttpError(404, 'api.oauth.grant.missing', 'No such connected app');
  }
  return null;
};

/**
 * `POST /oauth/authorize`: the signed-in user decides (`decision` = `allow` or `deny`). A form
 * post gets a 303 to the client; a JSON post gets `{ redirect }`.
 */
export const approveHandler: HandlerFn = async ({ ctx, input }) => {
  const actor = rbacActor(ctx);
  const body = strings(input);
  const req = await checked(ctx, body);
  if (req instanceof Response) return req;
  const oauth = ctx.get(OAUTH);
  let redirect: string;
  if (body.decision === 'allow') redirect = await oauth.approve(actor, req, originOf(ctx));
  else if (body.decision === 'deny') redirect = oauth.deny(req, originOf(ctx));
  else throw new HttpError(400, 'api.oauth.decision', 'decision must be allow or deny');
  return decided(ctx, redirect);
};

/** `POST /oauth/token` of one issuer: form or JSON body. */
export function tokenHandlerOf(issuer: OAuthIssuer): HandlerFn {
  return async ({ ctx, input }) => {
    await limitOAuth(ctx, issuer, 'token');
    try {
      const tokens = await issuer.service(ctx).token(strings(input) as TokenRequest);
      return Response.json(tokens, { headers: NO_STORE });
    } catch (err) {
      if (err instanceof OAuthError) return oauthBody(err);
      throw err;
    }
  };
}

/** `POST /oauth/token`: form or JSON body. */
export const tokenHandler: HandlerFn = tokenHandlerOf(moduleIssuer);
