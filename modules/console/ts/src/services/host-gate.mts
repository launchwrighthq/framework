// The host rule of the console kinds. With a kind host set, the kind routes answer only on that
// host, and that host answers nothing else. `/mcp` and the OAuth metadata answer on every console
// host. This is no access boundary: the session cookie of the kind and the OAuth token are.
import { HttpError, type Middleware, type RequestContext } from '@launchwrighthq/http';
import { type ConsoleKindDef, type ConsoleKinds, sameHost } from './console-kinds.mts';

/** The MCP server path, answered on each console host. */
export const MCP_PATH = '/mcp';

/** The OAuth metadata documents, also asked at the path-suffixed form of the `/mcp` resource (RFC 9728 section 3.1). */
export const OAUTH_METADATA_PATHS: ReadonlySet<string> = new Set([
  '/.well-known/oauth-protected-resource',
  `/.well-known/oauth-protected-resource${MCP_PATH}`,
  '/.well-known/oauth-authorization-server',
]);

/** True for `/mcp` and the OAuth metadata paths. */
export const isEdgePath = (path: string): boolean => path === MCP_PATH || OAUTH_METADATA_PATHS.has(path);

/** True when `path` is under the kind routes: the kind prefix, after one optional version segment such as `/v1`. */
export function underKind(path: string, def: Pick<ConsoleKindDef, 'prefix'>): boolean {
  const at = path.indexOf(def.prefix);
  if (at < 0) return false;
  const head = path.slice(0, at);
  if (head !== '' && !/^\/[^/]+$/.test(head)) return false;
  const rest = path.slice(at + def.prefix.length);
  return rest === '' || rest.startsWith('/');
}

/** True when `path` is one of `paths`: an entry that ends in `/` is a prefix, any other entry one path. */
function listed(path: string, paths: readonly string[]): boolean {
  return paths.some((p) => (p.endsWith('/') ? path.startsWith(p) || path === p.slice(0, -1) : path === p));
}

const notFound = (): HttpError => new HttpError(404, 'http.not_found', 'Not found');

/** True when a page route or no route matched: a document or a file of the bundle, which the host rule does not govern. */
const servesBundle = (ctx: RequestContext): boolean => ctx.route === undefined || ctx.route.kind === 'page';

/** The verdict of the host rule for one request: true lets it pass. */
export function hostAllows(kinds: readonly ConsoleKindDef[], operatorHost: string | undefined, path: string, host: string): boolean {
  const hosts = [...(operatorHost !== undefined ? [operatorHost] : []), ...kinds.flatMap((k) => (k.host !== undefined ? [k.host] : []))];
  if (isEdgePath(path)) return hosts.length === 0 || hosts.some((h) => sameHost(host, h));
  for (const def of kinds) {
    if (def.host === undefined) continue;
    const onHost = sameHost(host, def.host);
    if (underKind(path, def)) return onHost;
    if (onHost) return listed(path, def.paths ?? []);
  }
  return true;
}

/**
 * The middleware of the host rule. `consoleProvider` adds it to `HTTP_MIDDLEWARE`. It reads the
 * kinds at each request, so a kind that a module registers after the console provider counts.
 * A refusal answers 404, as if the route did not exist.
 */
export function consoleHostGate(kinds: ConsoleKinds): Middleware {
  return async (ctx, next) => {
    const list = kinds.list();
    if (list.length === 0 && kinds.operatorHost === undefined) return next();
    const path = ctx.url.pathname;
    const onKindHost = list.some((k) => k.host !== undefined && sameHost(ctx.host ?? ctx.url.host, k.host));
    if (onKindHost && !list.some((k) => underKind(path, k)) && !isEdgePath(path) && servesBundle(ctx)) return next();
    if (!hostAllows(list, kinds.operatorHost, path, ctx.host ?? ctx.url.host)) throw notFound();
    return next();
  };
}
