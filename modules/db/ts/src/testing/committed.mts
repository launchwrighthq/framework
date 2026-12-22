// The `committedDb` fixture: the worker database with real commits, for code
// that opens its own connection, thread or process. Each test starts with empty tables.
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeEach, expect } from 'vitest';
import { type Db, pgClientDb } from '../services/client.mts';
import { migrationsTable } from '../services/migrate.mts';
import { acrossTenants } from '../services/tenant-context.mts';
import { type SchemaSource, sourceDatabase, sourceMap } from './template.mts';

export interface CommittedDb {
  /** A connection to the worker database. Its writes commit. */
  readonly db: Db;
  /** The worker database URL, for code under test that opens its own connection. */
  readonly url: string;
}

/** Sets every used sequence of the `public` schema back to its start. A rolled back insert also uses one. */
async function resetSequences(db: Db): Promise<void> {
  await db.execute(sql`select setval(format('%I.%I', schemaname, sequencename), start_value, false) from pg_sequences where schemaname = 'public' and last_value is not null`);
}

/**
 * Truncates the tables of the `public` schema that hold rows, and resets the used sequences. The
 * table of applied migrations stays. Gives the truncated table names.
 */
export function truncateFilled(db: Db): Promise<string[]> {
  return acrossTenants('empty the test database', () => truncateTables(db));
}

async function truncateTables(db: Db): Promise<string[]> {
  const tables = (
    await db.execute(
      sql`select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname <> ${migrationsTable(db.tables)} order by c.relname`,
    )
  ).rows as Array<{ name: string }>;
  await resetSequences(db);
  if (tables.length === 0) return [];
  const probes = tables.map((t) => sql`select ${t.name} as name where exists (select 1 from ${sql.identifier(t.name)})`);
  const filled = ((await db.execute(sql.join(probes, sql` union all `))).rows as Array<{ name: string }>).map((r) => r.name);
  if (filled.length === 0) return [];
  await db.execute(
    sql`truncate ${sql.join(
      filled.map((name) => sql.identifier(name)),
      sql`, `,
    )} restart identity cascade`,
  );
  return filled;
}

/** The worker databases that hold no committed row of a test, in this process. Test files share it. */
function cleanUrls(): Set<string> {
  const g = globalThis as Record<symbol, Set<string> | undefined>;
  const key = Symbol.for('launchwright.db.testing.clean');
  return (g[key] ??= new Set());
}

/**
 * Truncates the worker database once before the first rollback test of this process. A committed
 * test leaves its rows (truncate before, not after), and a run before this one can too.
 * After that, each rollback test leaves nothing.
 */
export async function cleanBeforeRollback(db: Db, url: string): Promise<void> {
  if (cleanUrls().has(url)) return;
  await truncateFilled(db);
  cleanUrls().add(url);
}

/**
 * The worker database of one test file, without a rollback. Call it at the top of the file: it
 * registers a `beforeEach` that truncates the tables with rows (before the test, not after) and an
 * `afterAll` that closes the connection.
 */
export async function committedDb(source: SchemaSource = {}): Promise<CommittedDb> {
  const url = await sourceDatabase(source, undefined, expect.getState().testPath);
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const db = pgClientDb(client, sourceMap(source), source.renameBy);
  beforeEach(async () => {
    await truncateFilled(db);
    cleanUrls().delete(url);
  });
  afterAll(() => db.close());
  return { db, url };
}
