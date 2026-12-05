import type { RequestContext } from '@launchwrighthq/http';
import { describe, expect, it } from 'vitest';
import { collectedCookies, inProcessApi, inProcessApiFetch, type RawApi } from '../../../src/index.mts';
import { runInRequestScope } from '../../../src/services/request-scope.mts';

/** The parts of a request context that the in-process fetch reads. */
function contextOf(req: Request): RequestContext {
  return { req, url: new URL(req.url) } as RequestContext;
}

const INCOMING = new Request('https://app.test/profile', {
  headers: { cookie: 'sid=abc', 'accept-language': 'de', 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https', authorization: 'Bearer leak', 'user-agent': 'UA' },
});

/** A stub of `inProcessFetch(app)`: it records each request and answers with a cookie. No socket opens. */
function stubCall(seen: Request[]) {
  return async (req: Request): Promise<Response> => {
    seen.push(req);
    return new Response('{}', { headers: [['set-cookie', 'sid=fresh; Path=/'], ['set-cookie', 'csrf=t1; Path=/']] });
  };
}

describe('inProcessApiFetch', () => {
  it('forwards the cookie, language and forwarded headers to the app', async () => {
    const seen: Request[] = [];
    await runInRequestScope(() => inProcessApiFetch(contextOf(INCOMING), stubCall(seen))('/v1/me', { headers: { accept: 'application/json' } }));
    const headers = Object.fromEntries(seen[0]?.headers ?? []);
    expect(seen[0]?.url).toBe('https://app.test/v1/me');
    expect(headers).toEqual({ accept: 'application/json', cookie: 'sid=abc', 'accept-language': 'de', 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https' });
  });

  it('collects each set-cookie of an inner answer in the request scope', async () => {
    const cookies = await runInRequestScope(async () => {
      await inProcessApiFetch(contextOf(INCOMING), stubCall([]))('/v1/me', {});
      return collectedCookies();
    });
    expect(cookies).toEqual(['sid=fresh; Path=/', 'csrf=t1; Path=/']);
  });

  it('refuses a URL of another origin', async () => {
    const call = inProcessApiFetch(contextOf(INCOMING), stubCall([]));
    await expect(runInRequestScope(() => call('https://evil.test/steal', {}))).rejects.toMatchObject({ code: 'client.api.origin' });
  });
});

describe('inProcessApi', () => {
  it('builds the root API client over the in-process fetch', async () => {
    const seen: Request[] = [];
    const api = inProcessApi(contextOf(INCOMING), stubCall(seen), {
      createApi: (opts) => ({ me: () => opts.fetch?.(`${opts.baseUrl}/v1/me`, {}) }),
    }) as { me(): Promise<Response> };
    await runInRequestScope(() => api.me());
    expect(seen[0]?.url).toBe('https://app.test/v1/me');
  });

  it('gives a raw fetch API when root has no createApi', async () => {
    const seen: Request[] = [];
    const api = inProcessApi(contextOf(INCOMING), stubCall(seen)) as RawApi;
    await runInRequestScope(() => api.fetch('/v1/items', { method: 'POST', body: '{}' }));
    expect(seen[0]?.method).toBe('POST');
  });
});
