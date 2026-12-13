// lw db import on a real SQLAlchemy MetaData, then lw db adopt --baseline of the database that
// SQLAlchemy made, with the real Python importer, the real pg_dump and the test Postgres.
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { dbCommand } from '../../../src/commands/db.command.mts';
import { createDb, migrationFiles, renderTablesPy, type Snapshot } from '../../../src/index.mts';
import { runChild } from '../../../src/services/child.mts';
import { KIT_DEFAULTS_HISTORY, KIT_IDENTITY_HISTORY } from '../../support/drizzle-kit.mts';
import { pgDumpProgram } from '../../support/pg-dump.mts';
import { linkPackage } from '../../support/project.mts';
import { scratchDatabase } from '../../support/scratch-database.mts';

/** The Python folder of `import_fixture`, the SQLAlchemy MetaData of this test. */
const FIXTURE_APP = resolve(import.meta.dirname, '../../../../py/tests/support');
const TYPES_SQL = "CREATE TYPE product_status AS ENUM ('draft', 'live');\n";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

/** A test database that holds the schema of `import_fixture`, as `metadata.create_all` makes it. */
async function sourceDatabase(): Promise<{ url: string; program: string }> {
  const database = await scratchDatabase();
  cleanups.push(database.drop);
  const db = await createDb({ driver: 'pg', url: database.url });
  cleanups.push(() => db.close());
  await db.execute(sql.raw(await runChild('uv', ['run', '--quiet', 'python', '-m', 'import_fixture'], { cwd: FIXTURE_APP, code: 'test.fixture' })));
  return { url: database.url, program: await pgDumpProgram(db) };
}

async function projectDir(): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'lw-db-import-'));
  cleanups.push(() => rm(cwd, { recursive: true, force: true }));
  await linkPackage(cwd);
  return cwd;
}

describe('lw db import and lw db adopt --baseline', () => {
  it('imports a SQLAlchemy schema that the next diff reads with no change, and adopts its database', async () => {
    const { url, program } = await sourceDatabase();
    const cwd = await projectDir();
    const config: Record<string, unknown> = { db: { driver: 'pg', url }, apps: { admin: { runtime: 'python', path: FIXTURE_APP } } };
    const out: string[] = [];
    const err: string[] = [];
    const opts = { cwd, out: (l: string) => out.push(l), err: (l: string) => err.push(l), config };
    const importArgs = ['import', '--from-sqlalchemy', 'import_fixture:metadata', '--app', 'admin', '--out', 'packages/db/src/schema'];

    expect(await dbCommand.run(importArgs, opts)).toBe(0);
    expect(out).toContain('unsupported enum product_status of table products: write it in a raw SQL migration (lw db create)');
    const written = await readFile(join(cwd, 'packages/db/src/schema/orgs.mts'), 'utf8');
    expect(written).toContain(`unique('orgs_slug_key').on(t.slug)`);
    const products = await readFile(join(cwd, 'packages/db/src/schema/products.mts'), 'utf8');
    for (const part of [
      `price: col.sql<number>('double precision'),`,
      `status: col.enum<'draft' | 'live'>('product_status', ['draft', 'live']),`,
      `check('products_price_positive', sql.raw('price > 0'))`,
      `index('ix_products_org_live').on(t.orgId).where(sql.raw('deleted_at IS NULL'))`,
      `.onDelete('cascade').onUpdate('cascade')`,
    ]) {
      expect(products).toContain(part);
    }
    await mkdir(join(cwd, 'packages/db/migrations'), { recursive: true });
    await writeFile(join(cwd, 'packages/db/migrations/0000_types.sql'), TYPES_SQL);
    expect(await dbCommand.run(['diff', 'baseline'], opts)).toBe(0);
    expect(await dbCommand.run(['diff', 'again'], opts)).toBe(0);
    expect(out.at(-1)).toBe('no schema change, no migration written');

    const snapshot = JSON.parse(await readFile(join(cwd, 'contracts/db/snapshot.json'), 'utf8')) as Snapshot;
    expect(snapshot.enums).toEqual({ product_status: ['draft', 'live'] });
    const tables = new Map(snapshot.tables.map((t) => [t.name, t]));
    expect(tables.get('orgs')?.uniques).toEqual([{ name: 'orgs_slug_key', columns: ['slug'] }]);
    expect(tables.get('products')?.foreignKeys.map((fk) => [fk.onDelete, fk.onUpdate])).toEqual([['cascade', 'cascade']]);
    expect(await renderTablesPy(snapshot, FIXTURE_APP)).toContain("postgresql.ENUM('draft', 'live', name='product_status', create_type=False)");

    config.db = { driver: 'pg', url, adopt: { from: 'baseline', through: '0001_baseline.sql' } };
    out.length = 0;
    expect(await dbCommand.run(['adopt', '--baseline', '--pg-dump', program], opts)).toBe(0);
    expect(out[0]).toBe('recorded the baseline as applied: 0000_types.sql, 0001_baseline.sql');
    expect(out[1]).toMatch(/^fingerprint sha256:[0-9a-f]{64}$/);
    expect(await dbCommand.run(['pending'], opts)).toBe(0);
    expect(err).toEqual([]);
  });
});

/** A project on a test database that `lw db migrate` adopted with `history`, and `source` as its schema. */
async function adoptedProject(history: string, source: string) {
  const database = await scratchDatabase();
  cleanups.push(database.drop);
  const cwd = await projectDir();
  await cp(history, join(cwd, 'packages/db/drizzle'), { recursive: true });
  const config = { db: { driver: 'pg', url: database.url, adopt: { from: 'drizzle-kit', folder: 'packages/db/drizzle' } } };
  const out: string[] = [];
  const err: string[] = [];
  const sources = [resolve(import.meta.dirname, '../../support', source)];
  const opts = { cwd, out: (l: string) => out.push(l), err: (l: string) => err.push(l), config, sources };
  expect(await dbCommand.run(['migrate'], opts)).toBe(0);
  expect(out).toEqual(['adopted the drizzle-kit history: baseline drizzle-kit:0000_init, ran 1 drizzle-kit migrations', 'no pending migrations']);
  const db = await createDb({ driver: 'pg', url: database.url });
  cleanups.push(() => db.close());
  return { cwd, opts, out, err, db };
}

/** `lw db diff --check` and `lw db diff first` find no change, and the migration folder stays empty. */
async function expectNoDiff({ cwd, opts, out, err }: Awaited<ReturnType<typeof adoptedProject>>): Promise<void> {
  expect(await dbCommand.run(['diff', '--check'], opts)).toBe(0);
  expect(out.at(-1)).toBe('no schema change: the migrations match the schema');
  expect(await dbCommand.run(['diff', 'first'], opts)).toBe(0);
  expect(out.at(-1)).toBe('no schema change, no migration written');
  expect(await migrationFiles(join(cwd, 'packages/db/migrations'))).toEqual([]);
  expect(err).toEqual([]);
}

describe('lw db diff after db.adopt of a drizzle-kit history', () => {
  it('finds no change and writes no file for a history with a check, identity columns and a partial index', async () => {
    const project = await adoptedProject(KIT_IDENTITY_HISTORY, 'drizzle-kit-identity.mts');
    const inserted = await project.db.execute(sql`insert into events (kind, amount) values ('sale', 5) returning id, position`);
    expect(inserted.rows).toEqual([{ id: 1, position: '1' }]);
    await expectNoDiff(project);
  });

  it('finds no change and writes no file for a history with number and boolean defaults and NULLS NOT DISTINCT', async () => {
    const project = await adoptedProject(KIT_DEFAULTS_HISTORY, 'drizzle-kit-defaults.mts');
    const owner = '0190f0f0-0000-7000-8000-00000000000b';
    const inserted = await project.db.execute(sql`insert into counters (id, owner_id) values ('0190f0f0-0000-7000-8000-000000000001', ${owner}) returning tier, attempts, active`);
    expect(inserted.rows).toEqual([{ tier: 1, attempts: 0, active: true }]);
    const twice = project.db.execute(sql`insert into counters (id, owner_id) values ('0190f0f0-0000-7000-8000-000000000002', ${owner})`);
    await expect(twice).rejects.toThrow();
    await expectNoDiff(project);
  });
});
