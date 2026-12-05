import { describe, expect, it } from 'vitest';
import { edgeRequest } from '../../../src/services/provider-fetch.mts';

const KEY = 'fake-edge-key';

/** A fetch that answers one status and keeps the redirect mode and the body of each request. */
function answering(status: number, body = ''): { fetch: typeof fetch; seen: Array<{ redirect?: RequestRedirect; body?: unknown }> } {
  const seen: Array<{ redirect?: RequestRedirect; body?: unknown }> = [];
  const fetchFn = (async (_url: string, init: RequestInit) => {
    seen.push({ ...(init.redirect !== undefined ? { redirect: init.redirect } : {}), body: init.body });
    return new Response(body === '' ? null : body, { status, headers: status === 302 ? { location: 'https://elsewhere.test/' } : {} });
  }) as typeof fetch;
  return { fetch: fetchFn, seen };
}

const request = (body?: RequestInit['body']) => ({
  supplier: 'cloudflare',
  label: 'Cloudflare',
  method: 'PUT',
  url: 'https://api.edge.test/v4/x',
  path: '/v4/x',
  headers: { authorization: `Bearer ${KEY}` },
  ...(body !== undefined ? { body } : {}),
});

describe('edgeRequest', () => {
  it('refuses a redirect of a text request without following it', async () => {
    const f = answering(302);
    const err = await edgeRequest(f.fetch, request('{}')).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'edge.cloudflare.redirect', context: { status: 302 } });
    expect(String((err as Error).message)).not.toContain(KEY);
    expect(f.seen).toEqual([{ redirect: 'manual', body: '{}' }]);
  });

  it('refuses a redirect of a binary request without following it', async () => {
    const f = answering(302);
    const bytes = new Uint8Array([1, 2, 3]);
    await expect(edgeRequest(f.fetch, request(bytes))).rejects.toMatchObject({ code: 'edge.cloudflare.redirect', context: { status: 302 } });
    expect(f.seen).toEqual([{ redirect: 'manual', body: bytes }]);
  });

  it('returns an error status so the caller reads the provider error body', async () => {
    const res = await edgeRequest(answering(403, '{"success":false}').fetch, request());
    expect([res.status, await res.text()]).toEqual([403, '{"success":false}']);
  });

  it('names the method and the path when no answer comes', async () => {
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    await expect(edgeRequest(down, request())).rejects.toMatchObject({ code: 'edge.cloudflare.request', message: 'Cloudflare PUT /v4/x failed: no response' });
  });
});
