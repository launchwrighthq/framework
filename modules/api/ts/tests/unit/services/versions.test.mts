import { afterEach, describe, expect, it } from 'vitest';
import { bearer, bootApi, EDITOR, type TestApi } from '../../support/api.mts';

let api: TestApi;
afterEach(async () => api.close());

describe('API versions', () => {
  it('answers 410 with a link to the replacement for a retired version', async () => {
    api = await bootApi({ api: { versions: { v1: { status: 'retired', replacement: 'v2' } } } });
    const key = await api.key(EDITOR, ['notes.read']);
    const res = await api.hono.request('/v1/notes?page=1', { headers: bearer(key) });
    expect(res.status).toBe(410);
    expect(res.headers.get('link')).toBe('</v2/notes>; rel="successor-version"');
    expect(await res.json()).toEqual({ error: { code: 'api.version.retired', message: 'API v1 is retired. Use /v2/notes.', replacement: '/v2/notes' } });
    expect((await api.hono.request('/v1/ping')).status).toBe(410);
    expect((await api.hono.request('/v2/notes', { headers: bearer(key) })).status).toBe(200);
    expect((await api.hono.request('/openapi/v1.json')).status).toBe(404);
  });

  it('links a retired version to a replacement URL as it is', async () => {
    api = await bootApi({ api: { versions: { v1: { status: 'retired', replacement: 'https://docs.example.com/migrate' } } } });
    const res = await api.hono.request('/v1/ping');
    expect(res.headers.get('link')).toBe('<https://docs.example.com/migrate>; rel="successor-version"');
  });

  it('sends Deprecation, Sunset and Link for a deprecated version', async () => {
    api = await bootApi({ api: { versions: { v1: { status: 'deprecated', deprecatedAt: '2026-11-01T00:00:00Z', sunset: '2027-06-30T00:00:00Z', replacement: 'v2' } } } });
    const res = await api.hono.request('/v1/ping');
    expect(res.status).toBe(200);
    expect(res.headers.get('deprecation')).toBe(`@${Date.parse('2026-11-01T00:00:00Z') / 1000}`);
    expect(res.headers.get('sunset')).toBe('Wed, 30 Jun 2027 00:00:00 GMT');
    expect(res.headers.get('link')).toBe('</v2/ping>; rel="successor-version"');
    const doc = (await (await api.hono.request('/openapi/v1.json')).json()) as { info: Record<string, unknown>; paths: Record<string, Record<string, { deprecated?: boolean }>> };
    expect(doc.info['x-sunset']).toBe('2027-06-30T00:00:00Z');
    expect(doc.paths['/v1/ping']?.get?.deprecated).toBe(true);
  });

  it('sends no version headers for an active version or a route outside r.api()', async () => {
    api = await bootApi({ api: { versions: { v2: { status: 'deprecated' } } } });
    const res = await api.hono.request('/v1/ping');
    expect(res.headers.get('deprecation')).toBeNull();
    expect((await api.hono.request('/llms.txt')).headers.get('deprecation')).toBeNull();
  });
});
