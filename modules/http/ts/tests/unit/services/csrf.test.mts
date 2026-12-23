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

describe("csrf: 'origin' options", () => {
  const write = (url: string, origin: string) => ({ url, init: { method: 'POST', headers: { ...json, origin }, body: '{}' } });
  const status = async (hono: Awaited<ReturnType<typeof originApp>>, req: ReturnType<typeof write>) => (await hono.request(req.url, req.init)).status;

  it('takes the origins of config http.csrfOrigin in place of the CORS origins', async () => {
    const hono = await originApp({ cors: { origins: ['https://cors.example.com'] }, csrfOrigin: { origins: ['https://client.example.com'] } });
    expect(await status(hono, write('https://api.example.com/api/items', 'https://client.example.com'))).toBe(200);
    expect(await status(hono, write('https://api.example.com/api/items', 'https://cors.example.com'))).toBe(403);
  });

  it('refuses an origin of the request host when sameHost is false', async () => {
    const hono = await originApp({ csrfOrigin: { sameHost: false, origins: ['https://admin.example.com'] } });
    expect(await status(hono, write('https://api.example.com/api/items', 'https://api.example.com'))).toBe(403);
    expect(await status(hono, write('https://api.example.com/api/items', 'https://admin.example.com'))).toBe(200);
  });

  it('admits an origin of an https host only with the https scheme', async () => {
    const hono = await originApp({ csrfOrigin: { httpsHosts: ['admin.example.com'] } });
    expect(await status(hono, write('http://admin.example.com/api/items', 'http://admin.example.com'))).toBe(403);
    expect(await status(hono, write('https://admin.example.com/api/items', 'https://admin.example.com'))).toBe(200);
  });

  it('applies the csrfOrigin keys of a route group over config', async () => {
    const table = routes((r) => {
      r.group({ csrf: 'origin', csrfOrigin: { sameHost: false, origins: ['https://admin.example.com'] } }, (g) => g.post('/admin/items', () => ({ ok: true })));
      r.group({ csrf: 'origin' }, (g) => g.post('/api/items', () => ({ ok: true })));
    });
    const hono = buildHonoApp(await bootApp({ http: { csrf: false, csrfOrigin: { origins: ['https://client.example.com'] } } }), [table]);
    expect(await status(hono, write('https://api.example.com/admin/items', 'https://client.example.com'))).toBe(403);
    expect(await status(hono, write('https://api.example.com/admin/items', 'https://admin.example.com'))).toBe(200);
    expect(await status(hono, write('https://api.example.com/api/items', 'https://client.example.com'))).toBe(200);
    expect(await status(hono, write('https://api.example.com/api/items', 'https://api.example.com'))).toBe(200);
  });

  it('takes the origins of the CORS path rule of the route', async () => {
    const hono = await originApp({ corsRules: [{ paths: ['/api/'], origins: ['https://client.example.com'] }] });
    expect(await status(hono, write('https://api.example.com/api/items', 'https://client.example.com'))).toBe(200);
  });
});

describe("csrf: 'origin' of an upload handler", () => {
  const upload = { body: 'raw' as const, upload: 'multipart', handle: () => ({ ok: true }) };

  async function send(headers: Record<string, string>, path = '/files'): Promise<[number, string | undefined]> {
    const table = routes((r) =>
      r.group({ csrf: 'origin' }, (g) => {
        g.post('/files', upload);
        g.post('/raw', { body: 'raw', handle: () => ({ ok: true }) });
      }),
    );
    const hono = buildHonoApp(await bootApp({ http: { csrf: false } }), [table]);
    const res = await hono.request(`https://app.example.com${path}`, { method: 'POST', headers: { 'content-type': 'image/png', ...headers }, body: 'png' });
    return [res.status, ((await res.json()) as { error?: { code: string } }).error?.code];
  }

  it('takes a file of any type from the own origin', async () => {
    expect(await send({ origin: 'https://app.example.com' })).toEqual([200, undefined]);
    expect(await send({ 'sec-fetch-site': 'same-origin' })).toEqual([200, undefined]);
  });

  it('refuses a file that names no origin, because a cross-site form sends one without a preflight', async () => {
    expect(await send({})).toEqual([403, 'http.csrf.origin']);
    expect(await send({ 'sec-fetch-site': 'none' })).toEqual([403, 'http.csrf.origin']);
    expect(await send({ origin: 'https://evil.test' })).toEqual([403, 'http.csrf.origin']);
  });

  it('keeps the JSON rule of a raw handler that declares no upload', async () => {
    expect(await send({ origin: 'https://app.example.com' }, '/raw')).toEqual([415, 'http.csrf.media_type']);
  });
});
