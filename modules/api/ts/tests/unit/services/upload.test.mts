// Endpoints that take a file: the server leaves the body to the handler, and the OpenAPI document
// and the generated clients name the media type.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DB } from '@launchwrighthq/db';
import { routes } from '@launchwrighthq/http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiIdempotency, buildCatalogue, endpoint, endpointMarkdown, openApiDocument, renderClient, renderPythonClient } from '../../../src/index.mts';
import { bearer, bootApi, EDITOR, type TestApi } from '../../support/api.mts';
import uploadTable, { postForm } from '../../support/upload-routes.mts';

const catalogue = buildCatalogue([uploadTable]);
let api: TestApi;
let key: string;
let dir: string;
let client: any;

beforeAll(async () => {
  api = await bootApi({}, 'test', [uploadTable]);
  key = await api.key(EDITOR, ['notes.write']);
  dir = await mkdtemp(join(tmpdir(), 'lw-api-upload-'));
  const file = join(dir, 'upload.gen.mts');
  await writeFile(file, renderClient(catalogue));
  const mod = (await import(pathToFileURL(file).href)) as { createClient: (o: unknown) => any };
  client = mod.createClient({ baseUrl: 'http://localhost', headers: () => bearer(key), fetch: (url: string, init: RequestInit) => api.hono.request(url, init) });
});
afterAll(async () => {
  await api.close();
  await rm(dir, { recursive: true, force: true });
});

describe('endpoint() upload', () => {
  it('sends a Blob as the body through the generated client, with the other input in the query', async () => {
    expect(await client.v1.files.replace(new Blob(['hello'], { type: 'image/png' }), { id: 'a 1', size: 2 })).toEqual({ id: 'a 1', size: 2, type: 'image/png', bytes: 5 });
    expect(await client.v1.files.replace(new Blob(['hi']), { id: 'b' })).toEqual({ id: 'b', size: null, type: 'application/octet-stream', bytes: 2 });
  });

  it('sends a FormData with its boundary', async () => {
    const form = new FormData();
    form.append('file', new Blob(['1']), 'a.txt');
    form.append('file', new Blob(['2']), 'b.txt');
    form.append('note', 'two');
    expect(await client.v1.forms.create(form)).toEqual({ files: 2, note: 'two' });
  });

  it('gives a JSON file to the handler and reads no input from it', async () => {
    const put = (body: string) => api.hono.request('/v1/files/a', { method: 'PUT', headers: bearer(key, { 'content-type': 'application/json' }), body });
    expect(await (await put('{"id":"other","size":9}')).json()).toMatchObject({ id: 'a', size: null, bytes: 23 });
    expect((await put('{nope')).status).toBe(200);
  });

  it('checks the permission before the handler and stores no idempotency key', async () => {
    const reader = await api.key(EDITOR, ['notes.read']);
    expect((await api.hono.request('/v1/files/a', { method: 'PUT', headers: bearer(reader), body: 'x' })).status).toBe(403);
    await api.hono.request('/v1/files/a', { method: 'PUT', headers: bearer(key, { 'idempotency-key': 'k' }), body: 'x' });
    expect(await api.app.get(DB).select().from(apiIdempotency)).toEqual([]);
  });

  it('names the media type in the OpenAPI document and in the docs', () => {
    const doc = openApiDocument(catalogue, 'v1', { title: 'API', baseUrl: '/' }) as { paths: Record<string, Record<string, any>> };
    const put = doc.paths['/v1/files/{id}']!.put;
    expect(put.requestBody).toEqual({ required: true, content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } });
    expect(put.parameters.map((p: { name: string; in: string }) => `${p.in} ${p.name}`)).toEqual(['path id', 'query size']);
    expect(Object.keys(doc.paths['/v1/forms']!.post.requestBody.content)).toEqual(['multipart/form-data']);
    expect(endpointMarkdown(catalogue.entries[0]!)).toContain('**Body (`application/octet-stream`)**');
  });

  it('gives the Python methods a content or a files argument', () => {
    const text = renderPythonClient(catalogue).replace(/\s+/g, ' ');
    expect(text).toContain('def replace(self, content: bytes | Iterable[bytes], data: Mapping[str, Any]) -> Any:');
    expect(text).toContain('return self._t.call("PUT", "/v1/files/:id", data, None, content=content)');
    expect(text).toContain('return self._t.call("POST", "/v1/forms", data, None, files=files)');
  });

  it('offers no idempotency key, because the module keeps none of an upload', () => {
    expect(renderClient(catalogue)).toContain("file: Blob, input: V1FilesReplaceInput, options?: Omit<CallOptions, 'idempotencyKey'>");
    expect(renderPythonClient(catalogue)).not.toContain('idempotency_key: str | None = None');
  });

  it('takes the form of a signed-in browser on a route with the origin check', async () => {
    const table = routes((r) => r.group({ csrf: 'origin' }, (g) => g.api({ version: 'v1' }, (a) => a.post('/session/forms', postForm))));
    const own = await bootApi({}, 'test', [table]);
    try {
      const send = async (headers: Record<string, string>): Promise<number> => {
        const body = new FormData();
        body.append('note', 'n');
        return (await own.hono.request('http://localhost/v1/session/forms', { method: 'POST', headers: { 'x-test-user': EDITOR.userId, ...headers }, body })).status;
      };
      expect([await send({ origin: 'http://localhost' }), await send({}), await send({ origin: 'https://evil.test' })]).toEqual([200, 403, 403]);
    } finally {
      await own.close();
    }
  });

  it('refuses an MCP tool, a stored key and a method without a body', () => {
    const declare = (more: object) => () => endpoint({ summary: 'x', permission: null, upload: 'binary', ...more, handle: () => null });
    for (const more of [{ mcp: true }, { idempotency: { minLength: 8 } }]) expect(declare(more)).toThrow(expect.objectContaining({ code: 'api.endpoint.upload' }));
    const get = routes((r) => r.api({ version: 'v1' }, (a) => a.get('/x', declare({})())));
    expect(() => buildCatalogue([get])).toThrow(expect.objectContaining({ code: 'api.catalogue.upload' }));
  });
});
