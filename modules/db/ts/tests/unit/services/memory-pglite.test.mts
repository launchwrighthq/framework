import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';
import { cachedFreshCluster, memoryPglite } from '../../../src/services/memory-pglite.mts';

const WRITES = { writeFileSync, mkdirSync, renameSync };

const opened: PGlite[] = [];
afterEach(async () => {
  for (const client of opened.splice(0)) await client.close();
});

function open(...args: Parameters<typeof memoryPglite>): PGlite {
  const client = memoryPglite(...args);
  opened.push(client);
  return client;
}

const tablesOf = async (client: PGlite): Promise<string[]> =>
  (await client.query<{ name: string }>("select table_name as name from information_schema.tables where table_schema = 'public' order by 1")).rows.map((r) => r.name);

describe('memoryPglite', () => {
  it('gives each instance its own empty database, while three start at once', async () => {
    const [a, b, c] = [open(), open(), open()];
    await a.query('create table notes (id int)');
    await b.query('create table tags (id int)');
    expect([await tablesOf(a), await tablesOf(b), await tablesOf(c)]).toEqual([['notes'], ['tags'], []]);
    expect(await tablesOf(open())).toEqual([]);
  });

  it('starts each connection with the given start parameters', async () => {
    const client = open({ startParams: [...PGlite.defaultStartParams, '-c', 'search_path=app,public'] });
    expect((await client.query<{ search_path: string }>('show search_path')).rows).toEqual([{ search_path: 'app,public' }]);
  });
});

describe('cachedFreshCluster', () => {
  it('writes a built cluster of the PGlite version that starts an empty database', async () => {
    const cache = { dir: join(await mkdtemp(join(tmpdir(), 'lw-')), 'pglite'), writes: WRITES };
    const { cluster, built } = await cachedFreshCluster(cache, '9.9.9-test');
    expect(built).toBe(true);
    expect(await readdir(cache.dir)).toEqual(['fresh-9.9.9-test.tar']);
    expect(Buffer.from(await cluster.arrayBuffer()).equals(await readFile(join(cache.dir, 'fresh-9.9.9-test.tar')))).toBe(true);
    const client = new PGlite({ loadDataDir: cluster });
    opened.push(client);
    expect(await tablesOf(client)).toEqual([]);
  });

  it('loads the cluster file of the PGlite version without a build', async () => {
    const cache = { dir: await mkdtemp(join(tmpdir(), 'lw-')), writes: WRITES };
    const kept = Buffer.from('a kept cluster');
    WRITES.writeFileSync(join(cache.dir, 'fresh-9.9.9-test.tar'), kept);
    const { cluster, built } = await cachedFreshCluster(cache, '9.9.9-test');
    expect(built).toBe(false);
    expect(Buffer.from(await cluster.arrayBuffer()).equals(kept)).toBe(true);
  });
});
