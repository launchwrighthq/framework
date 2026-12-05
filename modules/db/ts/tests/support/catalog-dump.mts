import { sql } from 'drizzle-orm';
import { type Db, openDb, type ScratchDb } from '../../src/index.mts';

/**
 * A stand-in for `pg_dump --schema-only` on PGlite: one `CREATE TABLE` per table of the schema,
 * columns in their order, in the text form of pg_dump. The tables in `exclude` are left out.
 */
export async function catalogDump(db: Db, exclude: string[] = []): Promise<string> {
  const result = (await db.execute(sql`
    select c.relname as "table", a.attname as "column", format_type(a.atttypid, a.atttypmod) as "type", a.attnotnull as "notNull"
    from pg_attribute a join pg_class c on c.oid = a.attrelid
    where c.relnamespace = current_schema()::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    order by c.relname, a.attnum`)) as unknown as { rows: Array<{ table: string; column: string; type: string; notNull: boolean }> };
  const tables = new Map<string, string[]>();
  for (const r of result.rows) {
    if (exclude.includes(r.table)) continue;
    tables.set(r.table, [...(tables.get(r.table) ?? []), `    ${r.column} ${r.type}${r.notNull ? ' NOT NULL' : ''}`]);
  }
  const parts = ['--\n-- PostgreSQL database dump\n--\n', 'SET statement_timeout = 0;\n'];
  for (const [table, columns] of tables) parts.push(`CREATE TABLE ${db.schema}.${table} (\n${columns.join(',\n')}\n);\n`);
  return parts.join('\n');
}

/** A scratch database on its own PGlite, dumped by `catalogDump`. `drop` closes it. */
export async function pgliteScratch(): Promise<ScratchDb> {
  const db = openDb({ driver: 'pglite' });
  return { db, dump: () => catalogDump(db), drop: () => db.close() };
}
