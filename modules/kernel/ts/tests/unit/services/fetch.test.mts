import { readFileSync } from 'node:fs';
import { fakeClock, redirectTrap } from '../../../src/testing/index.mts';
import { describe, expect, it } from 'vitest';
import {
  isRedirect,
  type ProviderFetch,
  type ProviderFetchInit,
  providerRequest,
  REDIRECT_STATUSES,
  retryAfterMs,
  safeUrl,
  statusSuffix,
  UNSAFE_METHODS,
} from '../../../src/services/fetch.mts';

/** The vectors that the Python kernel tests read too. */
interface SharedCases {
  statusSuffix: { status: number; suffix: string }[];
  retryAfter: { value: string | null; nowMs: number; ms: number | null }[];
}
const SHARED = JSON.parse(readFileSync(new URL('../../../../fixtures/shared-helpers.cases.json', import.meta.url), 'utf8')) as SharedCases;

const URL_WITH_KEY = 'https://api.example.com/v1/servers?api_key=k-123';
const TOKEN = 'Bearer t-secret';

interface Sent {
  url: string;
  init: ProviderFetchInit;
}

/** A fetch that answers each call with `answer` and keeps what it was sent. */
function stubFetch(answer: () => Response): { fetch: ProviderFetch; sent: Sent[] } {
  const sent: Sent[] = [];
  return {
    sent,
    fetch: async (url, init) => {
      sent.push({ url, init });
      return answer();
    },
  };
}

const call = (fetchFn: ProviderFetch, extra: Partial<Parameters<typeof providerRequest>[1]> = {}) =>
  providerRequest(fetchFn, { area: 'deploy.server', supplier: 'hetzner', req: { url: URL_WITH_KEY, headers: { authorization: TOKEN } }, ...extra });

describe('providerRequest', () => {
  it('returns the status and the parsed JSON body', async () => {
    const { fetch } = stubFetch(() => Response.json({ id: 7 }, { status: 201 }));
    expect(await call(fetch)).toMatchObject({ status: 201, body: { id: 7 } });
  });

  it('sends redirect manual, the accept header and a JSON body', async () => {
    const { fetch, sent } = stubFetch(() => new Response(''));
    await call(fetch, { req: { method: 'POST', url: URL_WITH_KEY, json: { name: 'a' } } });
    expect(sent[0]?.init).toMatchObject({
      method: 'POST',
      redirect: 'manual',
      body: '{"name":"a"}',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
    });
  });

  it('returns null for an empty body and text when asked for text', async () => {
    expect((await call(stubFetch(() => new Response('')).fetch)).body).toBeNull();
    expect((await call(stubFetch(() => new Response('<ok/>')).fetch, { expect: 'text' })).body).toBe('<ok/>');
  });

  it('fails a 302 answer with the redirect code', async () => {
    const { fetch, sent } = stubFetch(() => new Response(null, { status: 302, headers: { location: 'https://other.example/' } }));
    await expect(call(fetch)).rejects.toMatchObject({ code: 'deploy.server.redirect', context: { status: 302, host: 'api.example.com' } });
    expect(sent).toHaveLength(1);
  });

  it('never sends the bearer header to a redirect target', async () => {
    const trap = await redirectTrap();
    const realFetch: ProviderFetch = (url, init) => fetch(url, init);
    await expect(providerRequest(realFetch, { area: 'ci.registry', supplier: 'ghcr', req: { url: `${trap.origin}/v2/`, headers: { authorization: TOKEN } } })).rejects.toMatchObject({
      code: 'ci.registry.redirect',
    });
    expect(trap.reached).toEqual([]);
  });

  it('maps statuses to the codes of the caller area', async () => {
    const codes: string[] = [];
    for (const status of [401, 402, 404, 409, 418, 503]) {
      const err = await call(stubFetch(() => new Response('', { status })).fetch).catch((e: unknown) => e);
      codes.push((err as { code: string }).code);
    }
    expect(codes).toEqual(['auth', 'billing', 'not-found', 'refused', 'http', 'unavailable'].map((s) => `deploy.server.${s}`));
  });

  it('keeps the URL, the query and the headers out of the error', async () => {
    const err = (await call(stubFetch(() => new Response('', { status: 401 })).fetch).catch((e: unknown) => e)) as Error & { context: object };
    const text = `${err.message} ${JSON.stringify(err.context)}`;
    expect(text).not.toContain('k-123');
    expect(text).not.toContain('t-secret');
    expect(text).not.toContain('/v1/servers');
  });

  it('puts the provider message of a refused call in the message', async () => {
    const { fetch } = stubFetch(() => Response.json({ error: { message: 'name taken' } }, { status: 422 }));
    await expect(call(fetch, { what: 'create server' })).rejects.toMatchObject({
      code: 'deploy.server.refused',
      message: 'hetzner: api.example.com answered 422 on create server: name taken',
      context: { detail: 'name taken' },
    });
  });

  it('adds Retry-After to an unavailable answer', async () => {
    const { fetch } = stubFetch(() => new Response('', { status: 429, headers: { 'retry-after': '3' } }));
    await expect(call(fetch)).rejects.toMatchObject({ code: 'deploy.server.unavailable', context: { retryAfterMs: 3000 } });
  });

  it('returns an allowed status instead of throwing', async () => {
    const { fetch } = stubFetch(() => Response.json({ missing: true }, { status: 404 }));
    expect(await call(fetch, { allow: [404] })).toMatchObject({ status: 404, body: { missing: true } });
  });

  it('uses the suffix that classify gives', async () => {
    const { fetch } = stubFetch(() => new Response('', { status: 402 }));
    await expect(call(fetch, { classify: () => 'send' })).rejects.toMatchObject({ code: 'deploy.server.send' });
  });

  it('throws unavailable with the cause when the fetch fails', async () => {
    const cause = new TypeError('connect ECONNREFUSED');
    await expect(call(() => Promise.reject(cause))).rejects.toMatchObject({ code: 'deploy.server.unavailable', cause });
  });

  it('throws read for a body that is not JSON', async () => {
    await expect(call(stubFetch(() => new Response('<html>')).fetch)).rejects.toMatchObject({ code: 'deploy.server.read', context: { status: 200 } });
  });
});

describe('statusSuffix', () => {
  it('maps every redirect status to redirect', () => {
    expect([...REDIRECT_STATUSES].map(statusSuffix)).toEqual(['redirect', 'redirect', 'redirect', 'redirect', 'redirect']);
  });
});

describe('isRedirect', () => {
  it('finds each redirect status and the opaque browser answer', () => {
    const opaque = { type: 'opaqueredirect', status: 0 } as Response;
    const answers = [...[...REDIRECT_STATUSES].map((status) => new Response(null, { status })), opaque, new Response(null, { status: 304 }), new Response('')];
    expect(answers.map(isRedirect)).toEqual([...[...REDIRECT_STATUSES].map(() => true), true, false, false]);
  });
});

describe('retryAfterMs', () => {
  it('reads delay seconds and an HTTP date', () => {
    const clock = fakeClock('2026-11-21T10:00:00Z');
    expect(retryAfterMs('5', clock.now())).toBe(5000);
    expect(retryAfterMs('Sat, 21 Nov 2026 10:00:30 GMT', clock.now())).toBe(30_000);
  });

  it('returns undefined for no header or a bad value', () => {
    expect(retryAfterMs(null, 0)).toBeUndefined();
    expect(retryAfterMs('soon', 0)).toBeUndefined();
  });
});

describe('safeUrl', () => {
  it('keeps only the origin and the path', () => {
    expect(safeUrl('https://user:pw@api.example.com/v1/x?token=t#f')).toBe('https://api.example.com/v1/x');
    expect(safeUrl('not a url')).toBe('(not a URL)');
  });
});

describe('UNSAFE_METHODS', () => {
  it('holds the four methods that change state', () => {
    expect([...UNSAFE_METHODS]).toEqual(['POST', 'PUT', 'PATCH', 'DELETE']);
  });
});

describe('shared vectors', () => {
  it('maps each status and Retry-After value of the shared vectors', () => {
    for (const c of SHARED.statusSuffix) expect(statusSuffix(c.status)).toBe(c.suffix);
    for (const c of SHARED.retryAfter) expect(retryAfterMs(c.value, c.nowMs) ?? null).toBe(c.ms);
  });
});
