// The security headers of every answer of `buildHonoApp`, from config `http.securityHeaders`.
import { type App, createApp } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { buildHonoApp, httpProvider, routes, securityHeadersConfig, withFrameAncestors } from '../../../src/index.mts';
import { fixedSizingProvider } from '../../../src/testing/index.mts';
import { quiet } from '../../support/boot.mts';

const DEFAULTS = securityHeadersConfig.parse({});
const NAMES = ['content-security-policy', 'strict-transport-security', 'x-content-type-options', 'referrer-policy', 'x-frame-options'] as const;

const opened: App[] = [];
afterEach(async () => {
  for (const app of opened.splice(0)) await app.shutdown();
});

async function boot(securityHeaders: Record<string, unknown> = {}, env = 'production'): Promise<App> {
  const app = createApp({ providers: [httpProvider, fixedSizingProvider], config: { kernel: { deployedEnvs: ['production'] }, http: { securityHeaders } }, env, logger: quiet });
  opened.push(app);
  await app.boot();
  return app;
}

const table = routes((r) => {
  r.get('/plain', () => 'ok');
  r.get('/own', () => new Response('ok', { headers: { 'x-frame-options': 'DENY' } }));
  r.get('/embed', () => 'ok', { csp: "frame-ancestors 'self' https://partner.example" });
  r.group({ prefix: '/raw', csp: false }, (g) => g.get('/file', () => 'ok'));
});

const headersOf = (res: Response): Record<string, string | null> => Object.fromEntries(NAMES.map((n) => [n, res.headers.get(n)]));

describe('securityHeaders', () => {
  it('sends the five headers with their defaults in a deployed app', async () => {
    const res = await buildHonoApp(await boot(), [table]).request('/plain');
    expect(headersOf(res)).toEqual({
      'content-security-policy': DEFAULTS.contentSecurityPolicy,
      'strict-transport-security': DEFAULTS.strictTransportSecurity,
      'x-content-type-options': DEFAULTS.contentTypeOptions,
      'referrer-policy': DEFAULTS.referrerPolicy,
      'x-frame-options': DEFAULTS.frameOptions,
    });
  });

  it('sends the headers on a 404 of no route', async () => {
    const res = await buildHonoApp(await boot(), [table]).request('/missing');
    expect(res.status).toBe(404);
    expect(res.headers.get('x-content-type-options')).toBe(DEFAULTS.contentTypeOptions);
  });

  it('changes a header and removes one that config sets to false', async () => {
    const res = await buildHonoApp(await boot({ referrerPolicy: 'no-referrer', frameOptions: false }), [table]).request('/plain');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.has('x-frame-options')).toBe(false);
  });

  it('removes each header that config sets to false', async () => {
    const off = { contentSecurityPolicy: false, strictTransportSecurity: false, contentTypeOptions: false, referrerPolicy: false, frameOptions: false };
    const res = await buildHonoApp(await boot(off), [table]).request('/plain');
    expect(headersOf(res)).toEqual(Object.fromEntries(NAMES.map((n) => [n, null])));
  });

  it('sends no Strict-Transport-Security outside a deployed environment', async () => {
    const res = await buildHonoApp(await boot({}, 'dev'), [table]).request('/plain');
    expect(res.headers.has('strict-transport-security')).toBe(false);
    expect(res.headers.get('x-frame-options')).toBe(DEFAULTS.frameOptions);
  });

  it('takes the CSP of a route and of a group over config', async () => {
    const hono = buildHonoApp(await boot(), [table]);
    expect((await hono.request('/embed')).headers.get('content-security-policy')).toBe("frame-ancestors 'self' https://partner.example");
    expect((await hono.request('/raw/file')).headers.has('content-security-policy')).toBe(false);
  });

  it('keeps a header that the response sets itself', async () => {
    const res = await buildHonoApp(await boot(), [table]).request('/own');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
  });
});

describe('withFrameAncestors', () => {
  it('adds the sources to the frame-ancestors directive of the default policy', () => {
    expect(withFrameAncestors(DEFAULTS.contentSecurityPolicy, ['https://web.telegram.org'])).toBe("frame-ancestors 'self' https://web.telegram.org; object-src 'none'; base-uri 'self'");
  });

  it('puts a frame-ancestors directive first in a policy that has none', () => {
    expect(withFrameAncestors("default-src 'self'", ['https://web.telegram.org'])).toBe("frame-ancestors 'self' https://web.telegram.org; default-src 'self'");
  });

  it('replaces none and gives the directive alone when config sends no policy', () => {
    expect(withFrameAncestors("frame-ancestors 'none'", ['https://a.test'])).toBe('frame-ancestors https://a.test');
    expect(withFrameAncestors(false, ['https://a.test'])).toBe("frame-ancestors 'self' https://a.test");
  });
});
