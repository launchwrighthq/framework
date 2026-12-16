import { describe, expect, it } from 'vitest';
import { type DemoFixture, type DemoMiss, demoFetch } from '../../../../src/demo/index.mts';

const NOW = new Date('2026-12-16T10:00:00.000Z');
const users = [
  { id: 'u1', name: 'Ada', status: 'active' },
  { id: 'u2', name: 'Bob', status: 'blocked' },
  { id: 'u3', name: 'Cleo', status: 'active' },
];
const fixtures: DemoFixture[] = [
  { method: 'GET', path: '/v1/console/users', query: 'page=1&pageSize=2', status: 200, headers: { 'x-lw-release': 'r1' }, body: { rows: users.slice(0, 2), total: 3 } },
  { method: 'GET', path: '/v1/console/users', query: 'page=2&pageSize=2', status: 200, body: { rows: users.slice(2), total: 3 } },
  { method: 'GET', path: '/v1/console/info', query: '', status: 200, body: { name: 'demo' } },
  { method: 'GET', path: '/v1/console/audit', query: 'limit=5&to=2026-12-16T03%3A09%3A30.187Z', status: 200, body: { entries: [] } },
  { method: 'POST', path: '/account/auth/totp/enroll', query: '', status: 200, headers: { 'x-lw-release': 'r1' }, body: { secret: 'JBSWY3DPEHPK3PXP' } },
  { method: 'POST', path: '/v1/console/users/u1/block', query: '', status: 202, body: { queued: true } },
];

function setup() {
  const misses: DemoMiss[] = [];
  const fetch = demoFetch(fixtures, { baseUrl: 'https://api.example.com', onMiss: (m) => misses.push(m), now: () => NOW });
  const json = async (url: string, init?: RequestInit) => {
    const res = await fetch(url, init);
    return { status: res.status, type: res.headers.get('content-type'), body: res.status === 204 ? null : await res.json() };
  };
  return { fetch, json, misses };
}

describe('demoFetch', () => {
  it('answers a GET from its exact fixture with the recorded headers', async () => {
    const res = await setup().fetch('/v1/console/users?pageSize=2&page=1');
    expect([res.status, res.headers.get('x-lw-release'), res.headers.get('content-type')]).toEqual([200, 'r1', 'application/json']);
    expect(await res.json()).toEqual({ rows: users.slice(0, 2), total: 3 });
  });

  it('filters and pages a list query that no fixture recorded', async () => {
    const { json } = setup();
    expect(await json('https://api.example.com/v1/console/users?status=active&sort=-name')).toEqual({
      status: 200,
      type: 'application/json',
      body: { rows: [users[2], users[0]], total: 2 },
    });
  });

  it('shows a created, a patched and a deleted row on the next GET', async () => {
    const { json } = setup();
    const post = { method: 'POST', body: JSON.stringify({ name: 'Dan', status: 'active' }) };
    expect(await json('/v1/console/users', post)).toEqual({ status: 201, type: 'application/json', body: { id: 'demo-4', name: 'Dan', status: 'active' } });
    await json('/v1/console/users/u1', { method: 'PATCH', body: JSON.stringify({ status: 'blocked' }) });
    expect((await json('/v1/console/users/u2', { method: 'DELETE' })).status).toBe(204);
    expect((await json('/v1/console/users?page=1&pageSize=2')).body).toEqual({ rows: [{ ...users[0], status: 'blocked' }, users[2]], total: 3 });
  });

  it('answers a GET whose query differs from the fixture in its dates only', async () => {
    const { json, misses } = setup();
    expect((await json('/v1/console/audit?to=2026-12-20T08%3A00%3A00.000Z&limit=5')).body).toEqual({ entries: [] });
    expect(misses).toEqual([]);
  });

  it('answers a write with its recorded fixture before the lists in memory and the miss', async () => {
    const { fetch, json, misses } = setup();
    const enrol = await fetch('/account/auth/totp/enroll', { method: 'POST', body: '{}' });
    expect([enrol.status, enrol.headers.get('x-lw-release'), await enrol.json()]).toEqual([200, 'r1', { secret: 'JBSWY3DPEHPK3PXP' }]);
    expect(await json('/v1/console/users/u1/block', { method: 'POST', body: '{"status":"blocked"}' })).toEqual({ status: 202, type: 'application/json', body: { queued: true } });
    expect((await json('/v1/console/users?page=1&pageSize=2')).body).toEqual({ rows: users.slice(0, 2), total: 3 });
    expect(misses).toEqual([]);
  });

  it('answers an unknown path with 404 and reports the miss', async () => {
    const { json, misses } = setup();
    expect(await json('/v1/console/nope?a=1')).toEqual({
      status: 404,
      type: 'application/json',
      body: { error: { code: 'http.demo.no_fixture', message: 'No recorded answer for GET /v1/console/nope' } },
    });
    expect(misses).toEqual([{ method: 'GET', path: '/v1/console/nope', query: 'a=1', reason: 'no-fixture' }]);
  });

  it('answers a write on an unknown path with an empty object', async () => {
    const { json, misses } = setup();
    expect(await json('/v1/console/settings', { method: 'PUT', body: '{"a":1}' })).toEqual({ status: 200, type: 'application/json', body: {} });
    expect(misses.map((m) => m.reason)).toEqual(['unknown-write']);
  });

  it('starts a new instance from the fixtures again', async () => {
    await setup().json('/v1/console/users/u1', { method: 'DELETE' });
    expect((await setup().json('/v1/console/users?page=1&pageSize=2')).body).toEqual({ rows: users.slice(0, 2), total: 3 });
  });

  it('reads the method and body of a Request object', async () => {
    const { fetch } = setup();
    const res = await fetch(new Request('https://api.example.com/v1/console/users/u3', { method: 'PATCH', body: '{"name":"C"}' }));
    expect(await res.json()).toEqual({ ...users[2], name: 'C' });
  });

  it('gives a HEAD answer the status and no body', async () => {
    const res = await setup().fetch('/v1/console/info', { method: 'HEAD' });
    expect([res.status, await res.text()]).toEqual([200, '']);
  });
});
