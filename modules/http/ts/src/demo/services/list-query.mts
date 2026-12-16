// Answers a grid query from the rows in memory, in the shape of the recorded list answer. The query
// keys are the ones of the console grid: `page`, `pageSize`, `sort` (`-key` descends), `cursor`,
// the search text `q`, and any other key as an equality filter.
import { type DemoRow } from './match.mts';

/** The query keys that are not filters. */
export const LIST_KEYS: readonly string[] = ['page', 'pageSize', 'sort', 'cursor', 'q'];

/** The cursor that `demoFetch` gives for the row offset `n`. */
export const DEMO_CURSOR_PREFIX = 'demo-';

/** The rows that hold the search text `q` and pass each equality filter of `params`. */
export function filterRows(rows: readonly DemoRow[], params: URLSearchParams): DemoRow[] {
  const q = (params.get('q') ?? '').trim().toLowerCase();
  const filters = [...params.entries()].filter(([k, v]) => !LIST_KEYS.includes(k) && v !== '');
  // A filter on a key that no row holds, such as a date range, is not an equality filter: it stays out.
  const active = filters.filter(([k]) => rows.some((r) => k in r));
  return rows.filter((row) => (q === '' || holdsText(row, q)) && active.every(([k, v]) => fieldEquals(row[k], v)));
}

function holdsText(row: DemoRow, q: string): boolean {
  return Object.values(row).some((v) => (typeof v === 'string' || typeof v === 'number') && String(v).toLowerCase().includes(q));
}

function fieldEquals(value: unknown, wanted: string): boolean {
  if (Array.isArray(value)) return value.some((v) => String(v) === wanted);
  return String(value) === wanted;
}

/** The rows in the order of `sort` (`key` or `-key`). No sort keeps the order. Null and absent values go last. */
export function sortRows(rows: readonly DemoRow[], sort: string | null): DemoRow[] {
  if (sort === null || sort === '' || sort === '-') return [...rows];
  const desc = sort.startsWith('-');
  const key = desc ? sort.slice(1) : sort;
  return [...rows].sort((a, b) => {
    const x = a[key];
    const y = b[key];
    if (x === undefined || x === null) return y === undefined || y === null ? 0 : 1;
    if (y === undefined || y === null) return -1;
    const diff = typeof x === 'number' && typeof y === 'number' ? x - y : compareText(String(x), String(y));
    return desc ? -diff : diff;
  });
}

function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** How a list pages. */
export interface PageOptions {
  /** The page size when the query has none. 0 answers every row. */
  defaultSize: number;
  /** The row offset of each cursor that the recorded answers hold. */
  cursorOffsets: ReadonlyMap<string, number>;
}

/** The row offset of a cursor: a `demo-<n>` cursor, or a recorded one. Another cursor starts at 0. */
export function cursorOffset(cursor: string, offsets: ReadonlyMap<string, number>): number {
  if (cursor.startsWith(DEMO_CURSOR_PREFIX)) {
    const n = Number(cursor.slice(DEMO_CURSOR_PREFIX.length));
    if (Number.isInteger(n) && n >= 0) return n;
  }
  return offsets.get(cursor) ?? 0;
}

function positive(text: string | null): number | undefined {
  const n = Number(text);
  return text !== null && Number.isInteger(n) && n > 0 ? n : undefined;
}

/** One page of the rows, and the cursor of the next page or null on the last page. */
export function pageRows(rows: readonly DemoRow[], params: URLSearchParams, opts: PageOptions): { rows: DemoRow[]; nextCursor: string | null } {
  const size = positive(params.get('pageSize')) ?? opts.defaultSize;
  if (size === 0) return { rows: [...rows], nextCursor: null };
  const cursor = params.get('cursor');
  const offset = cursor !== null && cursor !== '' ? cursorOffset(cursor, opts.cursorOffsets) : ((positive(params.get('page')) ?? 1) - 1) * size;
  const end = offset + size;
  return { rows: rows.slice(offset, end), nextCursor: end < rows.length ? `${DEMO_CURSOR_PREFIX}${end}` : null };
}

/**
 * The answer to a list query in the shape of `template`, a recorded list answer. An array stays an
 * array. An object keeps its other keys, gets the page as `rows`, and gets `total` and `nextCursor`
 * only when the template has them.
 */
export function listAnswer(template: unknown, rows: readonly DemoRow[], query: string, opts: PageOptions): unknown {
  const params = new URLSearchParams(query);
  const matching = sortRows(filterRows(rows, params), params.get('sort'));
  const page = pageRows(matching, params, opts);
  if (Array.isArray(template)) return page.rows;
  const shape = template as Record<string, unknown>;
  return {
    ...shape,
    rows: page.rows,
    ...('total' in shape ? { total: matching.length } : {}),
    ...('nextCursor' in shape ? { nextCursor: page.nextCursor } : {}),
  };
}
