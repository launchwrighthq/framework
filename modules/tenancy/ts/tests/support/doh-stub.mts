// A `fetch` that answers DoH JSON queries from the recorded fixture. No test calls a live resolver.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

interface Recorded {
  status: number;
  body: unknown;
}

const fixture = JSON.parse(readFileSync(fileURLToPath(new URL('../../../fixtures/doh/responses.json', import.meta.url)), 'utf8')) as {
  answers: Record<string, Recorded>;
};

/** A name that is not in the fixture answers NXDOMAIN, as a real resolver does. */
function nxdomain(name: string): Recorded {
  return { status: 200, body: { Status: 3, TC: false, RD: true, RA: true, AD: false, CD: false, Question: [{ name, type: 16 }] } };
}

export interface DohStub {
  fetch: typeof fetch;
  /** The URLs and the `accept` header of each request. */
  requests: Array<{ url: string; accept: string | null }>;
  /** Replaces the answer of a name: the key is the name for TXT, else `<name>|<type>`. */
  answers: Map<string, Recorded>;
}

export function dohStub(): DohStub {
  const answers = new Map(Object.entries(fixture.answers));
  const requests: DohStub['requests'] = [];
  const stub = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    requests.push({ url: url.toString(), accept: new Headers(init?.headers).get('accept') });
    const name = url.searchParams.get('name') ?? '';
    const type = url.searchParams.get('type') ?? '';
    const rec = answers.get(type === 'TXT' ? name : `${name}|${type}`) ?? nxdomain(name);
    return new Response(JSON.stringify(rec.body), { status: rec.status, headers: { 'content-type': 'application/dns-json' } });
  }) as typeof fetch;
  return { fetch: stub, requests, answers };
}
