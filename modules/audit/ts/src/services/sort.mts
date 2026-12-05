// The order and the keyset cursor of an audit query. Python twin: `services/query.py`.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { asc, desc, type SQL, sql } from 'drizzle-orm';
import { auditLog } from '../schema.mts';
import type { AuditOrder, AuditSortField } from './types.mts';

const ORDERS: readonly AuditOrder[] = ['desc', 'asc', 'at', '-at', 'actor', '-actor', 'action', '-action'];

const SORT_COLUMNS = { actor: auditLog.actorId, action: auditLog.action } as const;

/** The field and the direction of an order. */
export interface Sort {
  field: AuditSortField;
  dir: 'asc' | 'desc';
}

/** The key of the last row of a page. `value` is the sort value for an order by actor or action. */
export interface Cursor {
  /** The `at` of the row as Postgres text, with microseconds. */
  at: string;
  id: string;
  sort?: { field: string; value: string };
}

export function sortOf(order: AuditOrder | undefined): Sort {
  const given = order ?? 'desc';
  if (!ORDERS.includes(given)) {
    throw new LaunchwrightError('audit.query.order', `The audit order must be one of ${ORDERS.join(', ')}.`, { context: { order: given } });
  }
  if (given === 'desc' || given === 'asc') return { field: 'at', dir: given };
  return given.startsWith('-') ? { field: given.slice(1) as AuditSortField, dir: 'desc' } : { field: given as AuditSortField, dir: 'asc' };
}

/** The ORDER BY of a sort: the field, then `(at, id)`, all in one direction. */
export function orderBy(s: Sort): SQL[] {
  const by = s.dir === 'asc' ? asc : desc;
  const head = s.field === 'at' ? [] : [by(SORT_COLUMNS[s.field])];
  return [...head, by(auditLog.at), by(auditLog.id)];
}

/** The cursor text: base64url of `[at, id]`, or `[at, id, field, value]` for an order by a field. */
export function encodeCursor(c: Cursor): string {
  const parts = c.sort ? [c.at, c.id, c.sort.field, c.sort.value] : [c.at, c.id];
  return Buffer.from(JSON.stringify(parts)).toString('base64url');
}

function cursorError(cause?: unknown): LaunchwrightError {
  return new LaunchwrightError(
    'audit.query.cursor',
    'The audit cursor is not valid. Pass the nextCursor of the previous page in the same order.',
    cause === undefined ? {} : { cause },
  );
}

export function decodeCursor(cursor: string): Cursor {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch (cause) {
    throw cursorError(cause);
  }
  if (!Array.isArray(parsed) || (parsed.length !== 2 && parsed.length !== 4) || !parsed.every((part) => typeof part === 'string')) {
    throw cursorError();
  }
  const [at, id, field, value] = parsed as string[];
  return field === undefined || value === undefined ? { at: at as string, id: id as string } : { at: at as string, id: id as string, sort: { field, value } };
}

/** The row key of the last row of a page in the sort. */
export function cursorOf(s: Sort, row: { atText: string; id: string; actorId: string; action: string }): string {
  if (s.field === 'at') return encodeCursor({ at: row.atText, id: row.id });
  return encodeCursor({ at: row.atText, id: row.id, sort: { field: s.field, value: s.field === 'actor' ? row.actorId : row.action } });
}

/** The keyset condition of the rows after the cursor. A cursor of another order throws `audit.query.cursor`. */
export function after(s: Sort, cursor: string): SQL {
  const c = decodeCursor(cursor);
  const t = auditLog;
  const op = sql.raw(s.dir === 'asc' ? '>' : '<');
  if (s.field === 'at') {
    if (c.sort) throw cursorError();
    return sql`(${t.at}, ${t.id}) ${op} (${c.at}::timestamptz, ${c.id}::uuid)`;
  }
  if (c.sort?.field !== s.field) throw cursorError();
  return sql`(${SORT_COLUMNS[s.field]}, ${t.at}, ${t.id}) ${op} (${c.sort.value}, ${c.at}::timestamptz, ${c.id}::uuid)`;
}
