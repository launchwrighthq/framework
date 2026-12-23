// The API catalogue: one entry per endpoint route of the route tables.
import type { Method, RouteEntry, RouteTable } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type Endpoint, isEndpoint } from './endpoint.mts';

/** One endpoint route. */
export interface CatalogueEntry {
  /** The route id, else `<METHOD> <path>`. */
  readonly id: string;
  readonly method: Method;
  /** The full path, for example `/v1/notes/:id/publish`. */
  readonly path: string;
  /** The API version, or undefined for a route outside `r.api()`. */
  readonly version?: string;
  /** The MCP tool name and the operation id. Unique in the catalogue. */
  readonly tool: string;
  /** The path parameter names. */
  readonly params: readonly string[];
  readonly route: RouteEntry;
  readonly endpoint: Endpoint;
}

export interface Catalogue {
  readonly entries: readonly CatalogueEntry[];
  /** The versions with at least one entry, sorted. */
  readonly versions: readonly string[];
  /** The entries of one version. */
  of(version: string): CatalogueEntry[];
  /** The entry of an MCP tool name or an operation id. */
  tool(name: string): CatalogueEntry | undefined;
}

/** The path parameter names of a path: `/v1/a/:id/b/:other` gives `id`, `other`. */
export function pathParams(path: string): string[] {
  return [...path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => m[1] as string);
}

/** The path segments after the version. A route without a version segment starts after `versionBase`; one outside a version starts at the root. */
export function resourceSegments(entry: Pick<CatalogueEntry, 'path' | 'version' | 'route'>): string[] {
  const base = entry.route.versionBase;
  const parts = (base === undefined ? entry.path : entry.path.slice(base.length)).split('/').filter((p) => p !== '');
  const at = base !== undefined || entry.version === undefined ? -1 : parts.indexOf(entry.version);
  return parts.slice(at + 1);
}

/** The default tool name: the route id, else the method and the path, in `[a-z0-9_]`. */
function toolName(route: RouteEntry, endpoint: Endpoint): string {
  if (endpoint.mcp !== false && endpoint.mcp.name !== undefined) return endpoint.mcp.name;
  const base = route.id ?? `${route.method.toLowerCase()} ${route.path}`;
  return base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Collects every endpoint route of the tables. A route whose handler is not an `endpoint()` is
 * left out. Two entries with the same tool name throw `api.catalogue.duplicate`. An upload endpoint
 * on GET or DELETE throws `api.catalogue.upload`.
 */
export function buildCatalogue(tables: readonly RouteTable[]): Catalogue {
  const entries: CatalogueEntry[] = [];
  const tools = new Map<string, CatalogueEntry>();
  for (const route of tables.flatMap((t) => t.routes)) {
    if (route.kind !== 'handler' || !isEndpoint(route.handler)) continue;
    const endpoint = route.handler;
    if (endpoint.upload !== undefined && (route.method === 'GET' || route.method === 'DELETE')) {
      throw new LaunchwrightError('api.catalogue.upload', `Route ${route.method} ${route.path} has an upload endpoint. Use POST, PUT or PATCH.`, { context: { method: route.method, path: route.path } });
    }
    const entry: CatalogueEntry = {
      id: route.id ?? `${route.method} ${route.path}`,
      method: route.method,
      path: route.path,
      ...(route.version !== undefined ? { version: route.version } : {}),
      tool: toolName(route, endpoint),
      params: pathParams(route.path),
      route,
      endpoint,
    };
    const other = tools.get(entry.tool);
    if (other !== undefined) {
      throw new LaunchwrightError(
        'api.catalogue.duplicate',
        `Routes ${other.method} ${other.path} and ${entry.method} ${entry.path} have the same tool name "${entry.tool}". Give one a route id or mcp.name.`,
        { context: { tool: entry.tool } },
      );
    }
    tools.set(entry.tool, entry);
    entries.push(entry);
  }
  const versions = [...new Set(entries.flatMap((e) => (e.version === undefined ? [] : [e.version])))].sort();
  return {
    entries,
    versions,
    of: (version) => entries.filter((e) => e.version === version),
    tool: (name) => tools.get(name),
  };
}
