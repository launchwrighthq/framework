// Finds the fixture of a request: the method, the path and the sorted query must be equal. A HEAD
// request reads the GET fixture.
import { type DemoFixture, normalizeQuery } from './fixtures.mts';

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

/** The fixtures by request key. A later fixture with the same key wins. */
export function indexFixtures(fixtures: readonly DemoFixture[]): Map<string, DemoFixture> {
  return new Map(fixtures.map((f) => [requestKey(f.method, f.path, f.query), f]));
}

/** The fixture of a request, or undefined. */
export function findExact(index: ReadonlyMap<string, DemoFixture>, req: DemoRequest): DemoFixture | undefined {
  const method = req.method.toUpperCase() === 'HEAD' ? 'GET' : req.method;
  return index.get(requestKey(method, req.path, req.query));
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
