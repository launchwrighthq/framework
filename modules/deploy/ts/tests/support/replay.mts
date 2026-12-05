import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FetchLike, ServerSpec } from '../../src/index.mts';

/** One request a driver sends and the answer the provider gave. */
export interface Exchange {
  request: { method: string; url: string; headers?: Record<string, string>; body?: string };
  response: { status: number; headers?: Record<string, string>; json?: unknown; body?: string };
}

/**
 * A recorded provider fixture: the driver config and the exchanges of each scenario, in order.
 * A header value `*` in a request means the header must be present with any value.
 */
export interface HttpFixture {
  provider: string;
  /** Where the request and the answer shapes come from. */
  source: string;
  config: Record<string, unknown>;
  spec?: ServerSpec;
  existing?: string;
  missing?: string;
  scenarios: Record<string, Exchange[]>;
}

export function loadFixture(kind: 'server' | 'target', name: string): HttpFixture {
  return JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'fixtures', 'replay', kind, `${name}.json`), 'utf8')) as HttpFixture;
}

function answer(ex: Exchange): Response {
  const r = ex.response;
  const body = r.json !== undefined ? JSON.stringify(r.json) : (r.body ?? '');
  const type: Record<string, string> = r.json !== undefined ? { 'content-type': 'application/json' } : {};
  return new Response(body === '' || r.status === 204 ? null : body, { status: r.status, headers: { ...type, ...r.headers } });
}

function check(provider: string, ex: Exchange, url: string, init: Parameters<FetchLike>[1]): void {
  if (init.method !== ex.request.method) throw new Error(`replay ${provider}: method ${init.method}, fixture ${ex.request.method}`);
  if (url !== ex.request.url) throw new Error(`replay ${provider}: URL ${url}, fixture ${ex.request.url}`);
  const headers = Object.fromEntries(Object.entries(init.headers).map(([k, v]) => [k.toLowerCase(), v]));
  for (const [k, v] of Object.entries(ex.request.headers ?? {})) {
    const got = headers[k.toLowerCase()];
    if (v === '*' ? !got : got !== v) throw new Error(`replay ${provider}: header ${k} does not match the fixture`);
  }
  if (ex.request.body !== undefined && init.body !== ex.request.body) throw new Error(`replay ${provider}: the body does not match the fixture: ${init.body}`);
}

/**
 * A fetch that replays one scenario of a fixture in order. It checks the method, the URL, the
 * listed headers and the body of each request, and never opens a socket.
 */
export function replay(fixture: HttpFixture, scenario: string): { fetch: FetchLike; use(s: string): void; remaining(): number } {
  let exchanges: Exchange[] = [];
  let next = 0;
  const use = (s: string): void => {
    const list = fixture.scenarios[s];
    if (!list) throw new Error(`replay: fixture ${fixture.provider} has no scenario ${s}`);
    exchanges = list;
    next = 0;
  };
  use(scenario);
  const fetch: FetchLike = async (url, init) => {
    const ex = exchanges[next];
    if (!ex) throw new Error(`replay: ${fixture.provider} sent request ${next + 1} (${init.method} ${url}), the scenario has ${exchanges.length}`);
    next += 1;
    check(fixture.provider, ex, url, init);
    return answer(ex);
  };
  return { fetch, use, remaining: () => exchanges.length - next };
}

/** A fetch that answers every request of a scenario by method and URL, any number of times. */
export function routes(fixture: HttpFixture, scenario: string): FetchLike {
  const list = fixture.scenarios[scenario];
  if (!list) throw new Error(`routes: fixture ${fixture.provider} has no scenario ${scenario}`);
  return async (url, init) => {
    const ex = list.find((e) => e.request.method === init.method && e.request.url === url);
    if (!ex) throw new Error(`routes ${fixture.provider}: no exchange for ${init.method} ${url}`);
    check(fixture.provider, ex, url, init);
    return answer(ex);
  };
}
