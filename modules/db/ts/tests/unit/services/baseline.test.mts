import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { adoptBaseline, type BaselineOptions, type Db, migrate, openDb } from '../../../src/index.mts';
import { catalogDump, pgliteScratch } from '../../support/catalog-dump.mts';

const BASELINE = '0000_baseline.sql';
const open: Db[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const db of open.splice(0)) await db.close();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

/** A migration folder with the baseline and one later migration. */
async function migrations(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'lw-db-baseline-'));
  dirs.push(dir);
  await writeFile(join(dir, BASELINE), 'CREATE TABLE "items" ("id" integer PRIMARY KEY NOT NULL, "price" integer NOT NULL);\n');
  await writeFile(join(dir, '0001_note.sql'), 'ALTER TABLE "items" ADD COLUMN "note" text;\n');
  return dir;
}

/** An existing database: the baseline schema with the columns in another order, or `priceType` for price. */
async function existing(priceType = 'integer'): Promise<Db> {
  const db = openDb({ driver: 'pglite' });
  open.push(db);
  await db.execute(sql.raw(`create table items (price ${priceType} not null, id integer primary key not null)`));
  return db;
}

function options(target: Db, dir: string, extra: Partial<BaselineOptions> = {}): BaselineOptions {
  return { target, dumpTarget: () => catalogDump(target, ['db_migrations']), scratch: pgliteScratch, dir, through: BASELINE, ...extra };
}

async function recorded(db: Db): Promise<string[]> {
  const result = (await db.execute(sql`select name from db_migrations order by name`)) as unknown as { rows: Array<{ name: string }> };
  return result.rows.map((r) => r.name);
}

async function hasTable(db: Db, name: string): Promise<boolean> {
  const result = (await db.execute(sql`select to_regclass(${name})::text as reg`)) as unknown as { rows: Array<{ reg: string | null }> };
  return result.rows[0]?.reg != null;
}

describe('adoptBaseline', () => {
  it('records the baseline on a database with an equal schema, and migrate then runs only the rest', async () => {
    const dir = await migrations();
    const target = await existing();
    const result = await adoptBaseline(options(target, dir));
    expect(result).toMatchObject({ equal: true, baseline: [BASELINE], recorded: true, already: false });
    expect(result.equal && result.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(await recorded(target)).toEqual([BASELINE]);
    expect((await migrate(target, dir, { adopt: { from: 'baseline', through: BASELINE } })).applied).toEqual(['0001_note.sql']);
  });

  it('builds a baseline whose file runs outside a transaction', async () => {
    const dir = await migrations();
    await writeFile(join(dir, '0000_a_table.sql'), 'CREATE TABLE "tags" ("id" integer PRIMARY KEY NOT NULL);\n');
    await writeFile(join(dir, '0000_b_index.sql'), '-- lw:no-transaction\nCREATE INDEX CONCURRENTLY "tags_id" ON "tags" ("id");\n');
    const target = await existing();
    await target.execute(sql`create table tags (id integer primary key not null)`);
    await target.execute(sql`create index tags_id on tags (id)`);
    expect(await adoptBaseline(options(target, dir))).toMatchObject({ equal: true, recorded: true });
    expect(await recorded(target)).toEqual(['0000_a_table.sql', '0000_b_index.sql', BASELINE]);
  });

  it('refuses a database with one changed column and changes nothing', async () => {
    const dir = await migrations();
    const target = await existing('bigint');
    expect(await adoptBaseline(options(target, dir))).toEqual({
      equal: false,
      lines: ['- CREATE TABLE public.items: price integer NOT NULL', '+ CREATE TABLE public.items: price bigint NOT NULL'],
      total: 2,
      baseline: [BASELINE],
      recorded: false,
      already: false,
    });
    expect(await hasTable(target, 'db_migrations')).toBe(false);
  });

  it('compares only with check, and reports a recorded baseline as already recorded', async () => {
    const dir = await migrations();
    const target = await existing();
    expect(await adoptBaseline(options(target, dir, { check: true }))).toMatchObject({ equal: true, recorded: false, already: false });
    expect(await hasTable(target, 'db_migrations')).toBe(false);
    await adoptBaseline(options(target, dir));
    expect(await adoptBaseline(options(target, dir))).toMatchObject({ equal: true, recorded: false, already: true });
  });

  it('records the baseline on a different schema with force and gives the differing lines', async () => {
    const dir = await migrations();
    const target = await existing('bigint');
    expect(await adoptBaseline(options(target, dir, { force: true }))).toMatchObject({ equal: false, total: 2, recorded: true, already: false });
    expect(await recorded(target)).toEqual([BASELINE]);
  });

  it('refuses check together with force before it reads the database', async () => {
    const dir = await migrations();
    await expect(adoptBaseline(options(await existing(), dir, { check: true, force: true }))).rejects.toMatchObject({ code: 'db.adopt.args' });
  });

  it('refuses a through file that the migration folder does not have', async () => {
    const dir = await migrations();
    await expect(adoptBaseline(options(await existing(), dir, { through: '0009_none.sql' }))).rejects.toMatchObject({ code: 'db.adopt.through' });
  });
});

describe('migrate', () => {
  it('refuses to start the baseline on a database that already has tables', async () => {
    const dir = await migrations();
    await expect(migrate(await existing(), dir, { adopt: { from: 'baseline', through: BASELINE } })).rejects.toMatchObject({ code: 'db.adopt.baseline' });
  });

  it('runs the baseline as usual on an empty database', async () => {
    const dir = await migrations();
    const empty = openDb({ driver: 'pglite' });
    open.push(empty);
    expect((await migrate(empty, dir, { adopt: { from: 'baseline', through: BASELINE } })).applied).toEqual([BASELINE, '0001_note.sql']);
  });
});
