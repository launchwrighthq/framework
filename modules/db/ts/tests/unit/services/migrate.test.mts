import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
  type Db,
  dbConfig,
  migrate,
  migrationsTable,
  openDb,
  pendingMigrations,
  STATEMENT_BREAKPOINT,
  type TableMap,
} from '../../../src/index.mts';
import { type MigrationEvent, migrationLine } from '../../../src/services/migrate.mts';
import { ARCHIVED_COLUMN, drizzleKitMigrate, KIT_BASELINE, KIT_HISTORY, KIT_TAGS, kitHistoryCopy } from '../../support/drizzle-kit.mts';
import { generatedMigrations, migrationDir, rows } from '../../support/migrations.mts';

const FILES = {
  '0000_init.sql': `CREATE TABLE "notes" ("id" integer PRIMARY KEY, "body" text NOT NULL);\n${STATEMENT_BREAKPOINT}\nCREATE INDEX "notes_body_index" ON "notes" ("body");\n`,
  '0001_seed.sql': `INSERT INTO "notes" VALUES (1, 'one');\n`,
};

const open: Db[] = [];
afterAll(async () => {
  for (const db of open) await db.close();
});
function pglite(tables?: TableMap): Db {
  const db = openDb({ driver: 'pglite', tables });
  open.push(db);
  return db;
}

describe('migrate on pglite', () => {
  it('lists every file as pending on a new database, then applies each file once', async () => {
    const db = pglite();
    const dir = await migrationDir(FILES);
    expect(await pendingMigrations(db, dir)).toEqual(['0000_init.sql', '0001_seed.sql']);
    expect(await migrate(db, dir)).toEqual({ applied: ['0000_init.sql', '0001_seed.sql'] });
    expect(await migrate(db, dir)).toEqual({ applied: [] });
    expect(await pendingMigrations(db, dir)).toEqual([]);
    expect(await rows(db, sql`select body from notes`)).toEqual([{ body: 'one' }]);
    expect(migrationsTable()).toBe('db_migrations');
  });

  it('runs a file that starts with -- lw:no-transaction statement by statement', async () => {
    const db = pglite();
    const file = (first: string) => `${first}CREATE INDEX CONCURRENTLY "notes_body" ON "notes" ("body");\n${STATEMENT_BREAKPOINT}\nCREATE INDEX CONCURRENTLY "notes_both" ON "notes" ("id", "body");\n`;
    const dir = await migrationDir({ ...FILES, '0002_index.sql': file('-- lw:no-transaction\r\n') });
    expect((await migrate(db, dir)).applied).toEqual(['0000_init.sql', '0001_seed.sql', '0002_index.sql']);
    expect(await rows(db, sql`select count(*)::int as n from pg_indexes where indexname in ('notes_body', 'notes_both')`)).toEqual([{ n: 2 }]);
    await writeFile(join(dir, '0003_index.sql'), file('-- a note\n-- lw:no-transaction\n').replaceAll('notes_bo', 'more_bo'));
    await expect(migrate(db, dir)).rejects.toMatchObject({ code: 'db.migration.failed' });
    expect(await pendingMigrations(db, dir)).toEqual(['0003_index.sql']);
  });

  it('starts such a file again after a stop in the middle, and keeps the statements that ran', async () => {
    const db = pglite();
    const text = (last: string) => ['-- lw:no-transaction\nCREATE TABLE IF NOT EXISTS "steps" ("id" integer PRIMARY KEY);', 'INSERT INTO "steps" VALUES (1) ON CONFLICT DO NOTHING;', last].join(`\n${STATEMENT_BREAKPOINT}\n`);
    const dir = await migrationDir({ '0000_steps.sql': text('SELECT * FROM "missing";') });
    await expect(migrate(db, dir)).rejects.toMatchObject({ code: 'db.migration.failed', context: { migration: '0000_steps.sql' } });
    expect(await rows(db, sql`select id from steps`)).toEqual([{ id: 1 }]);
    expect(await pendingMigrations(db, dir)).toEqual(['0000_steps.sql']);
    await writeFile(join(dir, '0000_steps.sql'), text('INSERT INTO "steps" VALUES (2) ON CONFLICT DO NOTHING;'));
    expect((await migrate(db, dir)).applied).toEqual(['0000_steps.sql']);
    expect(await rows(db, sql`select id from steps order by id`)).toEqual([{ id: 1 }, { id: 2 }]);
  });

  it('refuses the invalid index that a failed concurrent build leaves behind if not exists', async () => {
    const db = pglite();
    const dir = await migrationDir({ '0000_init.sql': `CREATE TABLE "twice" ("n" integer);\n${STATEMENT_BREAKPOINT}\nINSERT INTO "twice" VALUES (1), (1);\n` });
    await migrate(db, dir);
    const build = 'CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "twice_n" ON "twice" ("n");\n';
    await writeFile(join(dir, '0001_unique.sql'), `-- lw:no-transaction\n${build}`);
    await expect(migrate(db, dir)).rejects.toMatchObject({ code: 'db.migration.failed' });
    await expect(migrate(db, dir)).rejects.toMatchObject({ code: 'db.migration.index', context: { indexes: ['twice_n'] } });
    expect(await pendingMigrations(db, dir)).toEqual(['0001_unique.sql']);
    await db.execute(sql`delete from twice`);
    await writeFile(join(dir, '0001_unique.sql'), `-- lw:no-transaction\nDROP INDEX CONCURRENTLY IF EXISTS "twice_n";\n${STATEMENT_BREAKPOINT}\n${build}`);
    expect((await migrate(db, dir)).applied).toEqual(['0001_unique.sql']);
  });

  it('lists only the files that are not applied', async () => {
    const db = pglite();
    const dir = await migrationDir({ '0000_init.sql': FILES['0000_init.sql'] });
    await migrate(db, dir);
    await writeFile(join(dir, '0001_seed.sql'), FILES['0001_seed.sql']);
    expect(await pendingMigrations(db, dir)).toEqual(['0001_seed.sql']);
  });

  it('applies once when two runs start at the same time', async () => {
    const db = pglite();
    const dir = await migrationDir(FILES);
    const [a, b] = await Promise.all([migrate(db, dir), migrate(db, dir)]);
    expect([...a.applied, ...b.applied]).toEqual(['0000_init.sql', '0001_seed.sql']);
    expect(await rows(db, sql`select count(*)::int as n from notes`)).toEqual([{ n: 1 }]);
  });

  it('refuses a migration file that changed after it was applied', async () => {
    const db = pglite();
    const dir = await migrationDir(FILES);
    await migrate(db, dir);
    await writeFile(join(dir, '0001_seed.sql'), `INSERT INTO "notes" VALUES (2, 'two');\n`);
    await expect(migrate(db, dir)).rejects.toMatchObject({ code: 'db.migration.changed' });
    await expect(pendingMigrations(db, dir)).rejects.toMatchObject({ code: 'db.migration.changed' });
  });

  it('rolls back only the failed file and keeps the files before it applied', async () => {
    const dir = await migrationDir({ ...FILES, '0002_bad.sql': `INSERT INTO "notes" VALUES (3, 'x');\n${STATEMENT_BREAKPOINT}\nSELECT nope;\n` });
    const db = pglite();
    await expect(migrate(db, dir)).rejects.toMatchObject({ code: 'db.migration.failed', context: { migration: '0002_bad.sql' } });
    await expect(migrate(db, dir)).rejects.toThrow('Migration 0002_bad.sql failed: column "nope" does not exist');
    expect(await pendingMigrations(db, dir)).toEqual(['0002_bad.sql']);
    expect(await rows(db, sql`select id from notes order by id`)).toEqual([{ id: 1 }]);
  });

  it('reports each file before it runs and after it is applied, with its duration', async () => {
    const dir = await migrationDir({ ...FILES, '0002_bad.sql': 'SELECT nope;\n' });
    let t = 0;
    const clock = { now: () => (t += 400), date: () => new Date(t), sleep: async () => undefined };
    const events: MigrationEvent[] = [];
    await expect(migrate(pglite(), dir, { clock, onMigration: (e) => events.push(e) })).rejects.toMatchObject({ code: 'db.migration.failed' });
    expect(events.map(migrationLine)).toEqual(['applying 0000_init.sql', 'applied 0000_init.sql in 0.4s', 'applying 0001_seed.sql', 'applied 0001_seed.sql in 0.4s', 'applying 0002_bad.sql']);
  });

  it('prints a migration duration in seconds with one decimal', () => {
    expect(migrationLine({ name: '0003_index.sql', state: 'applied', ms: 2949 })).toBe('applied 0003_index.sql in 2.9s');
    expect(migrationLine({ name: '0003_index.sql', state: 'applied', ms: 12 })).toBe('applied 0003_index.sql in 0.0s');
  });

  it('uses the migration table name from the table map', async () => {
    const db = pglite({ db: { migrations: 'schema_versions' } });
    await migrate(db, await migrationDir(FILES));
    expect(await rows(db, sql`select count(*)::int as n from schema_versions`)).toEqual([{ n: 2 }]);
  });
});

/** A migration folder that `writeDiff` generates for `users` and `sessions` (a foreign key to users). */
describe('db.schema', () => {
  it('generated migrations name no schema', async () => {
    const text = await readFile(join(await generatedMigrations(), '0000_auth.sql'), 'utf8');
    expect(text).toContain('REFERENCES "auth_users"("id")');
    expect(text).not.toContain('"public"');
  });

  it('pglite: migrate creates the schema and puts every table in it', async () => {
    const db = openDb({ driver: 'pglite', schema: 'run_a' });
    open.push(db);
    expect(db.schema).toBe('run_a');
    expect(await migrate(db, await generatedMigrations())).toEqual({ applied: ['0000_auth.sql'] });
    const tables = await rows(db, sql`select table_schema as schema, table_name as name from information_schema.tables where table_schema in ('public', 'run_a') order by 2`);
    expect(tables).toEqual([
      { schema: 'run_a', name: 'auth_sessions' },
      { schema: 'run_a', name: 'auth_users' },
      { schema: 'run_a', name: 'db_migrations' },
    ]);
  });

  it('refuses a schema name that needs quotes, in openDb and in the config', () => {
    expect(() => openDb({ driver: 'pglite', schema: 'Run-A' })).toThrow(expect.objectContaining({ code: 'db.schema.name' }));
    expect(dbConfig.safeParse({ driver: 'pglite', schema: 'a;drop' }).success).toBe(false);
    expect(dbConfig.parse({ driver: 'pglite' }).schema).toBe('public');
  });
});

describe('migrate with db.adopt', () => {
  const adopt = { from: 'drizzle-kit' as const, folder: KIT_HISTORY };
  const LW_FILES = { '0000_notes_archived.sql': `${ARCHIVED_COLUMN}\n` };
  const USER = '00000000-0000-4000-8000-000000000001';

  it('records the baseline and runs no drizzle-kit statement on a database that holds the history', async () => {
    const db = pglite();
    await drizzleKitMigrate(db);
    await db.execute(sql`insert into users (id, email) values (${USER}, 'ann@example.com')`);
    const dir = await migrationDir(LW_FILES);
    expect(await pendingMigrations(db, dir, { adopt })).toEqual([KIT_BASELINE, '0000_notes_archived.sql']);
    expect(await migrate(db, dir, { adopt })).toEqual({ applied: ['0000_notes_archived.sql'], adopted: { baseline: KIT_BASELINE, ran: [] } });
    expect(await rows(db, sql`select name from db_migrations order by name`)).toEqual([{ name: '0000_notes_archived.sql' }, { name: KIT_BASELINE }]);
    expect(await rows(db, sql`select email from users`)).toEqual([{ email: 'ann@example.com' }]);
    expect(await rows(db, sql`select count(*)::int as n from drizzle.__drizzle_migrations`)).toEqual([{ n: KIT_TAGS.length }]);
    expect(await migrate(db, dir, { adopt })).toEqual({ applied: [] });
    expect(await pendingMigrations(db, dir, { adopt })).toEqual([]);
  });

  it('runs the drizzle-kit history, then the baseline, then the migrations on an empty database', async () => {
    const db = pglite();
    const dir = await migrationDir(LW_FILES);
    expect(await migrate(db, dir, { adopt })).toEqual({ applied: ['0000_notes_archived.sql'], adopted: { baseline: KIT_BASELINE, ran: KIT_TAGS } });
    expect(await rows(db, sql`select column_name as name from information_schema.columns where table_name = 'notes' order by ordinal_position`)).toEqual(
      ['id', 'user_id', 'body', 'created_at', 'archived'].map((name) => ({ name })),
    );
    expect(await rows(db, sql`select conname from pg_constraint where conname = 'notes_body_length'`)).toEqual([{ conname: 'notes_body_length' }]);
    expect(await rows(db, sql`select to_regclass('drizzle.__drizzle_migrations')::text as t`)).toEqual([{ t: null }]);
    expect(await migrate(db, dir, { adopt })).toEqual({ applied: [] });
  });

  it.each([KIT_TAGS[1], KIT_TAGS[2]])('refuses a database that lacks drizzle-kit migration %s and writes nothing', async (tag) => {
    const db = pglite();
    await drizzleKitMigrate(db);
    await db.execute(sql`delete from drizzle.__drizzle_migrations where id = ${KIT_TAGS.indexOf(tag ?? '') + 1}`);
    await expect(migrate(db, await migrationDir(LW_FILES), { adopt })).rejects.toMatchObject({ code: 'db.adopt.missing', context: { migration: tag } });
    expect(await rows(db, sql`select count(*)::int as n from db_migrations`)).toEqual([{ n: 0 }]);
  });

  it('refuses a database whose drizzle-kit row holds another hash than the file', async () => {
    const db = pglite();
    await drizzleKitMigrate(db);
    await db.execute(sql`update drizzle.__drizzle_migrations set hash = 'edited' where id = 1`);
    await expect(migrate(db, await migrationDir(LW_FILES), { adopt })).rejects.toMatchObject({ code: 'db.adopt.changed', context: { migration: KIT_TAGS[0] } });
  });

  it('refuses a database with a drizzle-kit row that no journal entry names', async () => {
    const db = pglite();
    await drizzleKitMigrate(db);
    await db.execute(sql`insert into drizzle.__drizzle_migrations (hash, created_at) values ('later', 1)`);
    await expect(migrate(db, await migrationDir(LW_FILES), { adopt })).rejects.toMatchObject({ code: 'db.adopt.unknown', context: { createdAt: '1' } });
  });

  it('refuses a drizzle-kit history that changed after its baseline was recorded', async () => {
    const db = pglite();
    const folder = await kitHistoryCopy();
    const dir = await migrationDir(LW_FILES);
    await migrate(db, dir, { adopt: { from: 'drizzle-kit', folder } });
    await writeFile(join(folder, `${KIT_TAGS[2]}.sql`), 'CREATE INDEX "notes_body_index" ON "notes" ("body");');
    await expect(migrate(db, dir, { adopt: { from: 'drizzle-kit', folder } })).rejects.toMatchObject({ code: 'db.adopt.changed', context: { baseline: KIT_BASELINE } });
  });

  it('records the baseline once when two runs start at the same time', async () => {
    const db = pglite();
    await drizzleKitMigrate(db);
    const dir = await migrationDir(LW_FILES);
    const [a, b] = await Promise.all([migrate(db, dir, { adopt }), migrate(db, dir, { adopt })]);
    expect([a.adopted, b.adopted].filter(Boolean)).toEqual([{ baseline: KIT_BASELINE, ran: [] }]);
    expect(await rows(db, sql`select count(*)::int as n from db_migrations`)).toEqual([{ n: 2 }]);
  });
});
