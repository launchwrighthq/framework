import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { migrationGate } from '../../../src/index.mts';
import { rejection } from '../../support/process.mts';
import { tempDir } from '../../support/project.mts';

async function projectWithMigration(): Promise<string> {
  const root = await tempDir();
  await mkdir(join(root, 'migrations'));
  await writeFile(join(root, 'migrations', '0001_init.sql'), 'create table things (id int primary key);\n');
  return root;
}

describe('migrationGate', () => {
  it('does nothing without a db section and never loads @launchwrighthq/db', async () => {
    const load = async () => {
      throw new Error('must not load');
    };
    expect(await migrationGate('/p', {}, {}, { load })).toBe('skipped');
  });

  it('fails with dev.db.pending that names each pending migration', async () => {
    const root = await projectWithMigration();
    const config = { db: { driver: 'pglite', dataDir: 'data', migrations: 'migrations' } };
    const err = await rejection(migrationGate(root, config, {}));
    expect(err.code).toBe('dev.db.pending');
    expect(err.message).toContain('0001_init.sql');
  });

  it('applies the migrations first with migrate, then passes', async () => {
    const root = await projectWithMigration();
    const config = { db: { driver: 'pglite', dataDir: 'data', migrations: 'migrations' } };
    const logs: string[] = [];
    expect(await migrationGate(root, config, {}, { migrate: true, log: (l) => logs.push(l) })).toBe('current');
    expect(logs).toEqual(['applied migrations 0001_init.sql']);
    expect(await migrationGate(root, config, {})).toBe('current');
  });

  it('lists the baseline of db.adopt as pending, then adopts the history before the migrations', async () => {
    const root = await projectWithMigration();
    const history = join(root, 'drizzle');
    await mkdir(join(history, 'meta'), { recursive: true });
    await writeFile(join(history, '0000_init.sql'), 'create table kit_things (id int primary key);\n');
    const journal = { version: '7', dialect: 'postgresql', entries: [{ idx: 0, version: '7', when: 1792433820000, tag: '0000_init', breakpoints: true }] };
    await writeFile(join(history, 'meta', '_journal.json'), JSON.stringify(journal));
    const config = { db: { driver: 'pglite', dataDir: 'data', migrations: 'migrations', adopt: { from: 'drizzle-kit', folder: 'drizzle' } } };
    const err = await rejection(migrationGate(root, config, {}));
    expect(err.code).toBe('dev.db.pending');
    expect(err.message).toContain('drizzle-kit:0000_init, 0001_init.sql');
    const logs: string[] = [];
    expect(await migrationGate(root, config, {}, { migrate: true, log: (l) => logs.push(l) })).toBe('current');
    expect(logs).toEqual(['adopted the drizzle-kit history: baseline drizzle-kit:0000_init, ran 1 drizzle-kit migrations', 'applied migrations 0001_init.sql']);
  });

  it('passes a baseline db.adopt as it is, refuses a database with tables and no baseline, and migrates an empty one', async () => {
    const root = await projectWithMigration();
    const real = await import('@launchwrighthq/db');
    const legacy = await real.createDb({ driver: 'pglite', dataDir: join(root, 'legacy') });
    await legacy.execute(real.sql`create table legacy_things (id int primary key)`);
    await legacy.close();
    const adopted: unknown[] = [];
    const load = async () => ({
      ...real,
      migrate: async (...args: Parameters<typeof real.migrate>) => {
        adopted.push(args[2]?.adopt);
        return real.migrate(...args);
      },
    });
    const adopt = { from: 'baseline', through: '0001_init.sql' };
    const config = (dataDir: string) => ({ db: { driver: 'pglite', dataDir, migrations: 'migrations', adopt } });
    const pending = await rejection(migrationGate(root, config('legacy'), {}, { load }));
    expect(pending.code).toBe('dev.db.pending');
    expect(pending.message).toContain('0001_init.sql');
    const refused = await rejection(migrationGate(root, config('legacy'), {}, { migrate: true, load }));
    expect(refused.code).toBe('db.adopt.baseline');
    expect(refused.message).toContain('lw db adopt --baseline');
    const logs: string[] = [];
    expect(await migrationGate(root, config('data'), {}, { migrate: true, load, log: (l) => logs.push(l) })).toBe('current');
    expect(logs).toEqual(['applied migrations 0001_init.sql']);
    expect(adopted).toEqual([adopt, adopt]);
  });

  it('names the bad db key, and takes the pg url from DATABASE_URL of the env file', async () => {
    const err = await rejection(migrationGate('/p', { db: { driver: 'pg' } }, {}));
    expect(err.code).toBe('dev.db.config');
    expect(err.message).toContain('db.url');
    const seen: unknown[] = [];
    const load = async () => {
      const real = await import('@launchwrighthq/db');
      return {
        ...real,
        createDb: async (cfg: { url?: string }) => {
          seen.push(cfg.url);
          throw new Error('stop here');
        },
      } as typeof real;
    };
    await expect(migrationGate('/p', { db: {} }, { DATABASE_URL: 'postgres://u@127.0.0.1:1/x' }, { load })).rejects.toThrow('stop here');
    expect(seen).toEqual(['postgres://u@127.0.0.1:1/x']);
  });
});
