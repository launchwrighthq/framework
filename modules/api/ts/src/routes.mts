// The routes of the `api` module. Config `api.routes` moves the prefix, and turns off, replaces or
// limits a route by id.
import { applyRouteConfig, type Handler, type HandlerFn, moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import type { Container } from '@launchwrighthq/kernel';
import { endpointDocsHandler, llmsHandler, openApiHandler, versionDocsHandler } from './http/docs.mts';
import { mcpGetHandler, mcpHandler } from './http/mcp.mts';
import {
  approveHandler,
  authorizationServerHandler,
  authorizeHandler,
  decideHandler,
  grantsHandler,
  protectedResourceHandler,
  registerHandler,
  requestHandler,
  revokeGrantHandler,
  tokenHandler,
} from './http/oauth.mts';
import type { Catalogue } from './services/catalogue.mts';
import { apiSettings } from './services/endpoint.mts';
import { type McpHost, mcpEntries } from './services/mcp.mts';
import { MCP_HOSTS } from './tokens.mts';

/** The handler of the first host of `MCP_HOSTS` that matches the request, else `own`. */
function byHost(part: 'mcp' | 'authorizationServer' | 'protectedResource', own: HandlerFn): HandlerFn {
  return (args) => {
    const hosts: readonly McpHost[] = args.ctx.container.has(MCP_HOSTS) ? args.ctx.get(MCP_HOSTS) : [];
    const host = hosts.find((h) => h.matches(args.ctx));
    return (host === undefined ? own : host[part])(args);
  };
}

/**
 * The routes that the catalogue drives: OpenAPI, Markdown docs, `llms.txt`, the MCP server and
 * OAuth for MCP clients. Ids: `openapi`, `docs`, `docs.endpoint`, `llms`, `mcp`, `mcp.stream`,
 * `oauth.metadata`, `oauth.resource`, `oauth.resource.mcp`, `oauth.register`, `oauth.authorize`,
 * `oauth.approve`, `oauth.token`. `MCP_HOSTS` answers `/mcp` and the metadata documents of its
 * own host. With `api.oauth.storedRequests`: `oauth.request`, `oauth.decide`. With
 * `api.oauth.grants.enabled`: `oauth.grants`, `oauth.grants.revoke`. Throws `api.mcp.input` for an
 * MCP endpoint whose input is not an object.
 */
export function apiRoutes(app: Container, catalogue: Catalogue): ModuleRouteTable {
  const cfg = apiSettings(app);
  const prefix = cfg.routes.prefix ?? '';
  const tools = mcpEntries(catalogue);
  const table = moduleRoutes('api', (r) => {
    r.group({ name: 'api', csrf: false }, (g) => {
      g.get('/openapi/:file', openApiHandler(catalogue), { id: 'openapi' });
      g.get('/docs/:file', versionDocsHandler(catalogue, prefix), { id: 'docs' });
      g.get('/docs/:version/:file', endpointDocsHandler(catalogue), { id: 'docs.endpoint' });
      g.get('/llms.txt', llmsHandler(catalogue, prefix), { id: 'llms' });
      g.post('/mcp', byHost('mcp', mcpHandler(tools, prefix)), { id: 'mcp', body: 'raw' });
      g.get('/mcp', mcpGetHandler, { id: 'mcp.stream' });
      g.get('/.well-known/oauth-authorization-server', byHost('authorizationServer', authorizationServerHandler(prefix)), { id: 'oauth.metadata' });
      const resource = byHost('protectedResource', protectedResourceHandler(prefix));
      g.get('/.well-known/oauth-protected-resource', resource, { id: 'oauth.resource' });
      g.get('/.well-known/oauth-protected-resource/mcp', resource, { id: 'oauth.resource.mcp' });
      g.post('/oauth/register', registerHandler, { id: 'oauth.register' });
      g.get('/oauth/authorize', authorizeHandler, { id: 'oauth.authorize' });
      g.post('/oauth/token', tokenHandler, { id: 'oauth.token' });
    });
    // The consent post comes from a signed-in browser, so it keeps the CSRF check.
    r.group({ name: 'api.consent', ...(cfg.oauth.consentAuth !== undefined ? { auth: cfg.oauth.consentAuth } : {}) }, (g) => {
      g.post('/oauth/authorize', approveHandler, { id: 'oauth.approve' });
      if (cfg.oauth.storedRequests) {
        g.get('/oauth/requests/:id', requestHandler, { id: 'oauth.request' });
        g.post('/oauth/requests/:id', decideHandler, { id: 'oauth.decide' });
      }
      if (cfg.oauth.grants.enabled) {
        g.get('/oauth/grants', grantsHandler, { id: 'oauth.grants' });
        g.delete('/oauth/grants/:id', revokeGrantHandler, { id: 'oauth.grants.revoke' });
      }
    });
  });
  return applyRouteConfig(table, {
    ...(cfg.routes.options !== undefined ? { options: cfg.routes.options } : {}),
    ...(cfg.routes.prefix !== undefined ? { prefix: cfg.routes.prefix } : {}),
    ...(cfg.routes.disable !== undefined ? { disable: cfg.routes.disable } : {}),
    ...(cfg.routes.replace !== undefined ? { replace: cfg.routes.replace as Record<string, Handler> } : {}),
  });
}
