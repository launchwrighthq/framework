// migrate on the worker database of lw test: two schemas of one database, and two processes at once.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Clock, jsonLogger } from '@launchwrighthq/kernel';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { sourceDatabase } from '../../../src/testing/index.mts';
import { createDb, type Db, migrate, pendingMigrations, STATEMENT_BREAKPOINT } from '../../../src/index.mts';
import { sessions, users } from '../../support/auth-schema.mts';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate as drizzlePgMigrate } from 'drizzle-orm/node-postgres/migrator';
import { ARCHIVED_COLUMN, KIT_BASELINE, KIT_HISTORY } from '../../support/drizzle-kit.mts';
import { generatedMigrations, migrationDir, rows } from '../../support/migrations.mts';
import { scratchDatabase } from '../../support/scratch-database.mts';

const url = await sourceDatabase({});
const open: Db[] = [];
afterAll(async () => {
  for (const db of open) await db.close();
});
/** A name of this run, for the schemas and tables that the tests create and drop. */
const name = (prefix: string): string => `${prefix}_${process.pid}`;

describe('two runs in two schemas of one pg database', () => {
  it('each run migrates and writes its own tables, and its foreign keys point into its own schema', async () => {
    const [schemaA, schemaB] = [name('lwdb_run_a'), name('lwdb_run_b')];
    const dir = await generatedMigrations();
    const a = await createDb({ driver: 'pg', url, schema: schemaA });
    const b = await createDb({ driver: 'pg', url, schema: schemaB });
    open.push(a, b);
    try {
      const [ra, rb] = await Promise.all([migrate(a, dir), migrate(b, dir)]);
      expect(ra.applied).toEqual(['0000_auth.sql']);
      expect(rb.applied).toEqual(['0000_auth.sql']);
      const tenant = '0190f0f0-0000-7000-8000-00000000000a';
      const [ann] = await a.insert(users).values({ tenantId: tenant, displayName: 'Ann' }).returning();
      if (!ann) throw new Error('no row');
      await a.insert(sessions).values({ userId: ann.id, tokenHash: new Uint8Array([1]), place: { ip: '10.0.0.1' } });
      expect(await rows(a, sql`select count(*)::int as n from auth_users`)).toEqual([{ n: 1 }]);
      expect(await rows(b, sql`select count(*)::int as n from auth_users`)).toEqual([{ n: 0 }]);
      // The user exists only in schema A, so the foreign key of schema B refuses the session.
      await expect(b.insert(sessions).values({ userId: ann.id, tokenHash: new Uint8Array([1]), place: { ip: '10.0.0.1' } })).rejects.toThrow();
      expect(await pendingMigrations(a, dir)).toEqual([]);
      expect(await pendingMigrations(b, dir)).toEqual([]);
    } finally {
      await a.execute(sql.raw(`DROP SCHEMA IF EXISTS "${schemaA}" CASCADE; DROP SCHEMA IF EXISTS "${schemaB}" CASCADE;`));
    }
  });
});

/**
 * A clock whose sleeps end only at `wake()`. `pauses` lists the length of each sleep. The db
 * package sits below `@launchwrighthq/testing`, so it cannot import `fakeClock`.
 */
function pauseClock(): Clock & { readonly pauses: number[]; wake(): void } {
  const pauses: number[] = [];
  const sleepers: Array<() => void> = [];
  return {
    pauses,
    now: () => 0,
    date: () => new Date(0),
    sleep(ms) {
      pauses.push(ms);
      return new Promise<void>((resolve) => sleepers.push(resolve));
    },
    wake() {
      for (const resolve of sleepers.splice(0)) resolve();
    },
  };
}

describe('migrate lock wait', () => {
  const dropped: string[] = [];
  let release: () => void = () => undefined;
  afterEach(async () => {
    release();
    const [db] = open;
    for (const t of dropped.splice(0)) await db?.execute(sql.raw(`DROP TABLE IF EXISTS "${t}"`));
  });

  it.each([
    { title: 'a file in a transaction', first: '' },
    { title: 'a file without a transaction', first: '-- lw:no-transaction\n' },
  ])('gives up a table lock wait after lock_timeout and applies the file at the next attempt: $title', async ({ first }) => {
    const table = name(`lwdb_locked_${first.length}`);
    const versions = name(`lwdb_lock_migrations_${first.length}`);
    dropped.push(table, versions);
    const tables = { db: { migrations: versions } };
    const dir = await migrationDir({ '0000_init.sql': `CREATE TABLE "${table}" ("id" integer PRIMARY KEY);\n` });
    const db = await createDb({ driver: 'pg', url, tables });
    const holder = await createDb({ driver: 'pg', url, tables });
    open.push(db, holder);
    await migrate(db, dir);
    await writeFile(join(dir, '0001_column.sql'), `${first}ALTER TABLE "${table}" ADD COLUMN "note" text;\n`);

    const released = new Promise<void>((resolve) => (release = resolve));
    let locked: () => void = () => undefined;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const held = holder.transaction(async (tx) => {
      await tx.execute(sql.raw(`LOCK TABLE "${table}" IN ACCESS EXCLUSIVE MODE`));
      locked();
      await released;
    });
    await isLocked;

    const lines: Array<Record<string, unknown>> = [];
    const log = jsonLogger({ write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>) });
    const clock = pauseClock();
    const retryMs = 1_000;
    const running = migrate(db, dir, { lockTimeoutMs: 50, retryMs, clock, log });
    await vi.waitFor(() => expect(lines).toContainEqual(expect.objectContaining({ msg: 'db.migration.lock_retry', code: '55P03', attempt: 1, migration: '0001_column.sql' })));
    expect(clock.pauses).toEqual([retryMs]);
    release();
    await held;
    clock.wake();
    expect(await running).toEqual({ applied: ['0001_column.sql'] });
    expect(await pendingMigrations(db, dir)).toEqual([]);
  });
});

describe('migrate on pg', () => {
  it('builds an index concurrently in a file that starts with -- lw:no-transaction', async () => {
    const schema = name('lwdb_concurrent');
    const dir = await migrationDir({
      '0000_init.sql': 'CREATE TABLE "notes" ("id" integer PRIMARY KEY, "body" text);\n',
      '0001_index.sql': '-- lw:no-transaction\nCREATE INDEX CONCURRENTLY "notes_body" ON "notes" ("body");\n',
    });
    const db = await createDb({ driver: 'pg', url, schema });
    open.push(db);
    try {
      expect((await migrate(db, dir)).applied).toEqual(['0000_init.sql', '0001_index.sql']);
      expect(await rows(db, sql`select indisvalid as valid from pg_index where indexrelid = 'notes_body'::regclass`)).toEqual([{ valid: true }]);
      expect(await migrate(db, dir)).toEqual({ applied: [] });
    } finally {
      await db.execute(sql.raw(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`));
    }
  });

  it('applies once when two processes with their own pools run at the same time', async () => {
    const table = name('lwdb_notes');
    const versions = name('lwdb_migrations');
    const tables = { db: { migrations: versions } };
    const dir = await migrationDir({
      '0000_init.sql': `CREATE TABLE "${table}" ("id" integer PRIMARY KEY);\n${STATEMENT_BREAKPOINT}\nSELECT pg_sleep(0.2);\n`,
      '0001_seed.sql': `INSERT INTO "${table}" VALUES (1);\n`,
    });
    const a = await createDb({ driver: 'pg', url, tables });
    const b = await createDb({ driver: 'pg', url, tables });
    open.push(a, b);
    try {
      const [ra, rb] = await Promise.all([migrate(a, dir), migrate(b, dir)]);
      expect([...ra.applied, ...rb.applied].sort()).toEqual(['0000_init.sql', '0001_seed.sql']);
      expect(ra.applied.length === 0 || rb.applied.length === 0).toBe(true);
      expect(await pendingMigrations(a, dir)).toEqual([]);
    } finally {
      await a.execute(sql.raw(`DROP TABLE IF EXISTS "${table}"; DROP TABLE IF EXISTS "${versions}";`));
    }
  });
});

describe('migrate with db.adopt on pg', () => {
  const adopt = { from: 'drizzle-kit' as const, folder: KIT_HISTORY };
  const LW_FILES = { '0000_notes_archived.sql': `${ARCHIVED_COLUMN}\n` };
  const dbs: Db[] = [];
  const scratch: Array<{ drop: () => Promise<void> }> = [];
  afterEach(async () => {
    for (const db of dbs.splice(0)) await db.close();
    for (const s of scratch.splice(0)) await s.drop();
  });

  it('records the baseline and runs no drizzle-kit statement on a database that holds the history', async () => {
    const database = await scratchDatabase();
    scratch.push(database);
    const db = await createDb({ driver: 'pg', url: database.url });
    dbs.push(db);
    await drizzlePgMigrate(db.orm as NodePgDatabase, { migrationsFolder: KIT_HISTORY });
    await db.execute(sql`insert into users (email) values ('ann@example.com')`);
    const dir = await migrationDir(LW_FILES);
    expect(await migrate(db, dir, { adopt })).toEqual({ applied: ['0000_notes_archived.sql'], adopted: { baseline: KIT_BASELINE, ran: [] } });
    expect(await rows(db, sql`select email from users`)).toEqual([{ email: 'ann@example.com' }]);
    expect(await rows(db, sql`select name from db_migrations order by name`)).toEqual([{ name: '0000_notes_archived.sql' }, { name: KIT_BASELINE }]);
  });

  it('builds the test template of an empty database from the history, the baseline and the files', async () => {
    const migrations = await migrationDir(LW_FILES);
    const db = await createDb({ driver: 'pg', url: await sourceDatabase({ migrations, adopt }) });
    dbs.push(db);
    expect(await rows(db, sql`select name from db_migrations order by name`)).toEqual([{ name: '0000_notes_archived.sql' }, { name: KIT_BASELINE }]);
    expect(await rows(db, sql`select column_name as name from information_schema.columns where table_schema = 'public' and table_name = 'notes' order by ordinal_position`)).toEqual(
      ['id', 'user_id', 'body', 'created_at', 'archived'].map((n) => ({ name: n })),
    );
    expect(await rows(db, sql`select conname from pg_constraint where conname = 'notes_body_length'`)).toEqual([{ conname: 'notes_body_length' }]);
  });
});
