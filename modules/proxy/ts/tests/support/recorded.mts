// Recorded HTTP answers for the proxy tests. The Python tests read the same fixture files.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ApiFetch, ProbeFetch } from '../../src/index.mts';

/** The fixtures/ folder of the module. */
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'fixtures');

export function fixture<T = any>(...parts: string[]): T {
  return JSON.parse(readFileSync(join(FIXTURES, ...parts), 'utf8')) as T;
}

export const CASES = fixture('cases', 'shared.json');
export const CONTRACT_CASES = fixture<{ cases: Array<{ name: string }> }>('contract', 'proxy.cases.json');
export const GATEWAY = fixture('routes', 'gateway.json');

export interface Answer {
  status: number;
  body?: unknown;
  text?: string;
}

export interface Route extends Answer {
  method: string;
  url: string;
}

export interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: unknown;
}

function key(method: string, url: string): string {
  const u = new URL(url);
  const query = [...u.searchParams.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${method} ${u.origin}${u.pathname} ${JSON.stringify(query)}`;
}

export function respond(a: Answer): Response {
  const text = a.text ?? (a.body === undefined ? '' : JSON.stringify(a.body));
  return new Response(text, { status: a.status, headers: { 'content-type': a.text !== undefined ? 'text/html' : 'application/json' } });
}

/**
 * A `fetch` that answers from recorded routes. The query order does not matter. A request
 * without a route throws, as a network failure would. `override` replaces answers by URL.
 */
export function recorded(routes: Route[]): { fetch: ApiFetch; calls: Call[]; override: (method: string, url: string, a: Answer) => void } {
  const table = new Map(routes.map((r) => [key(r.method, r.url), r as Answer]));
  const calls: Call[] = [];
  const fetch: ApiFetch = async (url, init) => {
    const method = init.method ?? 'GET';
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    calls.push({ method, url, headers, ...(body !== undefined ? { body } : {}) });
    const answer = table.get(key(method, url));
    if (!answer) throw new TypeError(`fetch failed: no recorded route for ${method} ${url}`);
    return respond(answer);
  };
  return { fetch, calls, override: (method, url, a) => void table.set(key(method, url), a) };
}

/** The probe answer of the ipify target: the exit of the proxy, or the gateway exit. */
export const recordedProbe: ProbeFetch = async (url, proxy) => {
  if (url !== GATEWAY.probe.url) throw new TypeError(`fetch failed: no recorded probe for ${url}`);
  return respond({ status: 200, body: { ip: proxy.exitIp ?? GATEWAY.probe.gatewayExit } });
};
