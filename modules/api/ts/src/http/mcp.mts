// `POST /mcp`: the MCP server. A bearer API key or an OAuth access token authenticates the caller.
import { bindRequestTenant } from '@launchwrighthq/db';
import { type HandlerFn, HttpError, type RequestContext } from '@launchwrighthq/http';
import { APP, type Stamp } from '@launchwrighthq/kernel';
import { requestTenant } from '@launchwrighthq/rbac';
import type { ApiActor } from '../services/actor.mts';
import type { CatalogueEntry } from '../services/catalogue.mts';
import { apiSettings } from '../services/endpoint.mts';
import { checkBadBearer, countBadBearer } from '../services/bearer.mts';
import { errorResponse, errorsMapped } from '../services/errors.mts';
import { bearerOf, keyActor } from '../services/keys.mts';
import { McpServer } from '../services/mcp.mts';
import { API_KEYS, OAUTH } from '../tokens.mts';
import { originOf } from './docs.mts';

/** The caller of an MCP request, with `via: 'mcp'`. 401 with the protected resource metadata link otherwise. */
async function mcpActor(ctx: RequestContext, prefix: string): Promise<ApiActor> {
  const bearer = bearerOf(ctx.req);
  const badBearer = apiSettings(ctx.container).badBearer;
  let actor: ApiActor | undefined;
  if (bearer !== undefined) await checkBadBearer(ctx, badBearer);
  const keys = ctx.get(API_KEYS);
  if (bearer !== undefined && keys.format.owns(bearer)) {
    const record = await keys.verify(bearer, requestTenant(ctx));
    if (record !== undefined) actor = keyActor(record, 'mcp', apiSettings(ctx.container).scopes.aliases);
  } else if (bearer !== undefined) {
    actor = await ctx.get(OAUTH).verifyAccessToken(bearer, requestTenant(ctx));
  }
  if (actor === undefined && bearer !== undefined) await countBadBearer(ctx, badBearer);
  if (actor === undefined) {
    const metadata = `${originOf(ctx)}${prefix}/.well-known/oauth-protected-resource`;
    throw new HttpError(401, bearer === undefined ? 'api.auth.required' : 'api.token.invalid', 'Send an API key or an OAuth access token', {
      headers: { 'www-authenticate': `Bearer resource_metadata="${metadata}"${bearer === undefined ? '' : ', error="invalid_token"'}` },
    });
  }
  return actor;
}

export function mcpHandler(entries: readonly CatalogueEntry[], prefix: string): HandlerFn {
  return async ({ ctx }) => {
    let actor: ApiActor;
    try {
      actor = await mcpActor(ctx, prefix);
    } catch (err) {
      const cfg = apiSettings(ctx.container);
      if (err instanceof HttpError && errorsMapped(cfg)) return errorResponse(cfg, err, ctx.route);
      throw err;
    }
    ctx.actor = actor;
    bindRequestTenant(ctx.container, actor.tenantId);
    const cfg = apiSettings(ctx.container);
    const app = ctx.get(APP);
    const log = app.log.child({ module: 'api' });
    const version = cfg.mcp.serverVersion ?? app.config.section<Stamp>('stamp').version;
    const server = new McpServer(ctx, entries, { name: cfg.mcp.name, title: cfg.title, version, ...(cfg.mcp.instructions !== undefined ? { instructions: cfg.mcp.instructions } : {}) }, log);
    const answer = await server.answer(await ctx.req.clone().text());
    if (answer.body === undefined) return new Response(null, { status: answer.status });
    return Response.json(answer.body, { status: answer.status });
  };
}

/** `GET /mcp`: this server sends no event stream. */
export const mcpGetHandler: HandlerFn = () => new Response(null, { status: 405, headers: { allow: 'POST' } });
