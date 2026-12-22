import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { resolveApps } from '@launchwrighthq/kernel';
import { sql, type SQLWrapper } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { dbCommand, type DbCommandOptions } from '../../../src/commands/db.command.mts';
import { asTenant, type Db, type DbConfig, DEFAULT_TENANT_ID, openDb } from '../../../src/index.mts';
import { askLine } from '../../../src/services/reset.mts';
import { migrationsTable, readMigrations } from '../../../src/services/migrate.mts';
import { catalogDump, pgliteScratch } from '../../support/catalog-dump.mts';
import { drizzleKitMigrate, KIT_BASELINE, KIT_HISTORY, KIT_TAGS } from '../../support/drizzle-kit.mts';
import { GROUPS, IMPORTED } from '../../support/imported-schema.mts';
import { linkPackage, writeProject } from '../../support/project.mts';

/** The databases that a test opens. afterEach closes them, also when the test fails. */
const opened: Array<{ close(): Promise<void> }> = [];
afterEach(async () => {
  for (const db of opened.splice(0)) await db.close();
});
function track<T extends { close(): Promise<void> }>(db: T): T {
  opened.push(db);
  return db;
}

const copies: string[] = [];
afterAll(async () => {
  for (const dir of copies) await rm(dir, { recursive: true, force: true });
});

/** A copy of the test project in the worker temp folder, so that the command can write into it. */
async function project(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'lw-db-'));
  copies.push(dir);
  return writeProject(dir);
}

function options(cwd: string, extra: Partial<DbCommandOptions> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    opts: {
      cwd,
      out: (l: string) => out.push(l),
      err: (l: string) => err.push(l),
      sources: [join(cwd, '..', 'auth-schema.mts'), join(cwd, 'packages/db/src/schema/articles.mts'), join(cwd, 'packages/db/src/extend/auth.mts')],
      ...extra,
    } satisfies DbCommandOptions,
  };
}

describe('lw db', () => {
  it('schema writes schema.gen.mts and snapshot.json', async () => {
    const cwd = await project();
    const { out, opts } = options(cwd);
    expect(await dbCommand.run(['schema'], opts)).toBe(0);
    expect(out).toEqual(['wrote packages/db/.lw/schema.gen.mts (4 tables)']);
    const snapshot = JSON.parse(await readFile(join(cwd, 'contracts/db/snapshot.json'), 'utf8')) as { tables: unknown[] };
    expect(snapshot.tables).toHaveLength(4);
  });

  it('takes DATABASE_URL of the env file when the pg section has no url', async () => {
    const cwd = await project();
    const pglite = track(openDb({ driver: 'pglite' }));
    const urls: Array<string | undefined> = [];
    const connect = async (cfg: { url?: string | undefined }): Promise<Db> => {
      urls.push(cfg.url);
      return { ...pglite, close: async () => undefined };
    };
    const envValues = { DATABASE_URL: 'postgres://app@db.example.test:5432/shop' };
    const { err, opts } = options(cwd, { connect, envValues, config: { db: { driver: 'pg' } } });
    expect(await dbCommand.run(['pending'], opts)).toBe(0);
    expect({ urls, err }).toEqual({ urls: [envValues.DATABASE_URL], err: [] });
  });

  it('diff writes one numbered migration per change; migrate applies it; pending lists what is left', async () => {
    const cwd = await project();
    const pglite = track(openDb({ driver: 'pglite' }));
    const connect = async (): Promise<Db> => ({ ...pglite, close: async () => undefined });
    const { out, err, opts } = options(cwd, { connect, config: { db: { driver: 'pglite' } } });

    expect(await dbCommand.run(['diff', 'init'], opts)).toBe(0);
    expect(out.at(-1)).toMatch(/^wrote packages\/db\/migrations\/0000_init\.sql \(\d+ statements\)$/);
    expect(await dbCommand.run(['diff', 'again'], opts)).toBe(0);
    expect(out.at(-1)).toBe('no schema change, no migration written');

    expect(await dbCommand.run(['pending'], opts)).toBe(1);
    expect(out.at(-1)).toBe('0000_init.sql');
    expect(await dbCommand.run(['migrate'], opts)).toBe(0);
    expect(out.slice(-2)).toEqual(['applying 0000_init.sql', expect.stringMatching(/^applied 0000_init\.sql in \d+\.\ds$/)]);
    expect(await dbCommand.run(['migrate'], opts)).toBe(0);
    expect(out.at(-1)).toBe('no pending migrations');
    expect(await dbCommand.run(['pending'], opts)).toBe(0);

    const renamed = { ...opts, config: { db: { driver: 'pglite', tables: { app: { articles: 'entries' } } } } };
    expect(await dbCommand.run(['diff', 'rename_articles'], renamed)).toBe(0);
    const files = await readdir(join(cwd, 'packages/db/migrations'));
    expect(files.sort()).toEqual(['0000_init.sql', '0001_rename_articles.sql', 'meta']);
    expect(await readFile(join(cwd, 'packages/db/migrations/0001_rename_articles.sql'), 'utf8')).toContain('ALTER TABLE "articles" RENAME TO "entries";');
    expect(await dbCommand.run(['migrate'], renamed)).toBe(0);
    expect((await pglite.execute(sql`select to_regclass('entries')::text as t`)).rows).toEqual([{ t: 'entries' }]);
    expect(err).toEqual([]);
  });

  it('pending exits 3 and names each applied migration that the folder lacks', async () => {
    const cwd = await project();
    const pglite = track(openDb({ driver: 'pglite' }));
    const connect = async (): Promise<Db> => ({ ...pglite, close: async () => undefined });
    const { out, err, opts } = options(cwd, { connect, config: { db: { driver: 'pglite' } } });
    expect(await dbCommand.run(['diff', 'init'], opts)).toBe(0);
    expect(await dbCommand.run(['migrate'], opts)).toBe(0);
    await rm(join(cwd, 'packages/db/migrations/0000_init.sql'));
    const printed = out.length;

    expect(await dbCommand.run(['pending'], opts)).toBe(3);
    expect({ out: out.slice(printed), err }).toEqual({
      out: [],
      err: ['db.migrations.unknown: the database holds 0000_init.sql, which packages/db/migrations lacks. Check out a commit that holds them.'],
    });
  });

  it('diff --check writes nothing and exits 1 while the schema has a change that no migration holds', async () => {
    const cwd = await project();
    const { out, err, opts } = options(cwd, { config: { db: { driver: 'pglite' } } });
    expect(await dbCommand.run(['diff', '--check'], opts)).toBe(1);
    expect(err[0]).toMatch(/^db\.diff\.pending: the schema has \d+ statements that no migration holds\. Run lw db diff <name>\.$/);
    expect(err.slice(1).some((s) => s.startsWith('CREATE TABLE "articles"'))).toBe(true);
    await expect(readdir(join(cwd, 'packages/db/migrations'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(join(cwd, 'contracts/db/snapshot.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });

    expect(await dbCommand.run(['diff', 'init'], opts)).toBe(0);
    expect(await dbCommand.run(['diff', '--check'], opts)).toBe(0);
    expect(out.at(-1)).toBe('no schema change: the migrations match the schema');
    expect(await dbCommand.run(['diff', '--check', 'extra'], opts)).toBe(2);
  });

  it('reports a bad config key and a bad migration name, and prints usage for an unknown subcommand', async () => {
    const cwd = await project();
    const { err, opts } = options(cwd, { config: { db: { driver: 'pg' } } });
    expect(await dbCommand.run(['migrate'], opts)).toBe(2);
    expect(err).toEqual(['config key db.url is required when driver is "pg"']);
    expect(await dbCommand.run(['diff', 'Bad-Name'], opts)).toBe(1);
    expect(err.at(-1)).toMatch(/^db\.diff\.name: /);
    expect(await dbCommand.run(['nope'], opts)).toBe(2);
    expect(err.join('\n')).toMatch(/lw db pending/);
    expect(err.at(-1)).toMatch(/--tenant runs them in that tenant/);
  });

  it.each([
    [['adopt', '--baseline', '--nope'], /^lw db: Unknown option '--nope'/],
    [['import', '--from-sqlalchemy', 'm:x', '--app', 'admin', '--out', 'out', '--nope', 'x'], /^lw db: Unknown option '--nope'/],
    [['tables', '--nope'], /^lw db: Unknown option '--nope'/],
    [['pending', '--nope'], /^lw db: Unknown option '--nope'/],
    [['migrate', '--check'], /^lw db: Unknown option '--check'/],
    [['reset', '--nope'], /^lw db: Unknown option '--nope'/],
    [['seed', 'users', '--nope'], /^lw db: Unknown option '--nope'/],
    [['schema', '--check'], /^lw db: Unknown option '--check'/],
    [['diff', 'init', '--nope'], /^lw db: Unknown option '--nope'/],
    [['import', '--from-sqlalchemy', 'm:x', '--app'], /^lw db: Option '--app <value>' argument missing/],
    [['adopt', '--baseline', 'extra'], /^lw db: unknown argument extra$/],
    [['create', 'first', 'second'], /^lw db: unknown argument second$/],
  ])('refuses %j with the kernel usage error, exit 2 and the usage', async (args, message) => {
    const cwd = await project();
    const { out, err, opts } = options(cwd, { config: { db: { driver: 'pglite', adopt: { from: 'baseline', through: '0000_baseline.sql' } } } });
    expect(await dbCommand.run(args, opts)).toBe(2);
    expect(err[0]).toMatch(message);
    expect(err.at(-1)).toMatch(/--tenant runs them in that tenant/);
    expect(out).toEqual([]);
  });

  it('create writes an empty numbered migration that migrate applies like any other', async () => {
    const cwd = await project();
    const pglite = track(openDb({ driver: 'pglite' }));
    const connect = async (): Promise<Db> => ({ ...pglite, close: async () => undefined });
    const { out, err, opts } = options(cwd, { connect, config: { db: { driver: 'pglite' } } });
    expect(await dbCommand.run(['diff', 'init'], opts)).toBe(0);
    expect(await dbCommand.run(['create', 'backfill_names'], opts)).toBe(0);
    expect(out.at(-1)).toBe('wrote packages/db/migrations/0001_backfill_names.sql');
    const file = join(cwd, 'packages/db/migrations/0001_backfill_names.sql');
    expect(await readFile(file, 'utf8')).toMatch(/^-- backfill_names: hand-written SQL/);
    const code = await dbCommand.run(['migrate'], opts);
    expect(err).toEqual([]);
    expect(code).toBe(0);
    expect(out.slice(-4)).toEqual([
      'applying 0000_init.sql',
      expect.stringMatching(/^applied 0000_init\.sql in \d+\.\ds$/),
      'applying 0001_backfill_names.sql',
      expect.stringMatching(/^applied 0001_backfill_names\.sql in \d+\.\ds$/),
    ]);
    expect(await dbCommand.run(['create'], opts)).toBe(2);
    expect(await dbCommand.run(['create', 'Bad-Name'], opts)).toBe(1);
    expect(err.at(-1)).toMatch(/^db\.diff\.name: /);
  });

  describe('reset', () => {
    const REMOTE = 'postgres://app:fixture-pw@db.example.test:5432/shop';
    const LOCAL = 'postgres://app:fixture-pw@127.0.0.1:5432/shop';

    /** A migrated database with a table that only a reset drops, and the command options for `env` and `url`. */
    async function stray(env: string | undefined, url: string | undefined, answer?: string) {
      const cwd = await project();
      const pglite = track(openDb({ driver: 'pglite' }));
      const questions: string[] = [];
      const { out, err, opts } = options(cwd, {
        connect: async () => ({ ...pglite, close: async () => undefined }),
        config: { db: url === undefined ? { driver: 'pglite' } : { driver: 'pg', url } },
        ask: async (question) => {
          questions.push(question);
          return answer;
        },
        ...(env === undefined ? {} : { env }),
      });
      expect(await dbCommand.run(['diff', 'init'], opts)).toBe(0);
      expect(await dbCommand.run(['migrate'], opts)).toBe(0);
      await pglite.execute(sql`create table stray (id int)`);
      const holds = async (table: string): Promise<boolean> => (await pglite.execute(sql`select to_regclass(${table}) is not null as t`)).rows[0]?.t === true;
      return { out, err, opts, questions, holds };
    }

    it.each([
      ['local', undefined],
      ['local', LOCAL],
      ['local', 'postgres://app@localhost/shop'],
      ['local', 'postgres://app@[::1]:5432/shop'],
      ['local', 'postgres://app@db.example.test/shop?host=/var/run/postgresql'],
      ['test', undefined],
      ['test', REMOTE],
    ])('drops every table and applies the migrations again in %s on %s with no question', async (env, url) => {
      const t = await stray(env, url);
      expect(await dbCommand.run(['reset'], t.opts)).toBe(0);
      expect(t.out.at(-1)).toBe(`reset the ${env} database; applied 0000_init.sql`);
      expect({ questions: t.questions, err: t.err, stray: await t.holds('stray'), articles: await t.holds('articles') }).toEqual({ questions: [], err: [], stray: false, articles: true });
    });

    it.each([
      [undefined, REMOTE, 'local', 'db.example.test'],
      ['local', 'postgres://app@127.example.test/shop', 'local', '127.example.test'],
      ['local', 'postgres://app@localhost/shop?host=db.example.test', 'local', 'db.example.test'],
      ['staging', REMOTE, 'staging', 'db.example.test'],
      ['production', REMOTE, 'production', 'db.example.test'],
      ['production', LOCAL, 'production', '127.0.0.1'],
    ])('names the environment %s, the host and the database of %s, and resets after DELETE', async (env, url, name, host) => {
      const t = await stray(env, url, 'DELETE');
      expect(await dbCommand.run(['reset'], t.opts)).toBe(0);
      expect(t.err).toEqual(['lw db reset drops every table of this database:', `  environment: ${name}`, `  host: ${host}`, '  database: shop']);
      expect(t.questions).toEqual(['Type DELETE to go on: ']);
      expect(t.out.at(-1)).toBe(`reset the ${name} database; applied 0000_init.sql`);
      expect(await t.holds('stray')).toBe(false);
    });

    it.each([['delete'], ['yes'], [''], [undefined]])('changes nothing and exits 2 on the answer %j', async (answer) => {
      const t = await stray('production', REMOTE, answer);
      expect(await dbCommand.run(['reset'], t.opts)).toBe(2);
      expect(t.err.at(-1)).toBe('lw db reset: DELETE was not typed, so nothing changed');
      expect(await t.holds('stray')).toBe(true);
    });

    it('asks in production on PGlite and names this machine', async () => {
      const t = await stray('production', undefined, undefined);
      expect(await dbCommand.run(['reset'], t.opts)).toBe(2);
      expect(t.err.slice(1, 4)).toEqual(['  environment: production', '  host: this machine', '  database: PGlite in memory']);
      expect(await t.holds('stray')).toBe(true);
    });
  });

  describe('askLine', () => {
    it.each([
      ['a line of a pipe', ['DELETE\n'], 'DELETE'],
      ['a last line with no newline', ['DELETE'], 'DELETE'],
      ['an empty input', [], undefined],
    ])('shows the question and reads %s', async (_, chunks, answer) => {
      const shown: string[] = [];
      const output = new Writable({
        write(chunk, _encoding, done) {
          shown.push(String(chunk));
          done();
        },
      });
      expect(await askLine('Type DELETE to go on: ', Readable.from(chunks), output)).toBe(answer);
      expect(shown.join('')).toBe('Type DELETE to go on: ');
    });
  });

  it('seed runs the seed files in name order, each in a transaction; a named seed runs alone', async () => {
    const cwd = await project();
    const pglite = track(openDb({ driver: 'pglite' }));
    const connect = async (): Promise<Db> => ({ ...pglite, close: async () => undefined });
    const { out, err, opts } = options(cwd, { connect, config: { db: { driver: 'pglite' } } });
    expect(await dbCommand.run(['seed'], opts)).toBe(0);
    expect(out.at(-1)).toBe('no seeds in packages/db/seeds');

    const seeds = join(cwd, 'packages/db/seeds');
    await mkdir(seeds, { recursive: true });
    const seed = (body: string): string => `import { sql } from 'drizzle-orm';\nexport default async function ({ db, out }) {\n${body}\n}\n`;
    await writeFile(join(seeds, '01-table.mts'), seed("  await db.execute(sql`create table if not exists seeded (name text)`);\n  out('table ready');"));
    await writeFile(join(seeds, '02-rows.mts'), seed("  await db.execute(sql`insert into seeded values ('a'), ('b')`);"));
    await writeFile(join(seeds, '03-broken.mts'), seed("  await db.execute(sql`insert into seeded values ('half')`);\n  throw new Error('boom');"));
    await writeFile(join(seeds, 'README.md'), 'not a seed\n');

    expect(await dbCommand.run(['seed'], opts)).toBe(1);
    expect(out).toContain('table ready');
    expect(err.at(-1)).toMatch(/^db\.seed\.failed: Seed 03-broken failed: boom/);
    expect((await pglite.execute(sql`select name from seeded order by name`)).rows).toEqual([{ name: 'a' }, { name: 'b' }]);

    expect(await dbCommand.run(['seed', '02-rows'], opts)).toBe(0);
    expect(out.at(-1)).toBe('seeded 02-rows');
    expect((await pglite.execute(sql`select count(*)::int as n from seeded`)).rows).toEqual([{ n: 4 }]);
    expect(await dbCommand.run(['seed', 'nope'], opts)).toBe(1);
    expect(err.at(-1)).toMatch(/^db\.seed\.unknown: No seed nope/);
  });

  it('seed takes the tenant of --tenant, else the bound tenant, else the one of db.defaultTenant', async () => {
    const cwd = await project();
    const connect = async (cfg: DbConfig): Promise<Db> => {
      const pglite = track(openDb(cfg));
      return { ...pglite, close: async () => undefined };
    };
    const index = join(import.meta.dirname, '../../../src/index.mts');
    const seeds = join(cwd, 'packages/db/seeds');
    await mkdir(seeds, { recursive: true });
    await writeFile(join(seeds, 'tenant.mts'), `import { currentTenant } from ${JSON.stringify(index)};\nexport default async ({ out }) => out(\`tenant ${'${currentTenant()}'}\`);\n`);
    const tenant = '0190f0f0-0000-7000-8000-00000000000a';
    const seen = async (args: string[], db: Record<string, unknown>) => {
      const { out, err, opts } = options(cwd, { connect, config: { db: { driver: 'pglite', ...db } } });
      return { code: await dbCommand.run(['seed', ...args], opts), out, err };
    };
    expect(await seen([], {})).toEqual({ code: 0, out: ['tenant undefined', 'seeded tenant'], err: [] });
    expect(await seen([], { defaultTenant: true })).toMatchObject({ out: [`tenant ${DEFAULT_TENANT_ID}`, 'seeded tenant'] });
    expect(await seen(['--tenant', tenant], { defaultTenant: true })).toMatchObject({ out: [`tenant ${tenant}`, 'seeded tenant'] });
    expect(await asTenant(tenant, () => seen([], { defaultTenant: true }))).toMatchObject({ out: [`tenant ${tenant}`, 'seeded tenant'] });
    const bad = await seen(['--tenant', 'acme'], {});
    expect([bad.code, bad.out, bad.err[0]]).toEqual([1, [], expect.stringMatching(/^db\.tenant\.invalid/)]);
  });

  it('finds the project schema and extension files by default; module tables come only through sources', async () => {
    const cwd = await project();
    const { out, opts } = options(cwd);
    delete (opts as Partial<DbCommandOptions>).sources;
    expect(await dbCommand.run(['schema'], opts)).toBe(0);
    expect(out).toEqual(['wrote packages/db/.lw/schema.gen.mts (3 tables)']);
    const snapshot = JSON.parse(await readFile(join(cwd, 'contracts/db/snapshot.json'), 'utf8')) as { tables: Array<{ identifier: string }> };
    expect(snapshot.tables.map((t) => t.identifier)).toEqual(['app_articles', 'app_countries', 'auth_users']);
  });

  it('diff, migrate and reset adopt the drizzle-kit history that db.adopt names', async () => {
    const cwd = await project();
    await cp(KIT_HISTORY, join(cwd, 'packages/db/drizzle'), { recursive: true });
    const pglite = track(openDb({ driver: 'pglite' }));
    await drizzleKitMigrate(pglite);
    const connect = async (): Promise<Db> => ({ ...pglite, close: async () => undefined });
    const config = { db: { driver: 'pglite', adopt: { from: 'drizzle-kit', folder: 'packages/db/drizzle' } } };
    const { out, err, opts } = options(cwd, { connect, config, sources: [join(import.meta.dirname, '..', '..', 'support', 'drizzle-kit.mts')] });

    expect(await dbCommand.run(['diff', 'notes_archived'], opts)).toBe(0);
    expect(out.at(-1)).toBe('wrote packages/db/migrations/0000_notes_archived.sql (1 statements)');
    expect(await dbCommand.run(['migrate'], opts)).toBe(0);
    expect(out.slice(-3)).toEqual([
      'applying 0000_notes_archived.sql',
      expect.stringMatching(/^applied 0000_notes_archived\.sql in \d+\.\ds$/),
      `adopted the drizzle-kit history: baseline ${KIT_BASELINE}, ran 0 drizzle-kit migrations`,
    ]);
    expect(await dbCommand.run(['reset'], { ...opts, env: 'test' })).toBe(0);
    expect(out.slice(-2)).toEqual([
      `adopted the drizzle-kit history: baseline ${KIT_BASELINE}, ran ${KIT_TAGS.length} drizzle-kit migrations`,
      'reset the test database; applied 0000_notes_archived.sql',
    ]);
    expect(err).toEqual([]);
  });

  it('refuses a db.adopt folder that is the migration folder', async () => {
    const cwd = await project();
    const config = { db: { driver: 'pglite', adopt: { from: 'drizzle-kit', folder: 'packages/db/migrations' } } };
    const { err, opts } = options(cwd, { config });
    expect(await dbCommand.run(['migrate'], opts)).toBe(1);
    expect(err.at(-1)).toMatch(/^db\.adopt\.folder: /);
  });
});

describe('lw db import', () => {
  it('writes table files from the metadata that a second diff reads with no change', async () => {
    const cwd = await project();
    await linkPackage(cwd);
    await writeFile(join(cwd, 'groups.json'), JSON.stringify(GROUPS));
    const calls: string[][] = [];
    const importer = async (target: string, dir: string): Promise<string> => {
      calls.push([target, dir]);
      return JSON.stringify(IMPORTED);
    };
    const pglite = track(openDb({ driver: 'pglite' }));
    const connect = async (): Promise<Db> => ({ ...pglite, close: async () => undefined });
    const config = { db: { driver: 'pglite' }, apps: { admin: { runtime: 'python', path: 'services/admin' } } };
    const out = ['packages/db/src/imported/catalog.mts', 'packages/db/src/imported/product_tags.mts'];
    const { out: lines, err, opts } = options(cwd, { config, importer, connect, sources: out.map((f) => join(cwd, f)) });
    const args = ['import', '--from-sqlalchemy', 'app.models:metadata', '--app', 'admin', '--out', 'packages/db/src/imported', '--group', 'groups.json'];

    expect(await dbCommand.run(args, opts)).toBe(0);
    expect(calls).toEqual([['app.models:metadata', join(cwd, 'services/admin')]]);
    expect(lines).toEqual([
      `wrote ${out[0]} (2 tables)`,
      `wrote ${out[1]} (1 tables)`,
      'unsupported enum product_status of table products: write it in a raw SQL migration (lw db create)',
      'unsupported table events of table events: write it in a raw SQL migration (lw db create)',
      'unsupported index ix_products_tags of table products: write it in a raw SQL migration (lw db create)',
    ]);
    await mkdir(join(cwd, 'packages/db/migrations'), { recursive: true });
    await writeFile(join(cwd, 'packages/db/migrations/0000_types.sql'), "CREATE TYPE product_status AS ENUM ('draft', 'live');\n");
    expect(await dbCommand.run(['diff', 'baseline'], opts)).toBe(0);
    const baseline = await readFile(join(cwd, 'packages/db/migrations/0001_baseline.sql'), 'utf8');
    expect(baseline).toContain('"price" double precision NOT NULL');
    expect(baseline).toContain('"status" "product_status" NOT NULL');
    expect(baseline).toContain('CONSTRAINT "orgs_slug_key" UNIQUE("slug")');
    expect(baseline).toContain('ON DELETE cascade ON UPDATE cascade');
    expect(baseline).toContain('CONSTRAINT "products_price_positive" CHECK (price > 0)');
    expect(baseline).toContain('CREATE INDEX "ix_products_org_live" ON "products" USING btree ("org_id") WHERE deleted_at IS NULL;');
    const snapshot = JSON.parse(await readFile(join(cwd, 'contracts/db/snapshot.json'), 'utf8')) as { enums?: unknown };
    expect(snapshot.enums).toEqual({ product_status: ['draft', 'live'] });

    expect(await dbCommand.run(args, opts)).toBe(0);
    expect(await dbCommand.run(['diff', 'again'], opts)).toBe(0);
    expect(lines.at(-1)).toBe('no schema change, no migration written');
    expect(await dbCommand.run(['migrate'], opts)).toBe(0);
    expect(lines.slice(-4).filter((l) => l.startsWith('applied '))).toEqual([expect.stringMatching(/^applied 0000_types\.sql in /), expect.stringMatching(/^applied 0001_baseline\.sql in /)]);
    expect(err).toEqual([]);
  });

  it('finds the app by name in the resolved apps list that the CLI passes', async () => {
    const cwd = await project();
    const dirs: string[] = [];
    const importer = async (_target: string, dir: string): Promise<string> => (dirs.push(dir), JSON.stringify(IMPORTED));
    const apps = resolveApps({ apps: { admin: { runtime: 'node' }, automation: { runtime: 'python', path: 'services/automation' } } });
    const { opts } = options(cwd, { config: { apps }, importer });
    expect(await dbCommand.run(['import', '--from-sqlalchemy', 'm:x', '--app', 'automation', '--out', 'out'], opts)).toBe(0);
    expect(dirs).toEqual([join(cwd, 'services/automation')]);
  });

  it('refuses an app that the apps section does not name', async () => {
    const cwd = await project();
    const config = { apps: { api: { runtime: 'node' } } };
    const { err, opts } = options(cwd, { config, importer: async () => JSON.stringify(IMPORTED) });
    expect(await dbCommand.run(['import', '--from-sqlalchemy', 'm:x', '--app', 'admin', '--out', 'out'], opts)).toBe(1);
    expect(err.at(-1)).toMatch(/^db\.import\.app: /);
  });

  it('prints each constraint name that Postgres shortens to 63 bytes', async () => {
    const cwd = await project();
    await linkPackage(cwd);
    const shortened = [{ kind: 'foreign_key', name: 'orders_customer_fkey', full: 'orders_customer_account_fkey', table: 'orders' }];
    const importer = async (): Promise<string> => JSON.stringify({ ...IMPORTED, shortened });
    const config = { apps: { admin: { runtime: 'python' } } };
    const { out, opts } = options(cwd, { config, importer });
    expect(await dbCommand.run(['import', '--from-sqlalchemy', 'm:x', '--app', 'admin', '--out', 'out'], opts)).toBe(0);
    expect(out.at(-1)).toBe('shortened foreign_key orders_customer_account_fkey of table orders to orders_customer_fkey: Postgres keeps 63 bytes of a name');
  });
});

describe('lw db adopt --baseline', () => {
  async function adoptProject(priceType: string): Promise<{ cwd: string; target: Db }> {
    const cwd = await project();
    await mkdir(join(cwd, 'packages/db/migrations'), { recursive: true });
    await writeFile(join(cwd, 'packages/db/migrations/0000_baseline.sql'), 'CREATE TABLE "items" ("id" integer PRIMARY KEY NOT NULL, "price" integer NOT NULL);\n');
    const target = track(openDb({ driver: 'pglite' }));
    await target.execute(sql.raw(`create table items (id integer primary key, price ${priceType} not null)`));
    return { cwd, target };
  }

  function adoptOptions(cwd: string, target: Db) {
    const config = { db: { driver: 'pglite', adopt: { from: 'baseline', through: '0000_baseline.sql' } } };
    return options(cwd, { config, connect: async () => ({ ...target, close: async () => undefined }), dumpSchema: catalogDump, scratch: pgliteScratch });
  }

  it('records the baseline and prints the fingerprint on an equal database', async () => {
    const { cwd, target } = await adoptProject('integer');
    const { out, opts } = adoptOptions(cwd, target);
    expect(await dbCommand.run(['adopt', '--baseline'], opts)).toBe(0);
    expect(out[0]).toBe('recorded the baseline as applied: 0000_baseline.sql');
    expect(out[1]).toMatch(/^fingerprint sha256:[0-9a-f]{64}$/);
    expect(await dbCommand.run(['pending'], opts)).toBe(0);
  });

  it('refuses a database with one changed column and prints the differing lines', async () => {
    const { cwd, target } = await adoptProject('bigint');
    const { out, err, opts } = adoptOptions(cwd, target);
    expect(await dbCommand.run(['adopt', '--baseline', '--check'], opts)).toBe(1);
    expect(out).toEqual([]);
    expect(err).toEqual([
      'db.adopt.different: the database schema differs from the baseline in 2 lines; nothing changed.',
      'the first 2 lines ("-" only in the baseline, "+" only in the database):',
      '- CREATE TABLE public.items: price integer NOT NULL',
      '+ CREATE TABLE public.items: price bigint NOT NULL',
    ]);
  });

  it('gives the scratch database the server of --scratch-url', async () => {
    const { cwd, target } = await adoptProject('integer');
    const { opts } = adoptOptions(cwd, target);
    const asked: Array<string | undefined> = [];
    const scratch: NonNullable<DbCommandOptions['scratch']> = (_db, _cfg, scratchUrl) => {
      asked.push(scratchUrl);
      return pgliteScratch();
    };
    expect(await dbCommand.run(['adopt', '--baseline', '--check', '--scratch-url', 'postgres://admin@scratch.test:5432/postgres'], { ...opts, scratch })).toBe(0);
    expect(await dbCommand.run(['adopt', '--baseline', '--check'], { ...opts, scratch })).toBe(0);
    expect(asked).toEqual(['postgres://admin@scratch.test:5432/postgres', undefined]);
  });

  it('refuses to run without --baseline or without a baseline in db.adopt', async () => {
    const { cwd, target } = await adoptProject('integer');
    const { err, opts } = adoptOptions(cwd, target);
    expect(await dbCommand.run(['adopt'], opts)).toBe(2);
    expect(await dbCommand.run(['adopt', '--baseline'], { ...opts, config: { db: { driver: 'pglite' } } })).toBe(1);
    expect(err.at(-1)).toMatch(/^db\.adopt\.config: /);
  });

  it('leaves each --exclude-table out of the dump, in both flag forms', async () => {
    const { cwd, target } = await adoptProject('integer');
    const { opts } = adoptOptions(cwd, target);
    const asked: string[][] = [];
    const dumpSchema: NonNullable<DbCommandOptions['dumpSchema']> = (db, exclude) => {
      asked.push(exclude);
      return catalogDump(db, exclude);
    };
    expect(await dbCommand.run(['adopt', '--baseline', '--check', '--exclude-table', 'audit.events', '--exclude-table=core.jobs'], { ...opts, dumpSchema })).toBe(0);
    expect(asked).toEqual([[migrationsTable(), 'audit.events', 'core.jobs']]);
  });

  const TARGET_URL = 'postgres://lw@db.example.test:5432/app';
  const SCRATCH_FIX = 'a pg_hba.conf rule that lets the role connect to the lw_adopt_* databases (database all, or /^lw_adopt_ on Postgres 16 and later)';
  const dialect = new PgDialect();

  /** `db` with each `create database`, `drop database` and `pg_terminate_backend` statement sent to `onServer` instead. */
  function serverStatements(db: Db, onServer: (text: string) => Promise<void>): Db {
    const execute = async (query: SQLWrapper | string): Promise<unknown> => {
      const text = typeof query === 'string' ? query : dialect.sqlToQuery(query.getSQL()).sql;
      if (/^(create|drop) database |pg_terminate_backend/.test(text)) {
        await onServer(text);
        return { rows: [] };
      }
      return db.execute(query);
    };
    return { ...db, execute, close: async () => undefined } as unknown as Db;
  }

  function pgOptions(cwd: string, connect: (cfg: { url?: string | undefined }) => Promise<Db>) {
    const config = { db: { driver: 'pg', url: TARGET_URL, adopt: { from: 'baseline', through: '0000_baseline.sql' } } };
    return options(cwd, { config, connect });
  }

  it('records the baseline on a different schema only with --force-record, and prints the diff', async () => {
    const { cwd, target } = await adoptProject('bigint');
    const refused = adoptOptions(cwd, target);
    expect(await dbCommand.run(['adopt', '--baseline'], refused.opts)).toBe(1);
    expect(refused.err[0]).toBe('db.adopt.different: the database schema differs from the baseline in 2 lines; nothing changed.');
    const forced = adoptOptions(cwd, target);
    expect(await dbCommand.run(['adopt', '--baseline', '--force-record'], forced.opts)).toBe(0);
    expect(forced.err).toEqual([
      'db.adopt.different: the database schema differs from the baseline in 2 lines; --force-record recorded the baseline anyway.',
      'the first 2 lines ("-" only in the baseline, "+" only in the database):',
      '- CREATE TABLE public.items: price integer NOT NULL',
      '+ CREATE TABLE public.items: price bigint NOT NULL',
    ]);
    expect(forced.out).toEqual(['recorded the baseline as applied: 0000_baseline.sql']);
    const [file] = await readMigrations(join(cwd, 'packages/db/migrations'));
    const rows = (await target.execute(sql`select name, checksum from db_migrations`)).rows;
    expect(rows).toEqual([{ name: '0000_baseline.sql', checksum: file?.checksum }]);
  });

  it('refuses --force-record without --baseline and together with --check', async () => {
    const { cwd, target } = await adoptProject('integer');
    const alone = adoptOptions(cwd, target);
    expect(await dbCommand.run(['adopt', '--force-record'], alone.opts)).toBe(2);
    expect(alone.err[0]).toBe('--force-record needs --baseline.');
    const both = adoptOptions(cwd, target);
    expect(await dbCommand.run(['adopt', '--baseline', '--check', '--force-record'], both.opts)).toBe(2);
    expect(both.err[0]).toBe('--check writes nothing and --force-record records the baseline. Pass one of them.');
  });

  it('names CREATEDB, pg_hba and --scratch-url when the target role cannot create the scratch database', async () => {
    const { cwd, target } = await adoptProject('integer');
    const server = serverStatements(target, async () => {
      throw new Error('permission denied to create database');
    });
    const { err, opts } = pgOptions(cwd, async () => server);
    expect(await dbCommand.run(['adopt', '--baseline', '--check'], opts)).toBe(1);
    const name = /lw_adopt_[0-9a-f]{8}/.exec(err.at(-1) ?? '')?.[0];
    expect(err.at(-1)).toBe(
      `db.adopt.scratch: Cannot create the scratch database ${name} on the server of db.url: permission denied to create database. The role of db.url needs CREATEDB and ${SCRATCH_FIX}, or pass --scratch-url <url> with the admin URL of another Postgres server.`,
    );
  });

  it('names pg_hba and drops the scratch database when the server refuses a connection to it', async () => {
    const { cwd, target } = await adoptProject('integer');
    const statements: string[] = [];
    const server = serverStatements(target, async (text) => {
      statements.push(text);
    });
    let scratchClosed = false;
    const refused = {
      execute: async () => {
        throw new Error('no pg_hba.conf entry for host "10.0.0.5", user "lw", database "lw_adopt", no encryption');
      },
      close: async () => {
        scratchClosed = true;
      },
    } as unknown as Db;
    const { err, opts } = pgOptions(cwd, async (cfg) => (cfg.url === TARGET_URL ? server : refused));
    expect(await dbCommand.run(['adopt', '--baseline', '--check'], opts)).toBe(1);
    const name = /lw_adopt_[0-9a-f]{8}/.exec(err.at(-1) ?? '')?.[0];
    expect(err.at(-1)).toBe(
      `db.adopt.scratch: The server of db.url created the scratch database ${name} but refused a connection to it: no pg_hba.conf entry for host "10.0.0.5", user "lw", database "lw_adopt", no encryption. The role of db.url needs CREATEDB and ${SCRATCH_FIX}, or pass --scratch-url <url> with the admin URL of another Postgres server. The scratch database is dropped.`,
    );
    expect(statements).toEqual([
      `create database "${name}"`,
      'select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and usename = current_user and pid <> pg_backend_pid()',
      `drop database if exists "${name}"`,
    ]);
    expect(scratchClosed).toBe(true);
  });

  it('creates the scratch database through --scratch-url and names that server when it fails', async () => {
    const { cwd, target } = await adoptProject('integer');
    const server = serverStatements(target, async () => {
      throw new Error('the target server must not create the scratch database');
    });
    const admin = serverStatements(target, async () => {
      throw new Error('permission denied to create database');
    });
    let adminClosed = false;
    const closeAdmin = async (): Promise<void> => {
      adminClosed = true;
    };
    const { err, opts } = pgOptions(cwd, async (cfg) => (cfg.url === TARGET_URL ? server : { ...admin, close: closeAdmin }));
    expect(await dbCommand.run(['adopt', '--baseline', '--check', '--scratch-url', 'postgres://admin@scratch.test:5432/postgres'], opts)).toBe(1);
    const name = /lw_adopt_[0-9a-f]{8}/.exec(err.at(-1) ?? '')?.[0];
    expect(err.at(-1)).toBe(
      `db.adopt.scratch: Cannot create the scratch database ${name} on the server of --scratch-url: permission denied to create database. The role of --scratch-url needs CREATEDB and ${SCRATCH_FIX}.`,
    );
    expect(adminClosed).toBe(true);
  });
});

describe('lw db tables', () => {
  /** A renderer that writes one line per table, so a schema change moves one line. */
  const python = async (_code: string, input: string): Promise<string> => {
    const tables = (JSON.parse(input) as { tables: Array<{ name: string }> }).tables.map((t) => `# ${t.name}`);
    return ['# tables.py', ...tables, ''].join('\n');
  };
  const TABLES = 'packages/py/src/core/tables.py';
  const config = { db: { driver: 'pglite', python: { tables: TABLES } } };

  it('writes tables.py to db.python.tables in a project without module api', async () => {
    const cwd = await project();
    expect(await dbCommand.run(['schema'], options(cwd).opts)).toBe(0);
    const { out, err, opts } = options(cwd, { config, python });
    expect(await dbCommand.run(['tables'], opts)).toBe(0);
    expect({ out, err }).toEqual({ out: [`wrote ${TABLES}`], err: [] });
    const names = (JSON.parse(await readFile(join(cwd, 'contracts/db/snapshot.json'), 'utf8')) as { tables: Array<{ name: string }> }).tables.map((t) => t.name);
    expect(await readFile(join(cwd, TABLES), 'utf8')).toBe(['# tables.py', ...names.map((n) => `# ${n}`), ''].join('\n'));
  });

  it('exits 1 with the first differing line after a schema change and writes nothing', async () => {
    const cwd = await project();
    const writing = options(cwd, { config, python });
    expect(await dbCommand.run(['schema'], writing.opts)).toBe(0);
    expect(writing.out).toEqual(['wrote packages/db/.lw/schema.gen.mts (4 tables)', `wrote ${TABLES}`]);
    const current = options(cwd, { config, python });
    expect(await dbCommand.run(['tables', '--check'], current.opts)).toBe(0);
    expect(current.out).toEqual([`tables.py is current: ${TABLES}`]);
    const before = await readFile(join(cwd, TABLES), 'utf8');
    const changed = options(cwd);
    delete (changed.opts as Partial<DbCommandOptions>).sources;
    expect(await dbCommand.run(['schema'], changed.opts)).toBe(0);
    const stale = options(cwd, { config, python });
    expect(await dbCommand.run(['tables', '--check'], stale.opts)).toBe(1);
    const wanted = (await python('', await readFile(join(cwd, 'contracts/db/snapshot.json'), 'utf8'))).split('\n');
    const line = wanted.findIndex((l, i) => l !== before.split('\n')[i]);
    expect(stale.err).toEqual([`db.tables.stale: ${TABLES} line ${line + 1}: expected ${JSON.stringify(wanted[line])}, found ${JSON.stringify(before.split('\n')[line])}. Run lw db tables.`]);
    expect(await readFile(join(cwd, TABLES), 'utf8')).toBe(before);
  });

  it('writes tables.py into each package of a Python app without db.python.tables', async () => {
    const cwd = await project();
    await mkdir(join(cwd, 'apps/ai/src/app_ai'), { recursive: true });
    await writeFile(join(cwd, 'apps/ai/src/app_ai/__init__.py'), '');
    expect(await dbCommand.run(['schema'], options(cwd).opts)).toBe(0);
    const apps = resolveApps({ apps: { ai: { runtime: 'python' } } });
    const { out, opts } = options(cwd, { config: { apps }, python });
    expect(await dbCommand.run(['tables'], opts)).toBe(0);
    expect(out).toEqual(['wrote apps/ai/src/app_ai/tables.py']);
  });

  it('refuses a project with no snapshot or no tables.py target', async () => {
    const cwd = await project();
    const missing = options(cwd, { config, python });
    expect(await dbCommand.run(['tables'], missing.opts)).toBe(1);
    expect(missing.err).toEqual(['db.tables.snapshot: contracts/db/snapshot.json is missing; run lw db schema first.']);
    expect(await dbCommand.run(['schema'], options(cwd).opts)).toBe(0);
    const none = options(cwd, { python });
    expect(await dbCommand.run(['tables'], none.opts)).toBe(1);
    expect(none.err).toEqual(['db.tables.target: No tables.py target: set db.python.tables, or add a Python app with a package in <app>/src/.']);
  });
});
