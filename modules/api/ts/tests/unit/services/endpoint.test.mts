import { DB } from '@launchwrighthq/db';
import { routes } from '@launchwrighthq/http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiIdempotency, endpoint, isEndpoint, openApiDocument, toolOf, z } from '../../../src/index.mts';
import { gate, gatedTable } from '../../support/gated-routes.mts';
import table, { publishNote, store } from '../../support/routes.mts';
import { AUDIT, bearer, bootApi, EDITOR, json, READER, T1, type TestApi } from '../../support/api.mts';

let api: TestApi;
let editorKey: string;

beforeEach(async () => {
  api = await bootApi();
  editorKey = await api.key(EDITOR, ['notes.read', 'notes.write', 'notes.publish']);
});
afterEach(async () => api.close());

describe('endpoint()', () => {
  it('gives { ...meta, handle }, and the route table keeps the object', () => {
    expect(isEndpoint(publishNote)).toBe(true);
    expect(publishNote).toMatchObject({ summary: 'Publish a note', permission: 'notes.publish', mcp: { confirm: true } });
    expect(typeof publishNote.handle).toBe('function');
    expect(table.routes.find((r) => r.path === '/v1/notes/:id/publish')?.handler).toBe(publishNote);
  });

  it('refuses a malformed permission at once', () => {
    expect(() => endpoint({ summary: 'x', permission: 'Bad', handle: () => null })).toThrow(expect.objectContaining({ code: 'api.endpoint.permission' }));
  });

  it('parses number fields of the query from text', async () => {
    const res = await api.hono.request('/v1/notes?page=2&q=Wel', { headers: bearer(editorKey) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [{ id: 'c1', name: 'Welcome', status: 'draft' }], page: 2 });
  });

  it('takes a number of the query as a plain decimal only', async () => {
    await api.close();
    const echo = endpoint({ summary: 'Echo', input: z.object({ n: z.number() }), permission: null, handle: ({ input }) => input });
    api = await bootApi({}, 'test', [routes((r) => r.api({ version: 'v1' }, (a) => a.get('/echo', echo)))]);
    const ask = async (n: string): Promise<unknown> => {
      const res = await api.hono.request(`/v1/echo?n=${encodeURIComponent(n)}`);
      return res.status === 200 ? ((await res.json()) as { n: number }).n : res.status;
    };
    const taken = ['12', '-3', '0.5', '-0.25', '007'];
    expect(await Promise.all(taken.map(ask))).toEqual([12, -3, 0.5, -0.25, 7]);
    const refused = ['1e3', '0x10', '0b1', '0o7', '+5', ' 5', '5 ', '.5', '5.', '1,5', '1_000', 'Infinity', 'NaN', '', '9'.repeat(400)];
    expect(await Promise.all(refused.map(ask))).toEqual(refused.map(() => 400));
  });

  it('answers 400 with field errors for a bad input', async () => {
    const res = await api.hono.request('/v1/notes', json({ name: 'a' }, bearer(editorKey)));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string; fields: Record<string, string[]> } };
    expect(body.error.code).toBe('api.input.invalid');
    expect(Object.keys(body.error.fields)).toEqual(['name']);
    const page = await api.hono.request('/v1/notes?page=0', { headers: bearer(editorKey) });
    expect(((await page.json()) as { error: { fields: object } }).error.fields).toHaveProperty('page');
  });

  it('answers 403 to a reader key on a publish endpoint', async () => {
    const key = await api.key(READER, ['notes.read']);
    const res = await api.hono.request('/v1/notes/c1/publish', json({}, bearer(key)));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('api.scope.missing');
  });

  it('answers 403 when the key scopes leave the permission out, even if the user holds it', async () => {
    const key = await api.key(EDITOR, ['notes.read']);
    const res = await api.hono.request('/v1/notes/c1/publish', json({}, bearer(key)));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('api.scope.missing');
  });

  it('answers 403 api.permission.denied when the role lost the leaf after the key was made', async () => {
    const key = await api.key(READER, ['notes.read']);
    const rbac = (await import('@launchwrighthq/rbac')).RBAC;
    const reader = (await api.app.get(rbac).rolesOf(READER.userId, T1))[0];
    await api.app.get(rbac).revoke({ userId: 'seed', tenantId: T1, via: 'system' }, reader?.id ?? '', ['notes.read']);
    const res = await api.hono.request('/v1/notes/c1', { headers: bearer(key) });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('api.permission.denied');
  });

  it('writes an audit row with the before and after state and the api-key channel', async () => {
    const res = await api.hono.request('/v1/notes/c1/publish', json({}, bearer(editorKey)));
    expect(res.status).toBe(200);
    expect(store.rows.get('c1')?.status).toBe('published');
    const [row] = (await api.app.get(AUDIT).query({ tenantId: T1, limit: 5 })).rows;
    expect(row).toMatchObject({
      actorId: EDITOR.userId,
      via: 'api-key',
      action: 'notes.publish',
      entity: 'notes',
      entityId: 'c1',
      before: { status: 'draft' },
      after: { status: 'published' },
    });
  });

  it('takes the audit entity id of a create from the result', async () => {
    await api.hono.request('/v1/notes', json({ name: 'Sage' }, bearer(editorKey)));
    const [row] = (await api.app.get(AUDIT).query({ tenantId: T1, limit: 5 })).rows;
    expect(row).toMatchObject({ action: 'notes.write', entityId: 'n1', before: null });
  });

  it('checks the output in a test env and answers 500', async () => {
    const res = await api.hono.request('/v1/broken', { headers: bearer(editorKey) });
    expect(res.status).toBe(500);
  });

  it('skips the output check in production', async () => {
    await api.close();
    api = await bootApi({}, 'production');
    const key = await api.key(EDITOR, []);
    expect((await api.hono.request('/v1/broken', { headers: bearer(key) })).status).toBe(200);
  });

  it('counts the rate limit per caller', async () => {
    const other = await api.key(READER, []);
    for (let i = 0; i < 3; i += 1) expect((await api.hono.request('/v1/notes', { headers: bearer(editorKey) })).status).toBe(200);
    const over = await api.hono.request('/v1/notes', { headers: bearer(editorKey) });
    expect(over.status).toBe(429);
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await api.hono.request('/v1/notes', { headers: bearer(other) })).status).toBe(200);
  });

  it('applies the per-caller bucket of config api.rateLimit to every endpoint', async () => {
    await api.close();
    api = await bootApi({ api: { rateLimit: '2/min' } });
    expect((await api.hono.request('/v1/ping')).status).toBe(200);
    expect((await api.hono.request('/v1/ping')).status).toBe(200);
    expect((await api.hono.request('/v1/ping')).status).toBe(429);
  });

  it('sends Deprecation for a deprecated endpoint', async () => {
    const res = await api.hono.request('/v2/notes', { headers: bearer(editorKey) });
    expect(res.status).toBe(200);
    expect(res.headers.get('deprecation')).toBe('true');
  });

  it('accepts a public endpoint without auth', async () => {
    expect(await (await api.hono.request('/v1/ping')).json()).toEqual({ ok: true });
  });

  it('types the handler input from the schema', () => {
    const e = endpoint({
      summary: 'typed',
      input: z.object({ n: z.number() }),
      output: z.object({ doubled: z.number() }),
      permission: null,
      handle: ({ input }) => ({ doubled: input.n * 2 }),
    });
    expect(e.def.handle({ input: { n: 2 }, ctx: undefined as never })).toEqual({ doubled: 4 });
  });
});

describe('endpoint() title, meta and gate', () => {
  it('keeps title and meta on the endpoint, and leaves both out by default', () => {
    const e = endpoint({ title: 'Make a note', summary: 'Makes a note.', meta: { group: 'notes', since: 2 }, permission: null, handle: () => null });
    expect(e).toMatchObject({ title: 'Make a note', summary: 'Makes a note.', meta: { group: 'notes', since: 2 } });
    expect('title' in publishNote).toBe(false);
    expect('meta' in publishNote).toBe(false);
  });

  it('runs the gate after the scope and permission checks and before the input parse', async () => {
    const gated = await bootApi({}, 'test', [gatedTable]);
    try {
      gate.calls = 0;
      gate.refuse = true;
      const reader = await gated.key(READER, ['notes.read']);
      const scoped = await gated.hono.request('/v1/gated', json({ name: 'Sage' }, bearer(reader)));
      expect(((await scoped.json()) as { error: { code: string } }).error.code).toBe('api.scope.missing');
      expect(gate.calls).toBe(0);
      const editor = await gated.key(EDITOR, ['notes.write']);
      const refused = await gated.hono.request('/v1/gated', json({ name: 'a' }, bearer(editor)));
      expect(refused.status).toBe(403);
      expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('account.pending');
      expect(gate.calls).toBe(1);
      gate.refuse = false;
      const invalid = await gated.hono.request('/v1/gated', json({ name: 'a' }, bearer(editor)));
      expect(((await invalid.json()) as { error: { code: string } }).error.code).toBe('api.input.invalid');
      const done = await gated.hono.request('/v1/gated', json({ name: 'Sage' }, bearer(editor)));
      expect(await done.json()).toEqual({ id: 'g1', name: 'Sage', status: 'draft' });
    } finally {
      gate.refuse = false;
      await gated.close();
    }
  });
});

const sends = { keys: [] as Array<string | null> };

const sendNote = endpoint({
  summary: 'Send a note',
  input: z.object({ name: z.string(), idempotencyKey: z.string().optional() }),
  permission: 'notes.write',
  idempotency: false,
  mcp: true,
  handle: ({ input, ctx }) => {
    sends.keys.push(input.idempotencyKey ?? ctx.req.headers.get('idempotency-key'));
    return { sent: sends.keys.length };
  },
});

const sendTable = routes((r) => r.api({ version: 'v1', auth: 'api-key' }, (a) => a.post('/sends', sendNote)));

describe('endpoint() idempotency: false', () => {
  beforeEach(async () => {
    sends.keys = [];
    await api.close();
    api = await bootApi({}, 'test', [sendTable]);
    editorKey = await api.key(EDITOR, ['notes.write']);
  });

  it('runs each request and leaves the Idempotency-Key header to the handler', async () => {
    const post = async (): Promise<Response> => api.hono.request('/v1/sends', json({ name: 'a' }, bearer(editorKey, { 'idempotency-key': 'k-1' })));
    const first = await post();
    const second = await post();
    expect([await first.json(), await second.json(), second.headers.get('idempotent-replayed')]).toEqual([{ sent: 1 }, { sent: 2 }, null]);
    expect(sends.keys).toEqual(['k-1', 'k-1']);
    expect(await api.app.get(DB).select().from(apiIdempotency)).toEqual([]);
  });

  it('gives the MCP tool no idempotencyKey argument and passes the argument to the input', async () => {
    const entry = api.catalogue.tool('post_v1_sends');
    expect(toolOf(entry!).inputSchema.properties).toEqual({ name: { type: 'string' }, idempotencyKey: { type: 'string' } });
    const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'post_v1_sends', arguments: { name: 'a', idempotencyKey: 'm-1' } } };
    await api.hono.request('/mcp', json(call, bearer(editorKey)));
    await api.hono.request('/mcp', json(call, bearer(editorKey)));
    expect(sends.keys).toEqual(['m-1', 'm-1']);
  });

  it('documents no Idempotency-Key header and no 422 in OpenAPI', () => {
    type Op = { parameters?: Array<{ name: string }>; responses: Record<string, unknown> };
    const doc = openApiDocument(api.catalogue, 'v1', { title: 'API', baseUrl: 'https://api.example.com' }) as { paths: Record<string, Record<string, Op>> };
    const keyed = (op: Op | undefined): [boolean, boolean] => [op?.parameters?.some((p) => p.name === 'Idempotency-Key') ?? false, '422' in (op?.responses ?? {})];
    expect([keyed(doc.paths['/v1/sends']?.post), keyed(doc.paths['/v1/notes']?.post)]).toEqual([
      [false, false],
      [true, true],
    ]);
  });
});
