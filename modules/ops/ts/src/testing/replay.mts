// Replays recorded supplier answers to a probe, so a test sends no request to a supplier.
import { readFileSync } from 'node:fs';
import type { FetchLike } from '../services/http.mts';

/** One request a driver sends and the answer the supplier gave. */
export interface Exchange {
  request: { method: string; url: string; headers?: Record<string, string>; body?: string };
  response: { status: number; headers?: Record<string, string>; json?: unknown; body?: string };
}

/**
 * A recorded supplier fixture: the driver config and the exchanges of each scenario, in order.
 * A header value `*` in a request means the header must be present with any value.
 */
export interface HttpFixture {
  supplier: string;
  /** Where the request and the answer shapes come from. */
  source: string;
  config: Record<string, unknown>;
  /** The clock of a driver that signs a request or reads a date window, as an ISO time. */
  now?: string;
  scenarios: Record<string, Exchange[]>;
  expected?: Record<string, unknown>;
}

/** Reads a fixture file, for example `apps/status/fixtures/acme/answers.json`. */
export function readFixture(path: string | URL): HttpFixture {
  return JSON.parse(readFileSync(path, 'utf8')) as HttpFixture;
}

/**
 * A fetch that replays one scenario of a fixture. It checks the method, the URL, the listed
 * headers and the body of each request in order, and never opens a socket. use() picks the
 * scenario and starts again at its first exchange.
 */
export function replay(fixture: HttpFixture, scenario = 'healthy'): { fetch: FetchLike; use(s: string): void; remaining(): number } {
  let exchanges: Exchange[] = [];
  let next = 0;
  const use = (s: string): void => {
    const list = fixture.scenarios[s];
    if (!list) throw new Error(`replay: fixture ${fixture.supplier} has no scenario ${s}`);
    exchanges = list;
    next = 0;
  };
  use(scenario);
  const fetch: FetchLike = async (url, init) => {
    const ex = exchanges[next];
    if (!ex) throw new Error(`replay: ${fixture.supplier} sent request ${next + 1}, the scenario has ${exchanges.length}`);
    next += 1;
    if (init.method !== ex.request.method) throw new Error(`replay: method ${init.method}, fixture ${ex.request.method}`);
    if (url !== ex.request.url) throw new Error(`replay: URL ${url}, fixture ${ex.request.url}`);
    const headers = Object.fromEntries(Object.entries(init.headers).map(([k, v]) => [k.toLowerCase(), v]));
    for (const [k, v] of Object.entries(ex.request.headers ?? {})) {
      const got = headers[k.toLowerCase()];
      if (v === '*' ? !got : got !== v) throw new Error(`replay: header ${k} does not match the fixture`);
    }
    if (ex.request.body !== undefined && init.body !== ex.request.body) throw new Error('replay: the body does not match the fixture');
    const r = ex.response;
    const body = r.json !== undefined ? JSON.stringify(r.json) : (r.body ?? '');
    const type: Record<string, string> = r.json !== undefined ? { 'content-type': 'application/json' } : {};
    return new Response(body === '' ? null : body, { status: r.status, headers: { ...type, ...r.headers } });
  };
  return { fetch, use, remaining: () => exchanges.length - next };
}
