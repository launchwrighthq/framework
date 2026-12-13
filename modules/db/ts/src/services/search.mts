// The condition of a list search box: one OR of an exact match on each id column and a part match
// (ILIKE) on each text column. Every console list with a search box reads `q` the same way.
import { eq, ilike, or, type SQL, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { likeContains } from './sql.mts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SearchFields {
  /** Columns that match the whole term. A uuid column matches only a term that is a UUID. */
  id?: readonly PgColumn[];
  /** Columns that match a part of the term, with no case. */
  text?: readonly PgColumn[];
}

/** The term of a search box: trimmed, with one leading `@` dropped, so `@ann` finds the handle `ann`. Null when nothing is left. */
export function searchTerm(q: string | null | undefined): string | null {
  const term = (q ?? '').trim().replace(/^@/, '').trim();
  return term === '' ? null : term;
}

/** The exact match of `term` on one id column, or null when the column cannot hold it. */
function idMatch(column: PgColumn, term: string): SQL | null {
  if (column.columnType !== 'PgUUID') return eq(column, term);
  return UUID.test(term) ? eq(column, term.toLowerCase()) : null;
}

/**
 * The condition of the search `q` over `fields`, or undefined when `q` holds no term. It trims
 * `q`, drops a leading `@`, and ORs an exact match on each `id` column with `ILIKE %q%` on each
 * `text` column. `extra` adds more matches of the term, for example a subquery of user ids. A
 * term that no field can hold matches no row.
 */
export function searchWhere(q: string | null | undefined, fields: SearchFields, extra: (term: string) => readonly SQL[] = () => []): SQL | undefined {
  const term = searchTerm(q);
  if (term === null) return undefined;
  const pattern = likeContains(term);
  const matches: SQL[] = [
    ...(fields.id ?? []).flatMap((c) => {
      const match = idMatch(c, term);
      return match === null ? [] : [match];
    }),
    ...(fields.text ?? []).map((c) => ilike(c, pattern)),
    ...extra(term),
  ];
  if (matches.length === 0) return sql`false`;
  return matches.length === 1 ? matches[0] : or(...matches);
}
