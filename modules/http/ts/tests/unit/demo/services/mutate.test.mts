import { describe, expect, it } from 'vitest';
import { buildCollections, readFromMemory } from '../../../../src/demo/services/collections.mts';
import { indexFixtures } from '../../../../src/demo/services/match.mts';
import { applyWrite } from '../../../../src/demo/services/mutate.mts';

const NOW = new Date('2026-12-16T10:00:00.000Z');
const rows = [
  { id: 2, name: 'Bob', roles: ['admin'], createdAt: '2026-12-02T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z' },
  { id: 1, name: 'Ada', roles: [], createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' },
];
const fixtures = [
  { method: 'GET', path: '/v1/console/users', query: '', status: 200, body: { rows, total: 2 } },
  { method: 'GET', path: '/v1/console/users/1', query: '', status: 200, body: { user: rows[1], sessions: 3 } },
];

function setup() {
  const collections = buildCollections(fixtures);
  const index = indexFixtures(fixtures);
  const write = (method: string, path: string, body?: unknown) => applyWrite(collections, { method, path, query: '' }, body, NOW);
  const read = (path: string) => readFromMemory(collections, index, { method: 'GET', path, query: '' });
  return { write, read };
}

describe('applyWrite', () => {
  it('creates a row with the next id and the fields of a recorded row', () => {
    const { write, read } = setup();
    const created = { id: 3, name: 'Cleo', roles: [], createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() };
    expect(write('POST', '/v1/console/users', { name: 'Cleo' })).toEqual({ status: 201, body: created });
    // The recorded list is newest first, so the new row leads it; the page keeps the recorded size of 2.
    expect(read('/v1/console/users')).toEqual({ status: 200, body: { rows: [created, rows[0]], total: 3 } });
  });

  it('merges a patch by the id of the path into the list and the recorded row answer', () => {
    const { write, read } = setup();
    const changed = { ...rows[1], name: 'Ada L', updatedAt: NOW.toISOString() };
    expect(write('PATCH', '/v1/console/users/1', { name: 'Ada L', id: 9 })).toEqual({ status: 200, body: changed });
    expect(read('/v1/console/users/1')).toEqual({ status: 200, body: { user: changed, sessions: 3 } });
  });

  it('removes a deleted row from the list and answers its path with 404', () => {
    const { write, read } = setup();
    expect(write('DELETE', '/v1/console/users/2')).toEqual({ status: 204, body: undefined });
    expect(read('/v1/console/users')).toEqual({ status: 200, body: { rows: [rows[1]], total: 1 } });
    expect(read('/v1/console/users/2')?.status).toBe(404);
  });

  it('changes only the known fields on an action path', () => {
    const { write } = setup();
    expect(write('POST', '/v1/console/users/2/block', { name: 'Blocked', reason: 'spam' })?.body).toEqual({ ...rows[0], name: 'Blocked', updatedAt: NOW.toISOString() });
  });

  it('answers 404 for a row that the list does not hold', () => {
    expect(setup().write('PATCH', '/v1/console/users/77', { name: 'x' })).toEqual({ status: 404, body: { error: { code: 'http.demo.not_found', message: 'No row 77 in /v1/console/users' } } });
  });

  it('returns undefined for a path that no recorded list holds', () => {
    expect(setup().write('POST', '/v1/console/settings', { a: 1 })).toBeUndefined();
  });
});
