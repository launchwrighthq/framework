// SQL helpers: change guards for upserts and updates, the SQLSTATE of a driver error, and LIKE escapes.
import { type Column, getTableColumns, type SQL, sql, type Table } from 'drizzle-orm';
import { messageOf } from '@launchwrighthq/kernel';
import type { Db } from './client.mts';

/** The SQLSTATE codes that framework code reads. */
export const SQLSTATE = {
  uniqueViolation: '23505',
  foreignKeyViolation: '23503',
  queryCanceled: '57014',
  lockNotAvailable: '55P03',
  deadlockDetected: '40P01',
  serializationFailure: '40001',
} as const;

/** The SQLSTATE and the constraint of a failed statement. */
export interface PgError {
  code: string;
  constraint?: string;
}

/**
 * The first link of the `cause` chain of `err` (8 links at most) whose `code` is a SQLSTATE.
 * Drizzle wraps a failed statement in `DrizzleQueryError`, and a module can wrap it again in
 * `LaunchwrightError`. Undefined when no link has one.
 */
function pgLink(err: unknown): { code: string; constraint?: unknown } | undefined {
  for (let e: unknown = err, hops = 0; e && hops < 8; e = (e as { cause?: unknown }).cause, hops++) {
    const { code } = e as { code?: unknown };
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return e as { code: string; constraint?: unknown };
  }
  return undefined;
}

/** The SQLSTATE and the constraint of the Postgres error behind an error. Undefined when there is none. */
export function pgError(err: unknown): PgError | undefined {
  const e = pgLink(err);
  if (e === undefined) return undefined;
  return typeof e.constraint === 'string' ? { code: e.code, constraint: e.constraint } : { code: e.code };
}

/** The message that Postgres gave for a failed statement, else the message of `err`. Drizzle's own message holds only the query. */
export function pgMessage(err: unknown): string {
  return messageOf(pgLink(err) ?? err);
}

/** True when `err` carries SQLSTATE `code`, and the constraint `constraint` when it is given. */
export function isSqlState(err: unknown, code: string, constraint?: string): boolean {
  const e = pgError(err);
  return e !== undefined && e.code === code && (constraint === undefined || e.constraint === constraint);
}

function orOf(terms: SQL[]): SQL {
  return sql`(${sql.join(terms, sql` OR `)})`;
}

/**
 * The `setWhere` of an upsert that writes only when a value changes:
 * `(col IS DISTINCT FROM excluded.col OR ...)`. An upsert without it writes a new row version and
 * a dead tuple even when every value is the same. `IS DISTINCT FROM` treats two nulls as equal and
 * a null against a value as a change. Use it when each `set` entry is `excluded.<column>`.
 */
export function anyChanged(...columns: Column[]): SQL {
  return orOf(columns.map((c) => sql`${c} IS DISTINCT FROM excluded.${sql.identifier(c.name)}`));
}

/**
 * The `where` term of an UPDATE that writes only when a value of `set` changes. The columns come
 * from `table` by the keys of `set`; a key that is not a column adds no term. Undefined for a `set`
 * with no column, which `and()` drops. Each value must be a plain value, not a SQL expression.
 */
export function setChanges(table: Table, set: Record<string, unknown>): SQL | undefined {
  const columns: Record<string, Column> = getTableColumns(table);
  const terms = Object.entries(set).flatMap(([key, value]) => {
    const column = columns[key];
    return column ? [sql`${column} IS DISTINCT FROM ${value}`] : [];
  });
  return terms.length > 0 ? orOf(terms) : undefined;
}

/**
 * `text` with the LIKE metacharacters `%`, `_` and `\` escaped, so a LIKE or ILIKE pattern matches
 * the text as it is. The backslash is the default escape character, so no `ESCAPE` clause is needed.
 */
export function likeEscape(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** A LIKE pattern that matches `text` anywhere: `%<escaped text>%`. */
export function likeContains(text: string): string {
  return `%${likeEscape(text)}%`;
}

/** The `rows` of a result of `db.execute`. */
export function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

/** True when table `name` (or `schema.name`) exists under the `search_path` of `db`. */
export async function tableExists(db: Db, name: string): Promise<boolean> {
  const rows = rowsOf<{ reg: string | null }>(await db.execute(sql`select to_regclass(${name})::text as reg`));
  return rows[0]?.reg != null;
}
