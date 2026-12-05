// A replay of the recorded HTTP format 1 for this module. The module cannot use
// `recordedFetch` of `@launchwrighthq/testing`: that package reaches `secrets` through `dev` and
// `env`, so the dependency would close a workspace cycle.
import { readFileSync } from 'node:fs';
import type { GithubFetch } from '../../src/index.mts';

interface Exchange {
  request: { method: string; url: string; headers: Record<string, string> };
  response: { status: number; headers: Record<string, string>; body?: string | object };
}

export interface Sent {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
}

/**
 * A fetch that answers each request with the first unused exchange of the same method and URL,
 * checks the recorded headers, and keeps each request in `sent`. An unmatched request throws.
 */
export function replayFile(rel: string): GithubFetch & { sent: Sent[]; remaining(): number } {
  const file = new URL(`../../../fixtures/http/${rel}`, import.meta.url);
  const exchanges = (JSON.parse(readFileSync(file, 'utf8')) as { exchanges: Exchange[] }).exchanges;
  const used = new Set<number>();
  const sent: Sent[] = [];
  const fetch: GithubFetch = async (url, init) => {
    const i = exchanges.findIndex((e, n) => !used.has(n) && e.request.method === init.method && e.request.url === url);
    const found = exchanges[i];
    if (!found) throw new Error(`replay: no recorded exchange for ${init.method} ${url}`);
    for (const [k, v] of Object.entries(found.request.headers)) {
      if (init.headers[k] !== v) throw new Error(`replay: header ${k} of ${init.method} ${url} does not match the recording`);
    }
    used.add(i);
    sent.push({ method: init.method, url, headers: init.headers, ...(init.body !== undefined ? { body: init.body } : {}) });
    const { status, headers, body } = found.response;
    const text = body === undefined || body === '' || status === 204 ? null : typeof body === 'string' ? body : JSON.stringify(body);
    return new Response(text, { status, headers });
  };
  return Object.assign(fetch, { sent, remaining: () => exchanges.length - used.size });
}
