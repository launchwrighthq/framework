import { describe, expect, it } from 'vitest';
import { buildHonoApp, routes } from '../../../src/index.mts';
import { bootApp } from '../../support/boot.mts';

const SECRET = 'edge-secret-0123456789';
const NEXT_SECRET = 'edge-secret-abcdefghij';

const table = routes((r) => {
  r.get('/api/me', ({ ctx }) => ({ host: ctx.host }));
  r.post('/tg/hook', () => 'ok', { csrf: false });
});

async function app(origin: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return buildHonoApp(await bootApp({ http: { origin, ...extra } }), [table]);
}

describe('originAuth', () => {
  it('refuses a request to a guarded path without the edge header', async () => {
    const hono = await app({ secrets: [SECRET] });
    const res = await hono.request('/api/me');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { code: 'http.origin.denied', message: 'The request did not come through the edge.' } });
  });

  it('passes a request with any of the configured secrets', async () => {
    const hono = await app({ secrets: [SECRET, NEXT_SECRET] });
    for (const value of [SECRET, NEXT_SECRET]) {
      expect((await hono.request('/api/me', { headers: { 'x-origin-auth': value } })).status).toBe(200);
    }
    expect((await hono.request('/api/me', { headers: { 'x-origin-auth': `${SECRET}x` } })).status).toBe(403);
  });

  it('lets exempt paths and the health route through without the header', async () => {
    const hono = await app({ secrets: [SECRET], exempt: ['/tg'] });
    expect((await hono.request('/tg/hook', { method: 'POST' })).status).toBe(200);
    expect((await hono.request('/health')).status).toBe(200);
  });

  it('lets the version route through without the header', async () => {
    const hono = await app({ secrets: [SECRET] });
    expect((await hono.request('/version')).status).toBe(200);
  });

  it('guards only the listed path prefixes', async () => {
    const hono = await app({ secrets: [SECRET], paths: ['/tg'] });
    expect((await hono.request('/api/me')).status).toBe(200);
    expect((await hono.request('/tg/hook', { method: 'POST' })).status).toBe(403);
  });

  it('reads a custom header name', async () => {
    const hono = await app({ header: 'x-edge-proof', secrets: [SECRET] });
    expect((await hono.request('/api/me', { headers: { 'x-edge-proof': SECRET } })).status).toBe(200);
  });

  it('refuses a secret shorter than 16 characters at boot', async () => {
    await expect(bootApp({ http: { origin: { secrets: ['short'] } } })).rejects.toMatchObject({ message: expect.stringContaining('http.origin.secrets.0') });
  });

  it('trusts X-Forwarded-Host only on a request with a valid secret', async () => {
    const hono = await app({ secrets: [SECRET], paths: ['/tg'] }, { forwardedHost: true });
    const signed = await hono.request('http://origin.internal/api/me', { headers: { 'x-origin-auth': SECRET, 'x-forwarded-host': 'Shop.Example.com' } });
    expect(await signed.json()).toEqual({ host: 'shop.example.com' });
    const unsigned = await hono.request('http://origin.internal/api/me', { headers: { 'x-forwarded-host': 'shop.example.com' } });
    expect(await unsigned.json()).toEqual({ host: 'origin.internal' });
  });
});
