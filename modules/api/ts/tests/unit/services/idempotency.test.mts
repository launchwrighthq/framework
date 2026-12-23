import { DB, TENANT_SCOPE } from '@launchwrighthq/db';
import { buildHonoApp, HttpError, routes } from '@launchwrighthq/http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiError, apiIdempotency, endpoint, IdempotencyStore, z } from '../../../src/index.mts';
import { store } from '../../support/routes.mts';
import { bearer, bootApi, EDITOR, json, T1, T2, tenantHost, type TestApi } from '../../support/api.mts';

let api: TestApi;
let key: string;
beforeEach(async () => {
  api = await bootApi();
  key = await api.key(EDITOR, ['notes.read', 'notes.write', 'notes.publish']);
});
afterEach(async () => api.close());

describe('Idempotency-Key', () => {
  it('runs a repeated request once and replays the stored response', async () => {
    const first = await api.hono.request('/v1/notes', json({ name: 'Sage' }, bearer(key, { 'idempotency-key': 'k-1' })));
    expect(first.status).toBe(200);
    expect(first.headers.get('idempotent-replayed')).toBeNull();
    const again = await api.hono.request('/v1/notes', json({ name: 'Sage' }, bearer(key, { 'idempotency-key': 'k-1' })));
    expect(again.status).toBe(200);
    expect(again.headers.get('idempotent-replayed')).toBe('true');
    expect(await again.json()).toEqual(await first.json());
    expect(store.creates).toBe(1);
  });

  it('answers 422 for the same key with another body', async () => {
    await api.hono.request('/v1/notes', json({ name: 'Sage' }, bearer(key, { 'idempotency-key': 'k-2' })));
    const other = await api.hono.request('/v1/notes', json({ name: 'Other' }, bearer(key, { 'idempotency-key': 'k-2' })));
    expect(other.status).toBe(422);
    expect(((await other.json()) as { error: { code: string } }).error.code).toBe('api.idempotency.mismatch');
  });

  it('frees the key after a refusal, so a retry runs', async () => {
    const bad = await api.hono.request('/v1/notes', json({ name: 'S' }, bearer(key, { 'idempotency-key': 'k-3' })));
    expect(bad.status).toBe(400);
    const good = await api.hono.request('/v1/notes', json({ name: 'S' }, bearer(key, { 'idempotency-key': 'k-3' })));
    expect(good.status).toBe(400);
    expect(await api.app.get(DB).select().from(apiIdempotency)).toEqual([]);
  });

  it('keeps the key after a server fault, so a repeat runs nothing and gets a 500', async () => {
    const publish = () => api.hono.request('/v1/notes/late/publish', json({}, bearer(key, { 'idempotency-key': 'k-4' })));
    expect((await publish()).status).toBe(500);
    store.rows.set('late', { id: 'late', name: 'Late', status: 'draft' });
    const again = await publish();
    expect(again.status).toBe(500);
    expect(store.rows.get('late')?.status).toBe('draft');
  });

  it('stores neither the key nor the response as readable text', async () => {
    await api.hono.request('/v1/notes', json({ name: 'Sage of the hill' }, bearer(key, { 'idempotency-key': 'k-secret-5' })));
    const rows = await api.app.get(DB).select().from(apiIdempotency);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toMatch(/Sage of the hill|k-secret-5/);
  });

  it('keeps the keys of two callers apart', async () => {
    const other = await api.key(EDITOR, ['notes.write']);
    await api.hono.request('/v1/notes', json({ name: 'Sage' }, bearer(key, { 'idempotency-key': 'same' })));
    await api.hono.request('/v1/notes', json({ name: 'Sage' }, bearer(other, { 'idempotency-key': 'same' })));
    expect(store.creates).toBe(2);
  });

  it('refuses a key that is too long', async () => {
    const res = await api.hono.request('/v1/notes', json({ name: 'Sage' }, bearer(key, { 'idempotency-key': 'x'.repeat(256) })));
    expect(res.status).toBe(400);
  });

  it('ignores the header on a GET', async () => {
    const res = await api.hono.request('/v1/notes', { headers: bearer(key, { 'idempotency-key': 'g' }) });
    expect(res.status).toBe(200);
    expect(await api.app.get(DB).select().from(apiIdempotency)).toEqual([]);
  });
});

describe('IdempotencyStore', () => {
  it('answers 409 while the first request runs, and forgets a key after the TTL', async () => {
    let now = new Date('2026-11-11T10:00:00Z');
    const s = new IdempotencyStore(api.app.get(DB), 24, () => now);
    const start = { tenantId: T1, caller: 'key:1', key: 'k', requestHash: 'h1' };
    const begun = await s.begin(start);
    expect(begun.kind).toBe('new');
    await expect(s.begin(start)).rejects.toMatchObject({ status: 409, code: 'api.idempotency.running' });
    if (begun.kind === 'new') await s.complete(start, begun.id, 200, { ok: 1 });
    expect(await s.begin(start)).toEqual({ kind: 'replay', status: 200, value: { ok: 1 } });
    now = new Date(now.getTime() + 24 * 3_600_000 + 1);
    expect((await s.begin({ ...start, requestHash: 'h2' })).kind).toBe('new');
    now = new Date(now.getTime() + 25 * 3_600_000);
    expect(await s.prune()).toBe(1);
  });
});

describe('idempotency: { keepRefusals: true }', () => {
  /** What the handlers and the gate do next. */
  const plan = { status: 409, gate: false, runs: 0 };
  const fail = (): never => {
    plan.runs += 1;
    if (plan.status === 422) throw new ApiError(422, 'note.fields', 'Bad fields', { name: ['taken'] });
    throw new HttpError(plan.status, 'note.taken', `Taken ${plan.runs}`, { fields: { by: 'c1' } });
  };
  const input = z.object({ name: z.string() });
  const gate = (): void => {
    if (plan.gate) throw new HttpError(403, 'account.pending', 'Wait');
  };
  const table = routes((r) =>
    r.api({ version: 'v1', auth: 'api-key' }, (a) => {
      a.post('/kept', endpoint({ summary: 'Kept', input, permission: 'notes.write', idempotency: { keepRefusals: true }, mcp: true, gate, handle: fail }));
      a.post('/freed', endpoint({ summary: 'Freed', input, permission: 'notes.write', handle: fail }));
    }),
  );
  const post = async (path: string, id = 'k', body: unknown = { name: 'a' }): Promise<{ status: number; replayed: string | null; body: unknown }> => {
    const res = await api.hono.request(path, json(body, bearer(key, { 'idempotency-key': id })));
    return { status: res.status, replayed: res.headers.get('idempotent-replayed'), body: await res.json() };
  };

  beforeEach(async () => {
    Object.assign(plan, { status: 409, gate: false, runs: 0 });
    await api.close();
    api = await bootApi({}, 'test', [table]);
    key = await api.key(EDITOR, ['notes.write']);
  });

  it('replays the status and the body of a refusal of the handler', async () => {
    const first = await post('/v1/kept');
    const again = await post('/v1/kept');
    expect(first).toEqual({ status: 409, replayed: null, body: { error: { code: 'note.taken', message: 'Taken 1', by: 'c1' } } });
    expect(again).toEqual({ ...first, replayed: 'true' });
    expect((await post('/v1/kept', 'k', { name: 'b' })).body).toMatchObject({ error: { code: 'api.idempotency.mismatch' } });
    expect(plan.runs).toBe(1);
  });

  it('replays the field errors of an ApiError', async () => {
    plan.status = 422;
    const first = await post('/v1/kept');
    expect(first.body).toEqual({ error: { code: 'note.fields', message: 'Bad fields', fields: { name: ['taken'] } } });
    expect(await post('/v1/kept')).toEqual({ ...first, replayed: 'true' });
  });

  it('replays the refusal in the mapped error body', async () => {
    await api.close();
    api = await bootApi({ api: { errorCodes: { 'note.taken': 'taken' }, errorBody: { default: 'flat' } } }, 'test', [table]);
    key = await api.key(EDITOR, ['notes.write']);
    const first = await post('/v1/kept');
    expect(first.body).toEqual({ error: 'taken', by: 'c1' });
    expect(await post('/v1/kept')).toEqual({ ...first, replayed: 'true' });
  });

  it('keeps the key taken after a 5xx, which can come after a write', async () => {
    plan.status = 503;
    const first = await post('/v1/kept');
    expect(await post('/v1/kept')).toMatchObject({ status: 503, replayed: 'true', body: { error: { code: (first.body as { error: { code: string } }).error.code } } });
    expect(plan.runs).toBe(1);
  });

  it('frees the key after an answer that asks for a retry', async () => {
    for (const status of [429, 408, 425]) {
      plan.status = status;
      plan.runs = 0;
      await post('/v1/kept', `k-${status}`);
      await post('/v1/kept', `k-${status}`);
      expect([status, plan.runs]).toEqual([status, 2]);
    }
    expect(await api.app.get(DB).select().from(apiIdempotency)).toEqual([]);
  });

  it('frees the key after a refusal before the handler', async () => {
    plan.gate = true;
    expect((await post('/v1/kept')).status).toBe(403);
    plan.gate = false;
    expect([(await post('/v1/kept')).status, plan.runs]).toEqual([409, 1]);
  });

  it('frees the key by default', async () => {
    await post('/v1/freed');
    expect([(await post('/v1/freed')).replayed, plan.runs]).toEqual([null, 2]);
  });

  it('replays the refusal of an MCP tool call', async () => {
    const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'post_v1_kept', arguments: { name: 'a', idempotencyKey: 'm' } } };
    const send = async (): Promise<unknown> => (await api.hono.request('/mcp', json(call, bearer(key)))).json();
    const first = await send();
    expect(first).toMatchObject({ result: { isError: true, structuredContent: { code: 'note.taken', message: 'Taken 1', by: 'c1' } } });
    expect(await send()).toEqual(first);
    expect(plan.runs).toBe(1);
  });
});

describe('Idempotency-Key of an anonymous caller', () => {
  it('keeps the answers of two tenant hosts apart', async () => {
    const greet = endpoint({ summary: 'Greet', permission: null, handle: ({ ctx }) => ({ tenant: ctx.get(TENANT_SCOPE).tenantId }) });
    // One app per host: the two hosts share the database and the path.
    const host = (tenantId: string) => {
      const table = routes((r) => r.group({ middleware: [tenantHost(tenantId)] }, (g) => g.api({ version: 'v1' }, (a) => a.post('/greet', greet))));
      const hono = buildHonoApp(api.app, [table]);
      return async (): Promise<unknown> => (await hono.request('/v1/greet', json({}, { 'idempotency-key': 'same' }))).json();
    };
    const [first, second] = [host(T1), host(T2)];
    expect([await first(), await second(), await first()]).toEqual([{ tenant: T1 }, { tenant: T2 }, { tenant: T1 }]);
  });
});
