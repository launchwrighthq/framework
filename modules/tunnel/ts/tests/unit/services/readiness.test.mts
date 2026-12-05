import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { pinnedLookup, ReadinessCheck, readinessConfig, type ReadinessDeps } from '../../../src/services/readiness.mts';
import { readinessStub } from '../../../src/testing/readiness.mts';

async function failure(p: Promise<unknown>): Promise<LaunchwrightError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LaunchwrightError);
  return err as LaunchwrightError;
}

function check(cfg: unknown, deps: ReadinessDeps): ReadinessCheck {
  return new ReadinessCheck('cloudflared', readinessConfig.parse(cfg), deps);
}

describe('readinessConfig', () => {
  it('defaults to dns.google, 60 s, 1 s between attempts and a retry on 530', () => {
    expect(readinessConfig.parse({})).toEqual({ resolver: 'https://dns.google/resolve', timeoutMs: 60_000, intervalMs: 1_000, attemptMs: 10_000, retryStatus: [530] });
    expect(readinessConfig.parse('off')).toBe('off');
  });

  it('refuses an unknown key', () => {
    expect(readinessConfig.safeParse({ timeout: 5 }).success).toBe(false);
  });
});

describe('pinnedLookup', () => {
  it('gives the pinned address for a single and for an all lookup', async () => {
    const lookup = pinnedLookup({ address: '203.0.113.7', family: 4 });
    const answer = (all: boolean): Promise<unknown[]> => new Promise((resolve) => lookup('x.trycloudflare.com', { all }, (...args) => resolve(args)));
    expect(await answer(false)).toEqual([null, '203.0.113.7', 4]);
    expect(await answer(true)).toEqual([null, [{ address: '203.0.113.7', family: 4 }]]);
  });

  it('calls back after the caller returns, as dns.lookup does', () => {
    const calls: unknown[] = [];
    pinnedLookup({ address: '203.0.113.7', family: 4 })('x.trycloudflare.com', {}, (...args) => calls.push(args));
    expect(calls).toEqual([]);
  });
});

describe('ReadinessCheck', () => {
  it('resolves undefined and sends nothing when readiness is off', async () => {
    const stub = await readinessStub();
    try {
      expect(await check('off', stub.deps).wait('https://a.trycloudflare.com')).toBeUndefined();
      expect(stub.queries).toEqual([]);
      expect(stub.requests).toEqual([]);
    } finally {
      await stub.close();
    }
  });

  it('ends each DoH query after the readiness key attemptMs', async () => {
    const stub = await readinessStub();
    const started = performance.now();
    let aborted = 0;
    const stuck = ((_input: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) =>
        init?.signal?.addEventListener('abort', () => {
          aborted += 1;
          reject(init.signal?.reason);
        }),
      )) as typeof fetch;
    try {
      await expect(check({ attemptMs: 20, timeoutMs: 2_000, intervalMs: 1_000 }, { ...stub.deps, fetch: stuck }).wait('https://a.trycloudflare.com')).rejects.toMatchObject({ code: 'tunnel.not-ready' });
      expect(aborted).toBeGreaterThan(0);
      // The default of 10 s per query would take far longer than this.
      expect(performance.now() - started).toBeLessThan(5_000);
    } finally {
      await stub.close();
    }
  });

  it('asks the configured resolver for the name with the DoH JSON type', async () => {
    const stub = await readinessStub();
    const urls: string[] = [];
    const accept: string[] = [];
    const spy = ((input: string | URL | Request, init?: RequestInit) => {
      urls.push(String(input));
      accept.push(String((init?.headers as Record<string, string>).accept));
      return stub.deps.fetch!(input, init);
    }) as typeof fetch;
    try {
      const r = await check({ resolver: 'https://doh.example.test/resolve' }, { ...stub.deps, fetch: spy }).wait('https://a.trycloudflare.com/');
      expect(r).toEqual({ address: '127.0.0.1', status: 200, attempts: 1 });
      expect(urls).toEqual(['https://doh.example.test/resolve?name=a.trycloudflare.com&type=A']);
      expect(accept).toEqual(['application/dns-json']);
    } finally {
      await stub.close();
    }
  });

  it('falls back to the AAAA record when the name has no A record', async () => {
    const stub = await readinessStub();
    const doh = (async (input: string | URL | Request) => {
      const type = new URL(String(input)).searchParams.get('type');
      const body = type === 'AAAA' ? { Status: 0, Answer: [{ name: 'a.test.', type: 28, TTL: 60, data: '::1' }] } : { Status: 0 };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    try {
      const r = await check({}, { ...stub.deps, fetch: doh }).wait('https://a.trycloudflare.com');
      expect(r?.address).toBe('::1');
      expect(stub.requests[0]).toMatchObject({ pinned: '::1', family: 6, autoSelectFamily: false });
    } finally {
      await stub.close();
    }
  });

  it.each([
    ['NXDOMAIN', 3],
    ['SERVFAIL', 2],
  ])('retries an A answer of %s and never pins the AAAA record', async (_name, status) => {
    const stub = await readinessStub();
    const types: string[] = [];
    let aQueries = 0;
    const doh = (async (input: string | URL | Request, init?: RequestInit) => {
      const type = new URL(String(input)).searchParams.get('type') ?? '';
      types.push(type);
      if (type === 'AAAA') return new Response(JSON.stringify({ Status: 0, Answer: [{ name: 'a.test.', type: 28, TTL: 60, data: '::1' }] }), { status: 200 });
      aQueries += 1;
      if (aQueries <= 2) return new Response(JSON.stringify({ Status: status }), { status: 200 });
      return stub.deps.fetch!(input, init);
    }) as typeof fetch;
    try {
      const r = await check({}, { ...stub.deps, fetch: doh }).wait('https://a.trycloudflare.com');
      expect(r).toEqual({ address: '127.0.0.1', status: 200, attempts: 3 });
      expect(types).toEqual(['A', 'A', 'A']);
      expect(stub.requests).toEqual([{ host: 'a.trycloudflare.com', pinned: '127.0.0.1', family: 4, autoSelectFamily: false }]);
    } finally {
      await stub.close();
    }
  });

  it('counts a socket error as a failed attempt and passes when a later attempt answers', async () => {
    const stub = await readinessStub({ unreachableFirst: 1 });
    try {
      const r = await check({}, stub.deps).wait('https://a.trycloudflare.com');
      expect(r).toEqual({ address: '127.0.0.1', status: 200, attempts: 2 });
      expect(stub.requests.map((q) => q.pinned)).toEqual(['127.0.0.1', '127.0.0.1']);
    } finally {
      await stub.close();
    }
  });

  it('names the last socket error in tunnel.not-ready when no attempt connects', async () => {
    const stub = await readinessStub({ unreachableFirst: 100 });
    try {
      const err = await failure(check({ timeoutMs: 2000 }, stub.deps).wait('https://a.trycloudflare.com'));
      expect(err.message).toBe(
        'cloudflared: https://a.trycloudflare.com did not answer over HTTPS within 2000 ms (2 attempts). Last HTTPS check: connect ENETUNREACH 127.0.0.1:443.',
      );
      expect(err.context).toMatchObject({ stage: 'https', attempts: 2 });
      expect((err.cause as NodeJS.ErrnoException).code).toBe('ENETUNREACH');
    } finally {
      await stub.close();
    }
  });

  it('skips DoH for a URL with an IP address or a given address', async () => {
    const stub = await readinessStub();
    try {
      expect((await check({}, stub.deps).wait('https://127.0.0.1:8443'))?.address).toBe('127.0.0.1');
      expect((await check({}, stub.deps).wait('https://devbox.tail1234.ts.net', '100.64.0.5'))?.address).toBe('100.64.0.5');
      expect(stub.queries).toEqual([]);
      expect(stub.requests.map((r) => r.host)).toEqual(['127.0.0.1:8443', 'devbox.tail1234.ts.net']);
    } finally {
      await stub.close();
    }
  });

  it('fails with tunnel.not-ready at the DNS stage and keeps the resolver error as the cause', async () => {
    const stub = await readinessStub();
    const down = (async () => new Response('busy', { status: 500 })) as typeof fetch;
    try {
      const err = await failure(check({ timeoutMs: 2000 }, { ...stub.deps, fetch: down }).wait('https://a.trycloudflare.com'));
      expect(err.code).toBe('tunnel.not-ready');
      expect(err.message).toBe(
        'cloudflared: https://a.trycloudflare.com did not answer over HTTPS within 2000 ms (2 attempts). Last DNS over HTTPS check: A query failed: the resolver answered HTTP 500.',
      );
      expect(err.context).toMatchObject({ stage: 'dns', attempts: 2, resolver: 'https://dns.google' });
      expect((err.cause as LaunchwrightError).code).toBe('tunnel.readiness.resolver');
      expect(stub.now()).toBe(2000);
    } finally {
      await stub.close();
    }
  });

  it('names NXDOMAIN when the name never appears', async () => {
    const stub = await readinessStub({ nxdomainFirst: 100 });
    try {
      const err = await failure(check({ timeoutMs: 1000 }, stub.deps).wait('https://a.trycloudflare.com'));
      expect(err.message).toContain('Last DNS over HTTPS check: a.trycloudflare.com: A NXDOMAIN.');
      expect(stub.queries.every((q) => q.type === 'A')).toBe(true);
    } finally {
      await stub.close();
    }
  });

  it('retries each status of retryStatus and accepts any other status', async () => {
    const stub = await readinessStub({ always: 502 });
    try {
      expect((await check({}, stub.deps).wait('https://a.trycloudflare.com'))?.status).toBe(502);
      const err = await failure(check({ timeoutMs: 1000, retryStatus: [502] }, stub.deps).wait('https://a.trycloudflare.com'));
      expect(err.message).toContain('Last HTTPS check: HTTP 502.');
    } finally {
      await stub.close();
    }
  });
});
