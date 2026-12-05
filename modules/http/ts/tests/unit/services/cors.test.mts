import { describe, expect, it } from 'vitest';
import { buildHonoApp, routes } from '../../../src/index.mts';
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
