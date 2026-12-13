import { copyFile, mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../../src/index.mts';
import { pgliteSnapshot, snapshotDb, testDb } from '../../../src/testing/test-db.mts';
import { AUDIT_MAP, auditLog, productAuditLog } from '../../support/audit-log-pair.mts';

const MIGRATIONS = fileURLToPath(new URL('../../../../fixtures/migrations', import.meta.url));

async function migrationsCopy(): Promise<{ dir: string; cache: string }> {
  const root = await mkdtemp(join(tmpdir(), 'lw-'));
  const dir = join(root, 'migrations');
  await mkdir(dir);
  for (const name of await readdir(MIGRATIONS)) await copyFile(join(MIGRATIONS, name), join(dir, name));
  return { dir, cache: join(root, 'cache') };
}

const t = await testDb({ migrations: MIGRATIONS });

async function names(): Promise<string[]> {
  const result = await t.db.execute(sql`select name from items order by name`);
  return (result.rows as Array<{ name: string }>).map((r) => r.name);
}

describe('pgliteSnapshot', () => {
  it('builds no snapshot on the second run', async () => {
    const { dir, cache } = await migrationsCopy();
    const first = await pgliteSnapshot({ migrations: dir }, cache);
    const second = await pgliteSnapshot({ migrations: dir }, cache);
    expect(first.built).toBe(true);
    expect(second).toEqual({ file: first.file, built: false });
    expect(first.file).toMatch(/[/\\][0-9a-f]{8}\.tar$/);
    expect(await readdir(cache)).toEqual([first.file.split(/[/\\]/).at(-1)]);
  });

  it('builds a new snapshot after a PGlite version change', async () => {
    const { dir, cache } = await migrationsCopy();
    const before = await pgliteSnapshot({ migrations: dir }, cache);
    const after = await pgliteSnapshot({ migrations: dir }, cache, '0.0.1-other');
    expect(after.built).toBe(true);
    expect(after.file).not.toBe(before.file);
  });

  it('builds one snapshot when two workers ask at once', async () => {
    const { dir, cache } = await migrationsCopy();
    const results = await Promise.all([pgliteSnapshot({ migrations: dir }, cache), pgliteSnapshot({ migrations: dir }, cache)]);
    expect(results.filter((r) => r.built)).toHaveLength(1);
    expect(results[0]!.file).toBe(results[1]!.file);
    expect(await readdir(cache)).toEqual([results[0]!.file.split(/[/\\]/).at(-1)]);
  });

  it('waits for the lock of another build while the test fakes the timers', async () => {
    // A DOM unit test boots its app on fake timers. The second call waits on the lock of the first.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const { dir, cache } = await migrationsCopy();
    const results = await Promise.all([pgliteSnapshot({ migrations: dir }, cache), pgliteSnapshot({ migrations: dir }, cache)]);
    expect(results.map((r) => r.built).sort()).toEqual([false, true]);
  });

  it('builds a new snapshot after a migration change', async () => {
    const { dir, cache } = await migrationsCopy();
    const before = await pgliteSnapshot({ migrations: dir }, cache);
    await writeFile(join(dir, '0002_tags.sql'), 'create table "tags" ("id" serial primary key);\n');
    const after = await pgliteSnapshot({ migrations: dir }, cache);
    expect(after.built).toBe(true);
    expect(after.file).not.toBe(before.file);
  });
});

describe('snapshotDb', () => {
  const opened: Db[] = [];
  afterEach(async () => {
    for (const db of opened.splice(0)) await db.close();
  });

  it('builds a pair with one default name under the map and renameBy of the source, and queries each table', async () => {
    const { cache } = await migrationsCopy();
    const db = await snapshotDb({ tables: [auditLog, productAuditLog], tableMap: AUDIT_MAP, renameBy: 'identity' }, cache);
    opened.push(db);
    expect(db.renameBy).toBe('identity');
    await db.insert(auditLog).values({ action: 'sign-in' });
    await db.insert(productAuditLog).values({ kind: 'mail' });
    expect((await db.execute(sql`select action from audit_events`)).rows).toEqual([{ action: 'sign-in' }]);
    expect((await db.execute(sql`select kind from audit_log`)).rows).toEqual([{ kind: 'mail' }]);
  });
});

describe('testDb', () => {
  // Rollback check: both tests insert the same unique name, so the second one fails without a rollback.
  it('rolls back a row before the next test', async () => {
    await t.db.execute(sql`insert into items (name) values ('first')`);
    expect(await names()).toEqual(['first']);
  });

  it('starts the next test without the row of the last one', async () => {
    await t.db.execute(sql`insert into items (name) values ('first')`);
    expect(await names()).toEqual(['first']);
  });

  it('gives a savepoint to code that opens a transaction', async () => {
    await t.db.execute(sql`insert into items (name) values ('outer')`);
    await t.db.transaction(async (tx) => {
      await tx.execute(sql`insert into items (name) values ('kept')`);
    });
    await expect(
      t.db.transaction(async (tx) => {
        await tx.execute(sql`insert into items (name) values ('undone')`);
        throw new Error('the code under test fails');
      }),
    ).rejects.toThrow('the code under test fails');
    expect(await names()).toEqual(['kept', 'outer']);
  });

  it('loads the migrated tables from the snapshot', async () => {
    const result = await t.db.execute(sql`select count(*)::int as n from notes`);
    expect(result.rows).toEqual([{ n: 0 }]);
  });
});
