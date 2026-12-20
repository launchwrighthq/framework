import { describe, expect, it } from 'vitest';
import { buildHonoApp, cors, HTTP_MIDDLEWARE, HttpError, routes } from '../../../src/index.mts';
import { bootApp } from '../../support/boot.mts';

const preflight = (origin: string) => ({ method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST' } });

async function app() {
  const table = routes((r) => {
    r.group({ prefix: '/public', cors: { origins: '*' } }, (g) => g.get('/feed', () => ({ ok: true })));
    r.group({ prefix: '/console', cors: { origins: ['https://console.example.com'], credentials: true } }, (g) => g.post('/items', () => ({ ok: true }), { csrf: false }));
    r.group({ prefix: '/internal', cors: false }, (g) => g.get('/state', () => ({ ok: true })));
    r.get('/plain', () => ({ ok: true }));
  });
  return buildHonoApp(await bootApp({ http: { cors: { origins: ['https://app.example.com'] } } }), [table]);
}

describe('cors per route group', () => {
  it('answers a preflight with the rules of the group', async () => {
    const hono = await app();
    const ok = await hono.request('/console/items', preflight('https://console.example.com'));
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://console.example.com');
    expect(ok.headers.get('access-control-allow-credentials')).toBe('true');
    const configOrigin = await hono.request('/console/items', preflight('https://app.example.com'));
    expect(configOrigin.status).toBe(403);
  });

  it('sends the headers of the group on a normal answer', async () => {
    const hono = await app();
    const res = await hono.request('/public/feed', { headers: { origin: 'https://any.example.org' } });
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('sends no CORS headers for a group with cors false', async () => {
    const hono = await app();
    const res = await hono.request('/internal/state', { headers: { origin: 'https://app.example.com' } });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    const pre = await hono.request('/internal/state', preflight('https://app.example.com'));
    expect(pre.status).toBe(404);
  });

  it('keeps the config rules for a route outside such groups', async () => {
    const hono = await app();
    const res = await hono.request('/plain', { headers: { origin: 'https://app.example.com' } });
    expect(res.headers.get('access-control-allow-origin')).toBe('https://app.example.com');
  });
});

describe('cors expose headers', () => {
  it('exposes x-lw-release by default, for config and group rules', async () => {
    const hono = await app();
    const config = await hono.request('/plain', { headers: { origin: 'https://app.example.com' } });
    expect(config.headers.get('access-control-expose-headers')).toBe('x-lw-release');
    const group = await hono.request('/public/feed', { headers: { origin: 'https://any.example.org' } });
    expect(group.headers.get('access-control-expose-headers')).toBe('x-lw-release');
  });

  it('exposes the configured list in place of the default', async () => {
    const hono = buildHonoApp(await bootApp({ http: { cors: { origins: '*', exposeHeaders: ['x-request-id', 'x-lw-release'] } } }), [routes((r) => r.get('/plain', () => 'ok'))]);
    const res = await hono.request('/plain', { headers: { origin: 'https://app.example.com' } });
    expect(res.headers.get('access-control-expose-headers')).toBe('x-request-id, x-lw-release');
  });
});

const refuse = async (): Promise<Response> => {
  throw new HttpError(401, 'test.key.missing', 'No key');
};

describe('cors preflight status and ungranted OPTIONS', () => {
  async function optionsApp() {
    const table = routes((r) => {
      r.group({ prefix: '/ok', cors: { origins: ['https://app.example.com'], preflightStatus: 200 } }, (g) => g.post('/items', () => ({ ok: true }), { csrf: false }));
      r.group({ prefix: '/open', cors: { origins: ['https://app.example.com'], ungranted: 'empty' } }, (g) => g.post('/items', () => ({ ok: true }), { csrf: false }));
    });
    return buildHonoApp(await bootApp(), [table]);
  }

  it('answers a granted preflight with the status of the rule', async () => {
    const res = await (await optionsApp()).request('/ok/items', preflight('https://app.example.com'));
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://app.example.com');
  });

  it('answers an OPTIONS with no grant with an empty answer when ungranted is empty', async () => {
    const hono = await optionsApp();
    for (const init of [preflight('https://evil.test'), { method: 'OPTIONS' }, { method: 'OPTIONS', headers: { origin: 'https://app.example.com' } }]) {
      const res = await hono.request('/open/items', init);
      expect(res.status).toBe(204);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
    }
  });

  it('refuses a preflight status outside 2xx', () => {
    expect(() => cors({ origins: '*', preflightStatus: 404 })).toThrow(expect.objectContaining({ code: 'http.cors.invalid' }));
  });
});

describe('cors grant on thrown errors', () => {
  it('sends the grant of the group on the answer of a middleware that throws when grantErrors is true', async () => {
    const table = routes((r) => {
      r.group({ prefix: '/granted', middleware: [refuse], cors: { origins: '*', grantErrors: true } }, (g) => g.get('/x', () => 'ok'));
      r.group({ prefix: '/plain', middleware: [refuse], cors: { origins: '*' } }, (g) => g.get('/x', () => 'ok'));
    });
    const hono = buildHonoApp(await bootApp(), [table]);
    const granted = await hono.request('/granted/x', { headers: { origin: 'https://any.example.org' } });
    expect(granted.status).toBe(401);
    expect(granted.headers.get('access-control-allow-origin')).toBe('*');
    expect(await granted.json()).toMatchObject({ error: { code: 'test.key.missing' } });
    const plain = await hono.request('/plain/x', { headers: { origin: 'https://any.example.org' } });
    expect(plain.status).toBe(401);
    expect(plain.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('sends the grant of config on the answer of a global middleware that throws', async () => {
    const app = await bootApp({ http: { cors: { origins: ['https://app.example.com'], grantErrors: true } } });
    app.instance(HTTP_MIDDLEWARE, [refuse]);
    const res = await buildHonoApp(app, [routes((r) => r.get('/plain', () => 'ok'))]).request('/plain', { headers: { origin: 'https://app.example.com' } });
    expect(res.status).toBe(401);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://app.example.com');
  });
});

describe('cors path rules of config', () => {
  async function pathApp() {
    const rules = [
      { paths: ['/v1/notifications/'], origins: ['https://app.example.com'], credentials: true },
      { paths: ['/v1/'], origins: '*', exposeHeaders: ['ratelimit', 'retry-after'], ungranted: 'empty' },
      { paths: ['/admin/'], origins: [], ungranted: 'empty' },
    ];
    const table = routes((r) => {
      r.get('/v1/items', () => 'ok');
      r.get('/v1/notifications/list', () => 'ok');
      r.get('/admin/state', () => 'ok');
      r.get('/other', () => 'ok');
    });
    return buildHonoApp(await bootApp({ http: { corsRules: rules } }), [table]);
  }

  it('applies the first rule whose prefix matches the request path', async () => {
    const hono = await pathApp();
    const open = await hono.request('/v1/items', { headers: { origin: 'https://any.example.org' } });
    expect(open.headers.get('access-control-allow-origin')).toBe('*');
    expect(open.headers.get('access-control-expose-headers')).toBe('ratelimit, retry-after');
    const cookie = await hono.request('/v1/notifications/list', { headers: { origin: 'https://app.example.com' } });
    expect(cookie.headers.get('access-control-allow-origin')).toBe('https://app.example.com');
    expect(cookie.headers.get('access-control-allow-credentials')).toBe('true');
  });

  it('sends no grant on a path that no rule matches or that a rule with no origins holds', async () => {
    const hono = await pathApp();
    const other = await hono.request('/other', { headers: { origin: 'https://app.example.com' } });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
    const admin = await hono.request('/admin/state', preflight('https://app.example.com'));
    expect(admin.status).toBe(204);
    expect(admin.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('gives a path that no rule matches the rule of config http.cors', async () => {
    const app = await bootApp({ http: { cors: { origins: ['https://app.example.com'] }, corsRules: [{ paths: ['/v1/'], origins: '*' }] } });
    const hono = buildHonoApp(app, [routes((r) => r.get('/other', () => 'ok'))]);
    const res = await hono.request('/other', { headers: { origin: 'https://app.example.com' } });
    expect(res.headers.get('access-control-allow-origin')).toBe('https://app.example.com');
  });

  it('answers a preflight of a path with no route through the matching rule', async () => {
    const res = await (await pathApp()).request('/v1/unknown', preflight('https://any.example.org'));
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('refuses a path rule with no paths at boot', async () => {
    await expect(bootApp({ http: { corsRules: [{ paths: [], origins: '*' }] } })).rejects.toMatchObject({ message: expect.stringContaining('http.corsRules.0.paths') });
  });
});
