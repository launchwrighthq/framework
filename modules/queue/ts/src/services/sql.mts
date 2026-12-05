// Small SQL parts that the raw statements of the queue share.
import { type SQL, sql } from 'drizzle-orm';

/** The `rows` of a result of `db.execute`. */
export function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

/** A `timestamptz` value, or SQL null. */
export function stamp(at: Date | null): SQL {
  return at === null ? sql`null::timestamptz` : sql`${at.toISOString()}::timestamptz`;
}

/** A list of text values for `in (...)`. */
export function states(values: readonly string[]): SQL {
  return sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  );
}
