// The API routes of broadcasts: an API key reaches each route that its scopes name, and only those.
import { API_KEYS, apiProvider, apiTables } from '@launchwrighthq/api';
import { buildHonoApp, httpProvider } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type Actor, RBAC } from '@launchwrighthq/rbac';
import type { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import { broadcastsRoutes, type CampaignView, type StatsView } from '../../../src/index.mts';
import { makeWords } from '../../../src/testing/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;
afterEach(async () => {
  await t.app.shutdown();
});

interface Api {
  hono: Hono;
  /** A key of an operator who holds every leaf of broadcasts, with `scopes`. */
  key(scopes: string[]): Promise<string>;
}

async function boot(): Promise<Api> {
  t = await testApp({ providers: [httpProvider, fixedSizingProvider, apiProvider], tables: apiTables });
  const operator = await t.user();
  const actor: Actor = { userId: operator, tenantId: TENANT, via: 'session' };
  const system: Actor = { userId: 'seed', tenantId: TENANT, via: 'system' };
  const rbac = t.app.get(RBAC);
  const role = await rbac.createRole(system, { slug: 'sender', label: 'Sender', tenantId: TENANT });
  await rbac.grant(system, role.id, ['broadcasts.read', 'broadcasts.write', 'broadcasts.send']);
  await rbac.assign(system, operator, role.id, TENANT);
  return {
    hono: buildHonoApp(t.app, [broadcastsRoutes(t.app)]),
    key: async (scopes) => (await t.app.get(API_KEYS).create(actor, { name: 'ci', scopes })).key,
  };
}

const call = (api: Api, key: string, method: string, path: string, body?: unknown) =>
  api.hono.request(`https://app.example.com${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

const NEW = { name: 'Release', channels: ['telegram'], words: makeWords({ en: 'New release' }) };

describe('POST /v1/broadcasts', () => {
  it('creates a draft for a key with broadcasts.write', async () => {
    const api = await boot();
    const res = await call(api, await api.key(['broadcasts.write']), 'POST', '/v1/broadcasts', NEW);
    expect(res.status).toBe(201);
    expect(((await res.json()) as CampaignView).state).toBe('draft');
  });

  it('takes a planned send time and clears it with null', async () => {
    const api = await boot();
    const key = await api.key(['broadcasts.write']);
    const made = (await (await call(api, key, 'POST', '/v1/broadcasts', { ...NEW, sendAt: '2099-01-01T09:00:00Z' })).json()) as CampaignView;
    expect([made.state, made.sendAt]).toEqual(['draft', '2099-01-01T09:00:00.000Z']);
    const patch = async (body: unknown) => ((await (await call(api, key, 'PATCH', `/v1/broadcasts/${made.id}`, body)).json()) as CampaignView).sendAt;
    expect(await patch({ name: 'Renamed' })).toBe('2099-01-01T09:00:00.000Z');
    expect(await patch({ sendAt: null })).toBeNull();
  });

  it('refuses a key without the write scope', async () => {
    const api = await boot();
    const res = await call(api, await api.key(['broadcasts.read']), 'POST', '/v1/broadcasts', NEW);
    expect([res.status, ((await res.json()) as { error: { code: string } }).error.code]).toEqual([403, 'api.scope.missing']);
  });
});

describe('GET /v1/broadcasts', () => {
  it('pages by page and pageSize and by the deprecated limit and offset', async () => {
    const api = await boot();
    const key = await api.key(['broadcasts.read', 'broadcasts.write']);
    const first = (await (await call(api, key, 'POST', '/v1/broadcasts', NEW)).json()) as CampaignView;
    const second = (await (await call(api, key, 'POST', '/v1/broadcasts', { ...NEW, name: 'Second' })).json()) as CampaignView;
    const ids = async (query: string) => {
      const body = (await (await call(api, key, 'GET', `/v1/broadcasts?${query}`)).json()) as { rows: CampaignView[]; total: number };
      return [body.rows.map((r) => r.id), body.total];
    };
    expect(await ids('pageSize=1&page=2')).toEqual([[first.id], 2]);
    expect(await ids('limit=1&offset=0')).toEqual([[second.id], 2]);
  });

  it('refuses a page size above 100 with api.input.invalid', async () => {
    const api = await boot();
    const res = await call(api, await api.key(['broadcasts.read']), 'GET', '/v1/broadcasts?pageSize=101');
    expect([res.status, ((await res.json()) as { error: { code: string } }).error.code]).toEqual([400, 'api.input.invalid']);
  });
});

describe('POST /v1/broadcasts/:id/send', () => {
  it('sends a campaign and gives its stats to a key with send and read', async () => {
    const api = await boot();
    const key = await api.key(['broadcasts.read', 'broadcasts.write', 'broadcasts.send']);
    const made = (await (await call(api, key, 'POST', '/v1/broadcasts', NEW)).json()) as CampaignView;
    const sent = await call(api, key, 'POST', `/v1/broadcasts/${made.id}/send`, {});
    expect(((await sent.json()) as CampaignView).state).toBe('sending');
    await t.pump();
    const stats = (await (await call(api, key, 'GET', `/v1/broadcasts/${made.id}/stats`)).json()) as StatsView;
    expect([stats.recipients, stats.totals.sent]).toEqual([1, 1]);
  });

  it('answers 404 for a campaign of another tenant or none', async () => {
    const api = await boot();
    const res = await call(api, await api.key(['broadcasts.send']), 'POST', '/v1/broadcasts/0190f0f0-0000-7000-8000-0000000000ff/send', {});
    expect([res.status, ((await res.json()) as { error: { code: string } }).error.code]).toEqual([404, 'broadcasts.campaign.unknown']);
  });
});
