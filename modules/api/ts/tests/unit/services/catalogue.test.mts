import { routes } from '@launchwrighthq/http';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCatalogue, docsPages, endpoint, llmsTxt, openApiDocument, z } from '../../../src/index.mts';
import table from '../../support/routes.mts';
import { bootApi, type TestApi } from '../../support/api.mts';

let api: TestApi | undefined;
afterEach(async () => api?.close());

describe('buildCatalogue', () => {
  it('collects every endpoint route with path, method, version and tool', () => {
    const cat = buildCatalogue([table]);
    expect(cat.versions).toEqual(['v1', 'v2']);
    expect(cat.entries.map((e) => `${e.method} ${e.path} ${e.version} ${e.tool}`)).toEqual([
      'GET /v1/notes v1 get_v1_notes',
      'GET /v1/notes/:id v1 get_v1_notes_id',
      'POST /v1/notes v1 post_v1_notes',
      'POST /v1/notes/:id/publish v1 post_v1_notes_id_publish',
      'GET /v1/broken v1 get_v1_broken',
      'GET /v1/ping v1 get_v1_ping',
      'GET /v2/notes v2 get_v2_notes',
    ]);
    expect(cat.tool('get_v1_notes_id')?.params).toEqual(['id']);
  });

  it('leaves out plain handlers and refuses two entries with one tool name', () => {
    const e = endpoint({ summary: 'x', permission: null, mcp: { name: 'same' }, handle: () => null });
    expect(buildCatalogue([routes((r) => r.get('/plain', () => 'x'))]).entries).toEqual([]);
    const twice = routes((r) => {
      r.get('/a', e);
      r.get('/b', e);
    });
    expect(() => buildCatalogue([twice])).toThrow(expect.objectContaining({ code: 'api.catalogue.duplicate' }));
  });
});

describe('OpenAPI', () => {
  it('builds an OpenAPI 3.1 document per version', () => {
    const doc = openApiDocument(buildCatalogue([table]), 'v1', { title: 'Test API', baseUrl: 'https://api.example.com' }) as {
      openapi: string;
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths).sort()).toEqual(['/v1/broken', '/v1/notes', '/v1/notes/{id}', '/v1/notes/{id}/publish', '/v1/ping']);
    const list = doc.paths['/v1/notes']?.get as { parameters: Array<{ name: string; in: string; required: boolean }>; security: unknown };
    expect(list.parameters).toEqual([
      expect.objectContaining({ name: 'q', in: 'query', required: false }),
      expect.objectContaining({ name: 'page', in: 'query', required: false }),
    ]);
    expect(list.security).toEqual([{ apiKey: [] }]);
    const create = doc.paths['/v1/notes']?.post as Record<string, any>;
    expect(create.requestBody.content['application/json'].schema).toMatchObject({ type: 'object', properties: { name: { type: 'string', minLength: 2 } }, required: ['name'] });
    expect(create.parameters).toEqual([expect.objectContaining({ name: 'Idempotency-Key', in: 'header' })]);
    expect(create.responses[200].content['application/json'].schema).toMatchObject({ type: 'object', required: ['id', 'name', 'status'] });
    const publish = doc.paths['/v1/notes/{id}/publish']?.post as Record<string, any>;
    expect(publish['x-mcp-tool']).toEqual({ name: 'post_v1_notes_id_publish', confirm: true });
    expect(publish.requestBody).toBeUndefined();
    expect(publish.parameters[0]).toMatchObject({ name: 'id', in: 'path', required: true });
    expect(publish['x-permission']).toBe('notes.publish');
  });

  it('serves GET /openapi/:version.json and 404 for an unknown version', async () => {
    api = await bootApi({ api: { title: 'Fixture API', baseUrl: 'https://api.example.com' } });
    const res = await api.hono.request('/openapi/v2.json');
    expect(res.status).toBe(200);
    const doc = (await res.json()) as { info: { title: string; version: string }; servers: unknown; paths: Record<string, Record<string, { deprecated?: boolean }>> };
    expect(doc.info).toEqual({ title: 'Fixture API', version: 'v2' });
    expect(doc.servers).toEqual([{ url: 'https://api.example.com' }]);
    expect(doc.paths['/v2/notes']?.get?.deprecated).toBe(true);
    expect((await api.hono.request('/openapi/v9.json')).status).toBe(404);
    expect((await api.hono.request('/openapi/v1.yaml')).status).toBe(404);
  });
});

describe('docs and llms.txt', () => {
  it('gives one Markdown page per endpoint', () => {
    const pages = docsPages(buildCatalogue([table]));
    const publish = pages.find((p) => p.tool === 'post_v1_notes_id_publish');
    expect(publish).toMatchObject({ version: 'v1', group: 'notes', method: 'POST', permission: 'notes.publish' });
    expect(publish?.markdown).toContain('`POST /v1/notes/:id/publish`');
    expect(publish?.markdown).toContain('needs `confirm: true`');
    expect(publish?.markdown).toContain('| `id` | string | yes |');
    const list = pages.find((p) => p.tool === 'get_v1_notes');
    expect(list?.markdown).toContain('| `q` | string | no | A name filter |');
  });

  it('serves the version reference, the endpoint page and llms.txt', async () => {
    api = await bootApi({ api: { title: 'Fixture API', description: 'Notes and more.', baseUrl: 'https://api.example.com' } });
    const ref = await api.hono.request('/docs/v1.md');
    expect(ref.headers.get('content-type')).toContain('text/markdown');
    const text = await ref.text();
    expect(text).toContain('# Fixture API v1');
    expect(text).toContain('### Publish a note');
    const page = await api.hono.request('/docs/v1/get_v1_notes_id.md');
    expect(await page.text()).toContain('# Get a note');
    expect((await api.hono.request('/docs/v2/get_v1_notes_id.md')).status).toBe(404);
    const llms = await (await api.hono.request('/llms.txt')).text();
    expect(llms).toContain('# Fixture API\n\n> Notes and more.');
    expect(llms).toContain('- [OpenAPI document](https://api.example.com/openapi/v1.json)');
    expect(llms).toContain('- [Publish a note](https://api.example.com/docs/v1/post_v1_notes_id_publish.md): `POST /v1/notes/:id/publish`');
  });

  it('leaves a retired version out of llms.txt', () => {
    const text = llmsTxt(buildCatalogue([table]), { title: 'T', baseUrl: 'https://x', versions: { v1: { status: 'retired' } } });
    expect(text).not.toContain('## v1');
    expect(text).toContain('## v2');
  });

  it('moves the api routes with api.routes.prefix', async () => {
    api = await bootApi({ api: { baseUrl: 'https://api.example.com', routes: { prefix: '/_api', disable: ['llms'] } } });
    expect((await api.hono.request('/_api/openapi/v1.json')).status).toBe(200);
    expect((await api.hono.request('/openapi/v1.json')).status).toBe(404);
    expect((await api.hono.request('/_api/llms.txt')).status).toBe(404);
    const ref = await (await api.hono.request('/_api/docs/v1.md')).text();
    expect(ref).toContain('# API v1');
  });
});

describe('input schemas', () => {
  it('puts a non-object body in requestBody as it is', () => {
    const e = endpoint({ summary: 'x', input: z.array(z.string()), permission: null, handle: () => null });
    const doc = openApiDocument(buildCatalogue([routes((r) => r.api({ version: 'v1' }, (a) => a.post('/tags', e)))]), 'v1', { title: 'T', baseUrl: '/' }) as Record<string, any>;
    expect(doc.paths['/v1/tags'].post.requestBody.content['application/json'].schema).toMatchObject({ type: 'array' });
  });
});
