// lw db adopt --baseline on the test Postgres, with the real pg_dump and a real scratch database.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { adoptBaseline, createDb, type Db, dbConfig, pgDump, scratchDatabase } from '../../../src/index.mts';
import { pgDumpProgram } from '../../support/pg-dump.mts';
import { scratchDatabase as testDatabase } from '../../support/scratch-database.mts';

const BASELINE = '0000_baseline.sql';
const BASELINE_SQL = [
  'CREATE TABLE "orgs" ("id" integer PRIMARY KEY NOT NULL, "name" varchar(120) NOT NULL);',
  '--> statement-breakpoint',
  'CREATE TABLE "products" ("id" integer PRIMARY KEY NOT NULL, "org_id" integer NOT NULL, "price" double precision NOT NULL, "deleted_at" timestamp with time zone, CONSTRAINT "products_price_positive" CHECK (price > 0));',
  '--> statement-breakpoint',
  'ALTER TABLE "products" ADD CONSTRAINT "products_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE cascade;',
  '--> statement-breakpoint',
  'CREATE INDEX "ix_products_org_live" ON "products" USING btree ("org_id") WHERE deleted_at IS NULL;',
].join('\n');

/** The same schema as an earlier tool made it: other column order, and a version table to exclude. */
function existingSchema(nameType: string): string {
  return `
    create table alembic_version (version_num varchar(32) primary key);
    create table orgs (name ${nameType} not null, id integer primary key);
    create table products (
      id integer primary key, price double precision not null, org_id integer not null references orgs(id) on delete cascade,
      deleted_at timestamptz, constraint products_price_positive check (price > 0));
    create index ix_products_org_live on products (org_id) where deleted_at is null;`;
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function setup(nameType: string): Promise<{ target: Db; dir: string; url: string }> {
  const database = await testDatabase();
  cleanups.push(database.drop);
  const target = await createDb({ driver: 'pg', url: database.url });
  cleanups.push(() => target.close());
  await target.execute(sql.raw(existingSchema(nameType)));
  const dir = await mkdtemp(join(tmpdir(), 'lw-db-baseline-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, BASELINE), `${BASELINE_SQL}\n`);
  return { target, dir, url: database.url };
}

async function run(target: Db, dir: string, url: string, check = false) {
  const cfg = dbConfig.parse({ driver: 'pg', url });
  const program = await pgDumpProgram(target);
  return adoptBaseline({
    target,
    dumpTarget: () => pgDump(url, 'public', ['db_migrations', 'alembic_version'], program),
    scratch: () => scratchDatabase(target, cfg, createDb, program),
    dir,
    through: BASELINE,
    check,
  });
}

describe('adoptBaseline', () => {
  it('records the baseline on a database whose pg_dump equals the baseline', async () => {
    const { target, dir, url } = await setup('varchar(120)');
    const result = await run(target, dir, url);
    expect(result).toMatchObject({ equal: true, recorded: true, baseline: [BASELINE] });
    const rows = (await target.execute(sql`select name from db_migrations`)) as unknown as { rows: Array<{ name: string }> };
    expect(rows.rows).toEqual([{ name: BASELINE }]);
  });

  it('refuses a database with one changed column and makes no change', async () => {
    const { target, dir, url } = await setup('varchar(100)');
    const result = await run(target, dir, url);
    expect(result).toEqual({
      equal: false,
      lines: ['- CREATE TABLE public.orgs: name character varying(120) NOT NULL', '+ CREATE TABLE public.orgs: name character varying(100) NOT NULL'],
      total: 2,
      baseline: [BASELINE],
      recorded: false,
      already: false,
    });
    const table = (await target.execute(sql`select to_regclass('db_migrations')::text as reg`)) as unknown as { rows: Array<{ reg: string | null }> };
    expect(table.rows[0]?.reg).toBeNull();
  });
});
