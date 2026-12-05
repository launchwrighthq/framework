// A recorded Caddy admin API for the caddy-tailscale driver. It answers from caddy/admin.json, keeps
// the routes of one server in memory, and never opens a socket.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface Recorded {
  admin: string;
  server: string;
  responses: Record<string, { status: number; body: unknown }>;
}

export const CADDY = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'fixtures', 'caddy', 'admin.json'), 'utf8')) as Recorded;

export interface CaddyCall {
  method: string;
  path: string;
  body?: unknown;
}

/** A route as the driver sends it. */
export interface CaddyRoute {
  '@id': string;
  match: Array<{ host: string[] }>;
  handle: Array<{ handler: string; upstreams: Array<{ dial: string }> }>;
  terminal?: boolean;
}

/**
 * A fetch that acts as the Caddy admin API. `routes` is the route list of `CADDY.server`.
 * `mode: 'offline'` rejects every call like a network failure. Node fetch sends
 * `Sec-Fetch-Mode: cors`, so Caddy refuses a call whose Origin is not the admin origin (HTTP 403).
 */
export function recordedCaddy(opts: { routes?: CaddyRoute[]; mode?: 'offline' } = {}): {
  fetch: typeof fetch;
  calls: CaddyCall[];
  routes: CaddyRoute[];
} {
  const routes: CaddyRoute[] = opts.routes ?? [];
  const calls: CaddyCall[] = [];
  const answer = (name: string, vars: Record<string, string> = {}): Response => {
    const r = CADDY.responses[name];
    if (!r) throw new Error(`caddy fixture has no response "${name}"`);
    let text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    for (const [k, v] of Object.entries(vars)) text = text.split(`{${k}}`).join(v);
    return new Response(text === '' ? null : text, { status: r.status, headers: text === '' ? {} : { 'content-type': 'application/json' } });
  };
  const f = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (url.origin !== new URL(CADDY.admin).origin) throw new Error(`no recorded answer for ${url.toString()}`);
    const method = init?.method ?? 'GET';
    const path = decodeURIComponent(url.pathname);
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    calls.push({ method, path, ...(body === undefined ? {} : { body }) });
    if (opts.mode === 'offline') throw new TypeError('fetch failed');
    const origin = (init?.headers as Record<string, string> | undefined)?.['origin'] ?? '';
    if (origin !== new URL(CADDY.admin).origin) return answer('originRefused', { origin });
    const del = /^\/id\/(.+)$/.exec(path);
    if (method === 'DELETE' && del?.[1] !== undefined) {
      const id = del[1];
      const i = routes.findIndex((r) => r['@id'] === id);
      if (i < 0) return answer('deleteUnknown', { id });
      routes.splice(i, 1);
      return answer('delete');
    }
    const put = /^\/config\/apps\/http\/servers\/([^/]+)\/routes\/0$/.exec(path);
    if (method === 'PUT' && put?.[1] !== undefined) {
      if (put[1] !== CADDY.server) return answer('putUnknownServer', { server: put[1] });
      const route = body as CaddyRoute;
      if (routes.some((r) => r['@id'] === route['@id'])) return answer('putDuplicate', { id: route['@id'] });
      routes.unshift(route);
      return answer('put');
    }
    throw new Error(`no recorded answer for ${method} ${path}`);
  };
  return { fetch: f as typeof fetch, calls, routes };
}
