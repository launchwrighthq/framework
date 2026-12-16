import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { type ApiCapture, diffFixtures, fixtureFiles, sortedQuery, writeFixtures } from '../../../../src/services/examples/fixtures.mts';

const NOW = Date.parse('2026-12-16T12:00:00Z');

/** A file name that shows each part, so a test sees what the namer got. */
const fileName = (method: string, path: string, query: string): string => `${method}${path.replaceAll('/', '_')}${query === '' ? '' : `__${query}`}.json`;

function makeCapture(overrides: Partial<ApiCapture> = {}): ApiCapture {
  return { method: 'GET', path: '/v1/users', query: '', status: 200, body: { items: [] }, route: '/users', ...overrides };
}

describe('sortedQuery', () => {
  it('sorts the pairs by name, then by value', () => {
    expect(sortedQuery('?page=2&b=y&b=x&a=1')).toBe('a=1&b=x&b=y&page=2');
  });

  it('gives an empty string for no query', () => {
    expect(sortedQuery('')).toBe('');
  });
});

describe('fixtureFiles', () => {
  it('writes one file per call in the fixture shape, with dates moved to the record time', () => {
    const files = fixtureFiles([makeCapture({ body: { items: [{ at: '2026-03-01T10:00:00Z' }] } })], { now: NOW, fileName });
    expect([...files.keys()]).toEqual(['GET_v1_users.json']);
    expect(JSON.parse(files.get('GET_v1_users.json') ?? '')).toEqual({ method: 'GET', path: '/v1/users', query: '', status: 200, body: { items: [{ at: '2026-12-16T12:00:00Z' }] } });
  });

  it('leaves out an answer that is not JSON and keeps the last of two equal calls', () => {
    const files = fixtureFiles(
      [makeCapture({ body: { n: 1 } }), makeCapture({ path: '/v1/logo', body: undefined }), makeCapture({ body: { n: 2 } }), makeCapture({ query: 'page=2', body: { n: 3 } })],
      { now: NOW, fileName },
    );
    expect([...files.keys()]).toEqual(['GET_v1_users.json', 'GET_v1_users__page=2.json']);
    expect(JSON.parse(files.get('GET_v1_users.json') ?? '').body).toEqual({ n: 2 });
  });
});

describe('writeFixtures', () => {
  it('writes the files and deletes the stale JSON files of the folder', async () => {
    const dir = await tmpDir();
    await writeFile(join(dir, 'GET_old.json'), '{}');
    await writeFile(join(dir, 'README.md'), 'kept');
    const removed = await writeFixtures(dir, new Map([['GET_new.json', '{"a":1}\n']]));
    expect(removed).toEqual(['GET_old.json']);
    expect((await readdir(dir)).sort()).toEqual(['GET_new.json', 'README.md']);
    expect(await readFile(join(dir, 'GET_new.json'), 'utf8')).toBe('{"a":1}\n');
  });

  it('makes the folder when it does not exist', async () => {
    const dir = join(await tmpDir(), 'examples', 'admin', 'fixtures');
    expect(await writeFixtures(dir, new Map([['GET_a.json', '{}\n']]))).toEqual([]);
    expect(await readdir(dir)).toEqual(['GET_a.json']);
  });
});

describe('diffFixtures', () => {
  it('ignores a change of the dates only', async () => {
    const dir = await tmpDir();
    await writeFile(join(dir, 'GET_a.json'), JSON.stringify({ body: { at: '2026-01-01T00:00:00Z' } }));
    expect(await diffFixtures(dir, new Map([['GET_a.json', JSON.stringify({ body: { at: '2026-12-16T12:00:00Z' } }, null, 2)]]))).toEqual([]);
  });

  it('names each added, removed and changed file', async () => {
    const dir = await tmpDir();
    await writeFile(join(dir, 'GET_gone.json'), '{}');
    await writeFile(join(dir, 'GET_same.json'), '{"n":1}');
    await writeFile(join(dir, 'GET_wire.json'), '{"n":1}');
    const files = new Map([
      ['GET_new.json', '{}'],
      ['GET_same.json', '{"n":1}'],
      ['GET_wire.json', '{"n":2}'],
    ]);
    expect(await diffFixtures(dir, files)).toEqual([
      { file: 'GET_gone.json', change: 'removed' },
      { file: 'GET_new.json', change: 'added' },
      { file: 'GET_wire.json', change: 'changed' },
    ]);
  });

  it('counts every file as added when the folder does not exist', async () => {
    const dir = join(await tmpDir(), 'none');
    expect(await diffFixtures(dir, new Map([['GET_a.json', '{}']]))).toEqual([{ file: 'GET_a.json', change: 'added' }]);
  });
});
