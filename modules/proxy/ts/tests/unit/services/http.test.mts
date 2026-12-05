import { describe, expect, it } from 'vitest';
import { type ApiFetch, apiJson } from '../../../src/services/http.mts';

describe('apiJson', () => {
  it('refuses a redirect, so the bearer header never reaches the redirect target', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetch: ApiFetch = async (url, init) => {
      calls.push({ url, init });
      return new Response(null, { status: 302, headers: { location: 'https://elsewhere.test/pick' } });
    };
    const call = { provider: 'mobile', method: 'GET' as const, url: 'http://mobile-proxy.test:8080/pick', headers: { authorization: 'Bearer token-1' }, timeoutMs: 1_000 };
    await expect(apiJson(fetch, call)).rejects.toMatchObject({ code: 'proxy.mobile.request', context: { status: 302 } });
    expect(calls.map((c) => [c.url, c.init.redirect])).toEqual([['http://mobile-proxy.test:8080/pick', 'manual']]);
  });
});
