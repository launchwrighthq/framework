import { describe, expect, it } from 'vitest';
import { buildHonoApp, routes } from '../../../src/index.mts';
import { bootApp } from '../../support/boot.mts';

const json = { 'content-type': 'application/json' };

async function originApp(extra: Record<string, unknown> = {}) {
  const table = routes((r) => {
    r.group({ csrf: 'origin' }, (g) => g.post('/api/items', () => ({ ok: true })));
    r.post('/legacy', () => ({ ok: true }));
  });
  return buildHonoApp(await bootApp({ http: { csrf: false, ...extra } }), [table]);
}

describe("csrf: 'origin'", () => {
  it('passes a JSON write from the same origin or with no Origin header', async () => {
    const hono = await originApp();
    const same = await hono.request('https://app.example.com/api/items', { method: 'POST', headers: { ...json, origin: 'https://app.example.com' }, body: '{}' });
    expect(same.status).toBe(200);
    const native = await hono.request('https://app.example.com/api/items', { method: 'POST', headers: json, body: '{}' });
    expect(native.status).toBe(200);
  });

  it('refuses a write from a foreign origin with 403', async () => {
    const hono = await originApp();
    const res = await hono.request('https://app.example.com/api/items', { method: 'POST', headers: { ...json, origin: 'https://evil.test' }, body: '{}' });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: 'http.csrf.origin' } });
    const nullOrigin = await hono.request('https://app.example.com/api/items', { method: 'POST', headers: { ...json, origin: 'null' }, body: '{}' });
    expect(nullOrigin.status).toBe(403);
  });

  it('refuses a cross-site fetch metadata header with 403', async () => {
    const hono = await originApp();
    const res = await hono.request('https://app.example.com/api/items', { method: 'POST', headers: { ...json, 'sec-fetch-site': 'cross-site' }, body: '{}' });
    expect(res.status).toBe(403);
  });

  it('refuses a form body with 415', async () => {
    const hono = await originApp();
    const res = await hono.request('https://app.example.com/api/items', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://app.example.com' },
      body: 'a=1',
    });
    expect(res.status).toBe(415);
    expect(await res.json()).toMatchObject({ error: { code: 'http.csrf.media_type' } });
  });

  it('allows the origins of the CORS list to write', async () => {
    const hono = await originApp({ cors: { origins: ['https://admin.example.com'] } });
    const res = await hono.request('https://api.example.com/api/items', { method: 'POST', headers: { ...json, origin: 'https://admin.example.com' }, body: '{}' });
    expect(res.status).toBe(200);
  });

  it('applies to every route when config http.csrf is origin', async () => {
    const hono = await originApp({ csrf: 'origin' });
    const res = await hono.request('https://app.example.com/legacy', { method: 'POST', headers: { ...json, origin: 'https://evil.test' }, body: '{}' });
    expect(res.status).toBe(403);
  });
});
