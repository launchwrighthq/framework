import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type FetchLike, PACKAGE_VERSION } from '../../src/index.mts';

export interface HttpFixture {
  provider: string;
  config: Record<string, unknown>;
  request: { method: string; url: string; headers: Record<string, string> };
  responses: Record<'ok' | 'refused', { status: number; headers: Record<string, string>; body: string }>;
}

export interface Recorded {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** Reads a recorded fixture. `<version>` in it stands for the package version, which a release moves. */
export function loadFixture(name: string): HttpFixture {
  const text = readFileSync(join(import.meta.dirname, '..', '..', '..', 'fixtures', 'replay', `${name}.json`), 'utf8');
  return JSON.parse(text.replaceAll('<version>', PACKAGE_VERSION)) as HttpFixture;
}

/**
 * A fetch that replays a recorded response. It checks the method, the URL and the fixture's
 * headers of each request, and keeps each request in `requests`. It never opens a socket.
 */
export function replay(fixture: HttpFixture, outcome: 'ok' | 'refused' = 'ok'): { fetch: FetchLike; requests: Recorded[] } {
  const requests: Recorded[] = [];
  const fetch: FetchLike = async (url, init) => {
    if (init.method !== fixture.request.method) throw new Error(`replay: method ${init.method}, fixture ${fixture.request.method}`);
    if (url !== fixture.request.url) throw new Error(`replay: URL ${url}, fixture ${fixture.request.url}`);
    const headers = Object.fromEntries(Object.entries(init.headers).map(([k, v]) => [k.toLowerCase(), v]));
    for (const [k, v] of Object.entries(fixture.request.headers)) {
      if (headers[k.toLowerCase()] !== v) throw new Error(`replay: header ${k} does not match the fixture`);
    }
    requests.push({ url, headers, body: init.body });
    const r = fixture.responses[outcome];
    return new Response(r.body === '' ? null : r.body, { status: r.status, headers: r.headers });
  };
  return { fetch, requests };
}
