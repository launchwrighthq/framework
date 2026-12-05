import { DB } from '@launchwrighthq/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiIdempotency, IdempotencyStore } from '../../../src/index.mts';
import { store } from '../../support/routes.mts';
import { bearer, bootApi, EDITOR, json, T1, type TestApi } from '../../support/api.mts';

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

  it('frees the key after a failure, so a retry runs', async () => {
    const bad = await api.hono.request('/v1/notes', json({ name: 'S' }, bearer(key, { 'idempotency-key': 'k-3' })));
    expect(bad.status).toBe(400);
    const good = await api.hono.request('/v1/notes', json({ name: 'S' }, bearer(key, { 'idempotency-key': 'k-3' })));
    expect(good.status).toBe(400);
    expect(await api.app.get(DB).select().from(apiIdempotency)).toEqual([]);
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
    if (begun.kind === 'new') await s.complete(T1, begun.id, 200, { ok: 1 });
    expect(await s.begin(start)).toEqual({ kind: 'replay', status: 200, value: { ok: 1 } });
    now = new Date(now.getTime() + 24 * 3_600_000 + 1);
    expect((await s.begin({ ...start, requestHash: 'h2' })).kind).toBe('new');
    now = new Date(now.getTime() + 25 * 3_600_000);
    expect(await s.prune()).toBe(1);
  });
});
