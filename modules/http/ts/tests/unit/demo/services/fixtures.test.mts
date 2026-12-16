import { describe, expect, it } from 'vitest';
import { fixtureFileName, loadFixtures, maskQuery, normalizeQuery } from '../../../../src/demo/index.mts';

const fixture = { method: 'GET', path: '/v1/console/users', query: '', status: 200, body: { rows: [], total: 0 } };

describe('normalizeQuery', () => {
  it('sorts the pairs by key and then by value', () => {
    expect(normalizeQuery('?sort=-name&page=2&tag=b&tag=a')).toBe('page=2&sort=-name&tag=a&tag=b');
  });
});

describe('maskQuery', () => {
  it('masks each date and date-time value and keeps the other pairs sorted', () => {
    expect(maskQuery('to=2026-12-16T03%3A09%3A30.187Z&limit=5&day=2026-12-09&id=2026')).toBe('day=%3Cdate%3E&id=2026&limit=5&to=%3Cdate%3E');
  });
});

describe('fixtureFileName', () => {
  it('gives one name to two queries that differ in their date values only', () => {
    const a = fixtureFileName('GET', '/v1/console/modals', 'from=2026-12-09T03:09:33.049Z&to=2026-12-16T03:09:33.049Z');
    expect(fixtureFileName('GET', '/v1/console/modals', 'from=2026-12-20T08:00:00.000Z&to=2026-12-27T08:00:00.000Z')).toBe(a);
    expect(fixtureFileName('GET', '/v1/console/modals', 'from=x&to=y')).not.toBe(a);
  });

  it('joins the method and the path segments for a request with no query', () => {
    expect(fixtureFileName('get', '/v1/console/users', '')).toBe('GET__v1__console__users.json');
  });

  it('gives one name to two orders of the same query', () => {
    const a = fixtureFileName('GET', '/v1/console/users', 'page=2&pageSize=25');
    expect([a, fixtureFileName('GET', '/v1/console/users', '?pageSize=25&page=2')]).toEqual([a, a]);
    expect(a).toMatch(/^GET__v1__console__users__q-[0-9a-f]{8}\.json$/);
  });

  it('adds a path hash when a segment has an unsafe character', () => {
    const name = fixtureFileName('GET', '/v1/files/a b', '');
    expect(name).toMatch(/^GET__v1__files__a-b__p-[0-9a-f]{8}\.json$/);
    expect(name).not.toBe(fixtureFileName('GET', '/v1/files/a-b', ''));
  });
});

describe('loadFixtures', () => {
  it('reads glob modules and bundled arrays in key order', () => {
    const second = { ...fixture, path: '/v1/console/roles' };
    const loaded = loadFixtures({ './b.json': { default: [second] }, './a.json': { default: fixture } });
    expect(loaded.map((f) => f.path)).toEqual(['/v1/console/users', '/v1/console/roles']);
  });

  it('refuses a fixture with no status and names its file', () => {
    expect(() => loadFixtures({ './bad.json': { ...fixture, status: 'ok' } })).toThrow(/Demo fixture \.\/bad\.json has no integer status/);
  });
});
