// A replay of the recorded HTTP format 1 for the policy calls. The module cannot use
// `recordedFetch` of `@launchwrighthq/testing`: that package reaches `tunnel` through `dev`, so the
// dependency would close a workspace cycle.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import type { PolicyFetch } from '../../src/index.mts';

interface Exchange {
  request: { method: string; url: string; headers: Record<string, string>; body?: string | object };
  response: { status: number; headers: Record<string, string>; body?: string | object };
}

/** One request as the code sent it. */
export interface Sent {
  method: string;
  url: string;
  body: string;
}

function sameBody(recorded: string | object | undefined, text: string): boolean {
  if (recorded === undefined) return true;
  return typeof recorded === 'string' ? recorded === text : isDeepStrictEqual(JSON.parse(text), recorded);
}

/**
 * A fetch that answers each request with the next unused exchange of `fixtures/http/tailscale/<name>.json`
 * with the same method, URL and body, and checks the recorded headers. An unmatched request throws.
 */
export function policyReplay(name: string): PolicyFetch & { sent: Sent[] } {
  const file = new URL(`../../../fixtures/http/tailscale/${name}.json`, import.meta.url);
  const exchanges = (JSON.parse(readFileSync(file, 'utf8')) as { exchanges: Exchange[] }).exchanges;
  const used = new Set<number>();
  const sent: Sent[] = [];
  const fetchFn: PolicyFetch = async (url, init) => {
    const body = init.body ?? '';
    const i = exchanges.findIndex((e, n) => !used.has(n) && e.request.method === init.method && e.request.url === url && sameBody(e.request.body, body));
    const found = exchanges[i];
    if (!found) throw new Error(`replay: no recorded exchange for ${init.method} ${url}`);
    for (const [k, v] of Object.entries(found.request.headers)) {
      if (init.headers[k] !== v) throw new Error(`replay: header ${k} of ${init.method} ${url} does not match the recording`);
    }
    used.add(i);
    sent.push({ method: init.method, url, body });
    const { status, headers, body: answer } = found.response;
    return new Response(answer === undefined ? null : typeof answer === 'string' ? answer : JSON.stringify(answer), { status, headers });
  };
  return Object.assign(fetchFn, { sent });
}
