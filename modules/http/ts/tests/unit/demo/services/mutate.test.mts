import { describe, expect, it } from 'vitest';
import { buildCollections, readFromMemory } from '../../../../src/demo/services/collections.mts';
import { type DemoFixture } from '../../../../src/demo/services/fixtures.mts';
import { indexFixtures } from '../../../../src/demo/services/match.mts';
import { applyWrite } from '../../../../src/demo/services/mutate.mts';

const NOW = new Date('2026-12-16T10:00:00.000Z');
const rows = [
  { id: 2, name: 'Bob', state: 'active', roles: ['admin'], createdAt: '2026-12-02T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z' },
  { id: 1, name: 'Ada', state: 'active', roles: [], createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' },
];
const fixtures: DemoFixture[] = [
  { method: 'GET', path: '/v1/console/users', query: '', status: 200, body: { rows, total: 2 } },
  { method: 'GET', path: '/v1/console/users/1', query: '', status: 200, body: { user: rows[1], sessions: 3 } },
];
const created: DemoFixture = { method: 'POST', path: '/v1/console/users', query: '', status: 201, body: { user: { id: 9, name: 'Seeded', state: 'invited', roles: [], createdAt: '2026-12-16T09:00:00.000Z' }, link: 'https://example.com/join/9' } };
const blocked: DemoFixture = { method: 'POST', path: '/v1/console/users/:id/block', query: '', status: 200, body: { ...rows[0], state: 'blocked', updatedAt: '2026-12-16T09:00:00.000Z' } };
const removed: DemoFixture = { method: 'DELETE', path: '/v1/console/users/:id', query: '', status: 204, body: undefined };
const saved: DemoFixture = { method: 'PUT', path: '/v1/console/settings', query: '', status: 200, body: { key: 'theme', value: 'dark', source: 'operator' } };

function setup() {
  const collections = buildCollections(fixtures);
  const index = indexFixtures(fixtures);
  const write = (method: string, path: string, recorded: DemoFixture, body?: unknown) => applyWrite(collections, { method, path, query: '' }, body, recorded, NOW);
  const read = (path: string) => readFromMemory(collections, index, { method: 'GET', path, query: '' });
  return { write, read };
}

describe('applyWrite', () => {
  it('answers a create with the recorded answer, its row taking the posted fields and a new id', () => {
    const { write } = setup();
    expect(write('POST', '/v1/console/users', created, { name: 'Cleo', password: 'not echoed' })).toEqual({
      status: 201,
      body: { user: { id: 3, name: 'Cleo', state: 'invited', roles: [], createdAt: NOW.toISOString() }, link: 'https://example.com/join/9' },
    });
  });

  it('adds the created row to the list with the fields of the list rows', () => {
    const { write, read } = setup();
    write('POST', '/v1/console/users', created, { name: 'Cleo' });
    const row = { id: 3, name: 'Cleo', state: 'invited', roles: [], createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() };
    // The recorded list is newest first, so the new row leads it; the page keeps the recorded size of 2.
    expect(read('/v1/console/users')).toEqual({ status: 200, body: { rows: [row, rows[0]], total: 3 } });
  });

  it('changes a row by the fields that the recorded action changed, keeping its own name', () => {
    const { write, read } = setup();
    const changed = { ...rows[1], state: 'blocked', updatedAt: '2026-12-16T09:00:00.000Z' };
    expect(write('POST', '/v1/console/users/1/block', blocked, { reason: 'spam' })).toEqual({ status: 200, body: changed });
    expect(read('/v1/console/users/1')).toEqual({ status: 200, body: { user: changed, sessions: 3 } });
  });

  it('removes a deleted row from the list and answers its path with 404', () => {
    const { write, read } = setup();
    expect(write('DELETE', '/v1/console/users/2', removed)).toEqual({ status: 204, body: undefined });
    expect(read('/v1/console/users')).toEqual({ status: 200, body: { rows: [rows[1]], total: 1 } });
    expect(read('/v1/console/users/2')?.status).toBe(404);
  });

  it('answers 404 for a write on a row that an earlier delete removed', () => {
    const { write } = setup();
    write('DELETE', '/v1/console/users/2', removed);
    expect(write('POST', '/v1/console/users/2/block', blocked)).toEqual({ status: 404, body: { error: { code: 'http.demo.not_found', message: 'No row 2 in /v1/console/users' } } });
  });

  it('answers the recorded answer and keeps the list for a path that is not a row of it', () => {
    const { write, read } = setup();
    const assigned: DemoFixture = { method: 'POST', path: '/v1/console/users/assign', query: '', status: 200, body: { userId: 'u-1', roleId: 'r-1', global: false } };
    expect(write('POST', '/v1/console/users/assign', assigned, { userId: 'u-7', extra: 1 })).toEqual({ status: 200, body: { userId: 'u-7', roleId: 'r-1', global: false } });
    expect(read('/v1/console/users')).toBeUndefined();
  });

  it('overlays the posted fields that the answer has on a path that no list holds', () => {
    expect(setup().write('PUT', '/v1/console/settings', saved, { value: 'light', extra: 1 })).toEqual({ status: 200, body: { key: 'theme', value: 'light', source: 'operator' } });
  });
});
