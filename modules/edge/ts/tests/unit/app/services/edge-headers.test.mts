import { jsonLogger } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { createEdgeApp, GEO_HEADERS, policyOf, RELEASE_HEADER, withCookieDomain } from '../../../../src/app/index.mts';
import { SIZING } from '../../../support/providers.mts';

const quiet = jsonLogger({ write: () => undefined });

function app(opts: Partial<Parameters<typeof createEdgeApp>[0]> = {}, answer: () => Response = () => new Response('ok')) {
  const seen: Request[] = [];
  const edge = createEdgeApp({
    sizing: SIZING,
    origin: 'https://origin.example.test',
    fetch: async (input) => {
      seen.push(input as Request);
      return answer();
    },
    logger: quiet,
    ...opts,
  });
  return { edge, seen };
}

/** A request as Cloudflare Workers gives it, with `request.cf`. */
function workersRequest(url: string, headers: Record<string, string> = {}): Request {
  return Object.assign(new Request(url, { headers }), { cf: { country: 'US', city: 'Exämple', region: 'Example', latitude: '0.00', longitude: '0.00', timezone: 'America/Chicago' } });
}

describe('the origin headers of the edge app', () => {
  it('sends the geo of the request and the origin secret, and drops the copies that the client sent', async () => {
    const { edge, seen } = app({ originHeaders: { geo: true, secret: { value: () => 'test-origin-secret' } } });
    await edge.fetch(workersRequest('https://app.example.test/v1/me', { 'x-lw-geo-country': 'XX', 'x-origin-auth': 'forged' }));
    const h = seen[0]?.headers;
    expect(h?.get(GEO_HEADERS.country)).toBe('US');
    expect(h?.get(GEO_HEADERS.city)).toBe('Ex%C3%A4mple');
    expect(h?.get(GEO_HEADERS.timezone)).toBe('America%2FChicago');
    expect(h?.get(GEO_HEADERS.latitude)).toBe('0.00');
    expect(h?.get('x-origin-auth')).toBe('test-origin-secret');
  });

  it('drops a forged geo header when the runtime gives no geo', async () => {
    const { edge, seen } = app({ originHeaders: { geo: () => undefined } });
    await edge.fetch(new Request('https://app.example.test/', { headers: { 'x-lw-geo-country': 'XX' } }));
    expect(seen[0]?.headers.has(GEO_HEADERS.country)).toBe(false);
  });
});

describe('the response headers of the edge app', () => {
  it('adds the policy, nosniff, the referrer policy and the release, and keeps a policy of the origin', async () => {
    const { edge } = app({ responseHeaders: { csp: "default-src 'self'", frameAncestors: ['https://web.telegram.org'] } });
    const res = await edge.fetch(new Request('https://app.example.test/'));
    expect(res.headers.get('content-security-policy')).toBe("default-src 'self'; frame-ancestors https://web.telegram.org");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get(RELEASE_HEADER)).toBe('dev');
    const own = app({ responseHeaders: { csp: "default-src 'self'" } }, () => new Response('x', { headers: { 'content-security-policy': "default-src 'none'" } }));
    expect((await own.edge.fetch(new Request('https://app.example.test/'))).headers.get('content-security-policy')).toBe("default-src 'none'");
  });

  it('rewrites the Domain of each Set-Cookie and leaves a __Host- cookie as it is', async () => {
    const answer = () => {
      const h = new Headers();
      h.append('set-cookie', 'lw_session=abc; Path=/; Domain=api.example.test; HttpOnly');
      h.append('set-cookie', '__Host-lw_csrf=t; Path=/; Secure');
      return new Response('ok', { headers: h });
    };
    const { edge } = app({ responseHeaders: { cookieDomain: '.example.test' } }, answer);
    const res = await edge.fetch(new Request('https://app.example.test/auth/login'));
    expect(res.headers.getSetCookie()).toEqual(['lw_session=abc; Path=/; HttpOnly; Domain=.example.test', '__Host-lw_csrf=t; Path=/; Secure']);
  });

  it('writes frame-ancestors none for an empty list and no policy for no option', () => {
    expect(policyOf({ frameAncestors: [] })).toBe("frame-ancestors 'none'");
    expect(policyOf({})).toBeUndefined();
    expect(withCookieDomain('a=1; domain=x.test', '.y.test')).toBe('a=1; Domain=.y.test');
  });
});
