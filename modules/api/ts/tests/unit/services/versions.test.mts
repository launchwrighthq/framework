import { routes } from '@launchwrighthq/http';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCatalogue, clientName, endpoint, renderClient, tagOf, z } from '../../../src/index.mts';
import { bearer, bootApi, EDITOR, type TestApi } from '../../support/api.mts';

let api: TestApi;
// A test of the generated text starts no app.
afterEach(async () => (api as TestApi | undefined)?.close());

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

describe('a version without a path segment', () => {
  const list = endpoint({ summary: 'List tags', output: z.object({ ok: z.boolean() }), permission: null, handle: () => ({ ok: true }) });
  const table = routes((r) => {
    r.group({ prefix: '/api' }, (g) => {
      g.api({ version: 'v0', path: false }, (a) => {
        a.get('/tags', list);
        a.get('/v0/tags', list, { id: 'old.tags' });
      });
      g.api({ version: 'v3' }, (a) => a.get('/tags', list));
    });
  });

  it('serves the route at its bare path and lists it in the OpenAPI document of the version', async () => {
    api = await bootApi({}, 'test', [table]);
    expect((await api.hono.request('/api/tags')).status).toBe(200);
    expect((await api.hono.request('/api/v3/tags')).status).toBe(200);
    const doc = (await (await api.hono.request('/openapi/v0.json')).json()) as { paths: object };
    expect(Object.keys(doc.paths)).toEqual(['/api/tags', '/api/v0/tags']);
  });

  it('links to the same path with the segment of the replacement at its place', async () => {
    api = await bootApi({ api: { versions: { v0: { status: 'deprecated', replacement: 'v3' } } } }, 'test', [table]);
    const link = async (path: string): Promise<string | null> => (await api.hono.request(path)).headers.get('link');
    expect(await link('/api/tags')).toBe('</api/v3/tags>; rel="successor-version"');
    expect(await link('/api/v0/tags')).toBe('</api/v3/v0/tags>; rel="successor-version"');
  });

  it('links to the path of the request under a prefix with a parameter', async () => {
    const orgs = routes((r) =>
      r.group({ prefix: '/orgs/:org' }, (g) =>
        g.api({ version: 'v0', path: false }, (a) => {
          a.get('/notes', list, { id: 'org.notes' });
          a.get('/', list, { id: 'org.root' });
        }),
      ),
    );
    api = await bootApi({ api: { versions: { v0: { status: 'deprecated', replacement: 'v3' } } } }, 'test', [orgs]);
    const link = async (path: string): Promise<string | null> => (await api.hono.request(path)).headers.get('link');
    expect(await link('/orgs/a/notes')).toBe('</orgs/a/v3/notes>; rel="successor-version"');
    expect(await link('/orgs/a-long-name/notes')).toBe('</orgs/a-long-name/v3/notes>; rel="successor-version"');
    expect(await link('/orgs/a')).toBe('</orgs/a/v3>; rel="successor-version"');
  });

  it('gives the client and the docs the names of a versioned path', () => {
    const cat = buildCatalogue([table]);
    const [bare, , versioned] = cat.entries;
    expect([clientName(bare!), clientName(versioned!)]).toEqual([['tags', 'list'], ['tags', 'list']]);
    expect([tagOf(bare!), tagOf(versioned!)]).toEqual(['tags', 'tags']);
    const text = renderClient(cat);
    expect(text).toContain(`call(opts, 'GET', "/api/tags", input, options)`);
    expect(text).toContain('export function v0TagsList(');
  });
});
