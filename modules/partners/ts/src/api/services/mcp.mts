// The MCP server and the OAuth metadata of the partner host. `/mcp` takes an OAuth token of the
// partner issuer first, then a partner API key. The tools are the catalogue entries that the
// caller may call; a hidden tool is the same unknown tool as a missing one.
import { apiSettings, bearerOf, checkBadBearer, countBadBearer, type McpHost, type McpPrompt, type McpResource, McpServer } from '@launchwrighthq/api';
import { sameHost } from '@launchwrighthq/console';
import { type HandlerFn, HttpError, type RequestContext } from '@launchwrighthq/http';
import { APP, type Stamp } from '@launchwrighthq/kernel';
import { PARTNER_PREFIX } from '../../partner/services/kind.mts';
import { PARTNER_SCOPES } from '../../services/oauth-apps.mts';
import { PARTNER_API, PARTNER_MCP_PROMPTS } from '../tokens.mts';
import type { PartnerApi } from './build.mts';
import type { PartnerApiEntry } from './catalogue.mts';
import { admits, enter, keyCaller, type PartnerCaller, tokenCaller } from './door.mts';
import { REFERENCE_TITLE, referenceMarkdown, referenceOpenApi } from './reference.mts';

/** The paths of the OAuth routes of the partner issuer, under the partner console prefix. */
export const PARTNER_OAUTH_PATHS = { register: `/v1${PARTNER_PREFIX}/oauth/register`, token: `/v1${PARTNER_PREFIX}/oauth/token`, revoke: `/v1${PARTNER_PREFIX}/oauth/revoke`, consent: '/oauth/authorize' } as const;

/** The refusal code of a partner whose API switch is off. */
const API_OFF = 'partners.api.off';

/** The caller of a bearer: a token, then a key. Undefined when neither knows it. A partner that is off: 403; its API switch off: 401 `partners.api.off`. */
async function mcpCaller(ctx: RequestContext, bearer: string): Promise<PartnerCaller | undefined> {
  try {
    return (await tokenCaller(ctx, bearer)) ?? (await keyCaller(ctx, bearer, 'mcp'));
  } catch (err) {
    if (err instanceof HttpError && err.status === 401 && err.code !== API_OFF) return undefined;
    throw err;
  }
}

function resourcesFor(api: PartnerApi, origin: string, keep: (e: PartnerApiEntry) => boolean): McpResource[] {
  return [
    { uri: 'partner-api://reference', name: 'reference', title: `${REFERENCE_TITLE} reference`, mimeType: 'text/markdown', read: () => referenceMarkdown(api, origin, keep) },
    { uri: 'partner-api://openapi.json', name: 'openapi', title: `${REFERENCE_TITLE} OpenAPI`, mimeType: 'application/json', read: () => JSON.stringify(referenceOpenApi(api, origin, keep)) },
  ];
}

const instructions = (caller: PartnerCaller): string =>
  [
    `You act for the partner ${caller.partner.name} (${caller.partner.slug}) with ${caller.access === 'write' ? 'read and write' : 'read'} access.`,
    'Read the resource partner-api://reference for the routes, the limits and the errors.',
    caller.access === 'write' ? 'Before a change that a tool marks with confirm, ask the person and pass confirm: true only after a yes.' : '',
  ]
    .filter(Boolean)
    .join(' ');

function mcpHandler(origin: string): HandlerFn {
  return async ({ ctx }) => {
    const bearer = bearerOf(ctx.req);
    const badBearer = apiSettings(ctx.container).badBearer;
    if (bearer !== undefined) await checkBadBearer(ctx, badBearer);
    const caller = bearer === undefined ? undefined : await mcpCaller(ctx, bearer);
    if (caller === undefined) {
      if (bearer !== undefined) await countBadBearer(ctx, badBearer);
      const metadata = `${origin}/.well-known/oauth-protected-resource`;
      throw new HttpError(401, bearer === undefined ? 'api.auth.required' : 'api.token.invalid', 'Send an OAuth access token or a partner API key', {
        headers: { 'www-authenticate': `Bearer resource_metadata="${metadata}"${bearer === undefined ? '' : ', error="invalid_token"'}` },
      });
    }
    enter(ctx, caller);
    const api = ctx.get(PARTNER_API);
    const keep = (e: PartnerApiEntry): boolean => admits(caller, e);
    const visibleTool = (tool: string): boolean => api.entryOf(tool) !== undefined && keep(api.entryOf(tool) as PartnerApiEntry);
    const prompts: McpPrompt[] = ctx.get(PARTNER_MCP_PROMPTS).list().filter((p) => p.tools.every(visibleTool));
    const app = ctx.get(APP);
    const cfg = apiSettings(ctx.container);
    const info = { name: `${cfg.mcp.name}-partner`, title: REFERENCE_TITLE, version: cfg.mcp.serverVersion ?? app.config.section<Stamp>('stamp').version, instructions: instructions(caller) };
    const server = new McpServer(ctx, api.catalogue.entries, info, app.log.child({ module: 'partners' }), {
      filter: (entry) => visibleTool(entry.tool),
      resources: resourcesFor(api, origin, keep),
      prompts,
    });
    const answer = await server.answer(await ctx.req.clone().text());
    if (answer.body === undefined) return new Response(null, { status: answer.status });
    return Response.json(answer.body, { status: answer.status });
  };
}

/** `/mcp` and the OAuth metadata of the partner host. `partnerApiProvider` adds it to `MCP_HOSTS` when `partners.host` is set. */
export function partnerMcpHost(host: string): McpHost {
  const origin = `https://${host}`;
  const scopes = [...PARTNER_SCOPES];
  return {
    name: 'partner',
    matches: (ctx) => sameHost(ctx.host ?? ctx.url.host, host),
    mcp: mcpHandler(origin),
    authorizationServer: () => ({
      issuer: origin,
      authorization_endpoint: `${origin}${PARTNER_OAUTH_PATHS.consent}`,
      token_endpoint: `${origin}${PARTNER_OAUTH_PATHS.token}`,
      registration_endpoint: `${origin}${PARTNER_OAUTH_PATHS.register}`,
      revocation_endpoint: `${origin}${PARTNER_OAUTH_PATHS.revoke}`,
      revocation_endpoint_auth_methods_supported: ['none'],
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      scopes_supported: scopes,
    }),
    protectedResource: () => ({ resource: `${origin}/mcp`, authorization_servers: [origin], bearer_methods_supported: ['header'], resource_name: REFERENCE_TITLE, scopes_supported: scopes }),
  };
}
