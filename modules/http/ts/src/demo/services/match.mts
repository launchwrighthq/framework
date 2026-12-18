// Finds the fixture of a request: the method, the path and the sorted query must be equal, else equal
// with each date value masked. A HEAD request reads the GET fixture.
import { type DemoFixture, maskQuery, normalizeQuery } from './fixtures.mts';

/** A request as `demoFetch` matches it: no origin, no base, a sorted query with no leading `?`. */
export interface DemoRequest {
  method: string;
  path: string;
  query: string;
}

/** A row of a list answer. */
export type DemoRow = Record<string, unknown>;

/** The path with no trailing `/`, except the root. */
export function normalizePath(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.replace(/\/+$/, '') || '/' : path;
}

/**
 * The path and the sorted query of a request URL. `baseUrl` comes off the front first, so a
 * fixture path stays the same for an app that calls an absolute API origin.
 */
export function splitUrl(url: string, baseUrl?: string): { path: string; query: string } {
  const rest = baseUrl !== undefined && baseUrl !== '' && url.startsWith(baseUrl) ? url.slice(baseUrl.length) : url;
  const parsed = new URL(rest, 'http://demo.invalid/');
  return { path: normalizePath(parsed.pathname), query: normalizeQuery(parsed.search) };
}

/** The lookup key of a method, a path and a query. */
export function requestKey(method: string, path: string, query: string): string {
  return `${method.toUpperCase()} ${normalizePath(path)}?${normalizeQuery(query)}`;
}

/** The fixtures by request key, and by the key with each date value of the query masked. */
export interface FixtureIndex {
  exact: ReadonlyMap<string, DemoFixture>;
  masked: ReadonlyMap<string, DemoFixture>;
}

function maskedKey(method: string, path: string, query: string): string {
  return `${method.toUpperCase()} ${normalizePath(path)}?${maskQuery(query)}`;
}

/** The index of the fixtures. A later fixture with the same key wins. */
export function indexFixtures(fixtures: readonly DemoFixture[]): FixtureIndex {
  return {
    exact: new Map(fixtures.map((f) => [requestKey(f.method, f.path, f.query), f])),
    masked: new Map(fixtures.map((f) => [maskedKey(f.method, f.path, f.query), f])),
  };
}

/**
 * The fixture of a request, or undefined. A request whose query differs from the recorded one in
 * its date values only gets that fixture: the browser puts the time of the visit in a date range.
 */
export function findExact(index: FixtureIndex, req: DemoRequest): DemoFixture | undefined {
  const method = req.method.toUpperCase() === 'HEAD' ? 'GET' : req.method;
  return index.exact.get(requestKey(method, req.path, req.query)) ?? index.masked.get(maskedKey(method, req.path, req.query));
}

/** The path segment of a recorded write that stands for any one segment: the row of the action. */
export const ROW_SEGMENT = ':id';

function segmentsMatch(pattern: string, path: string): boolean {
  const want = normalizePath(pattern).split('/');
  const have = path.split('/');
  return want.length === have.length && want.every((s, i) => s === ROW_SEGMENT || s === have[i]);
}

/**
 * The recorded write of a request: the fixture of the same method, path and query, else a write
 * fixture of the same method whose path names `:id` where the request names a row.
 */
export function findWrite(index: FixtureIndex, writes: readonly DemoFixture[], req: DemoRequest): DemoFixture | undefined {
  const exact = findExact(index, req);
  if (exact !== undefined) return exact;
  const method = req.method.toUpperCase();
  return writes.find((f) => f.method.toUpperCase() === method && f.path.includes(ROW_SEGMENT) && segmentsMatch(f.path, req.path));
}

/** True for a list answer: an array of objects, or an object with a `rows` array of objects. */
export function isListAnswer(body: unknown): boolean {
  const rows = Array.isArray(body) ? body : typeof body === 'object' && body !== null ? (body as { rows?: unknown }).rows : undefined;
  return Array.isArray(rows) && rows.every((r) => typeof r === 'object' && r !== null && !Array.isArray(r));
}

/** The rows of a list answer that `isListAnswer` accepts. */
export function listRows(body: unknown): DemoRow[] {
  return (Array.isArray(body) ? body : (body as { rows: DemoRow[] }).rows) as DemoRow[];
}

/** The id of a row as text, or undefined when the row has no string or number `id`. */
export function rowId(row: DemoRow): string | undefined {
  const id = row.id;
  return typeof id === 'string' || typeof id === 'number' ? String(id) : undefined;
}

export function isRecord(value: unknown): value is DemoRow {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The row of an answer: the answer itself when it has an `id`, else its first object field that has one. */
export interface RowSlot {
  row: DemoRow;
  /** The field that holds the row, or undefined for the answer itself. */
  key?: string;
}

export function rowSlot(body: unknown): RowSlot | undefined {
  if (!isRecord(body)) return undefined;
  if (rowId(body) !== undefined) return { row: body };
  const found = Object.entries(body).find(([, v]) => isRecord(v) && rowId(v) !== undefined);
  return found === undefined ? undefined : { row: found[1] as DemoRow, key: found[0] };
}

/** `body` with `row` in the place of `slot`. */
export function withRow(body: unknown, slot: RowSlot, row: DemoRow): unknown {
  return slot.key === undefined ? row : { ...(body as DemoRow), [slot.key]: row };
}
