// The lists in memory of one `demoFetch`: one per path that has a recorded list answer. The rows of
// every recorded page and query of the path join into one list, so a grid can page, sort and filter
// past what the recorder saw. A write changes the list; the fixtures stay as they are.
import { type DemoFixture, maskQuery } from './fixtures.mts';
import { listAnswer, type PageOptions } from './list-query.mts';
import { type DemoRequest, type DemoRow, findExact, type FixtureIndex, isListAnswer, isRecord, listRows, normalizePath, rowId, rowSlot, withRow } from './match.mts';

/** The list of one path. */
export interface DemoCollection {
  path: string;
  /** The recorded answer of the first page with no filter: the shape of each list answer. */
  template: unknown;
  rows: DemoRow[];
  /** The recorded rows by id, as the fixtures hold them: a recorded write answer differs from them in the fields it changed. */
  original: Map<string, DemoRow>;
  page: PageOptions;
  /** True after a write: each GET of the path then answers from `rows`. */
  changed: boolean;
  /** The fields that writes changed, by row id, for the recorded answer of one row. */
  patches: Map<string, DemoRow>;
  removed: Set<string>;
}

/** An answer of the lists in memory. */
export interface DemoAnswer {
  status: number;
  body: unknown;
}

const PAGING = new Set(['page', 'pageSize', 'cursor', 'sort']);

function rank(f: DemoFixture): [number, number, number] {
  const params = new URLSearchParams(f.query);
  const filters = [...params.keys()].filter((k) => !PAGING.has(k)).length;
  return [filters, params.has('cursor') ? 1 : 0, Number(params.get('page') ?? '1') || 1];
}

function byRank(a: DemoFixture, b: DemoFixture): number {
  const [x, y] = [rank(a), rank(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

function nextCursorOf(body: unknown): string | undefined {
  const next = Array.isArray(body) ? undefined : (body as { nextCursor?: unknown }).nextCursor;
  return typeof next === 'string' && next !== '' ? next : undefined;
}

/** Joins the rows of the recorded answers of one path; a cursor page follows the page that names it. */
function joinRows(fixtures: DemoFixture[]): { rows: DemoRow[]; cursorOffsets: Map<string, number> } {
  const rows: DemoRow[] = [];
  const seen = new Set<string>();
  const cursorOffsets = new Map<string, number>();
  const byCursor = new Map(fixtures.flatMap((f) => {
    const cursor = new URLSearchParams(f.query).get('cursor');
    return cursor ? [[cursor, f] as const] : [];
  }));
  const add = (first: DemoFixture): void => {
    for (let f: DemoFixture | undefined = first; f !== undefined; ) {
      const cursor = new URLSearchParams(f.query).get('cursor');
      if (cursor) cursorOffsets.set(cursor, rows.length);
      for (const row of listRows(f.body)) {
        const key = rowId(row) ?? JSON.stringify(row);
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(structuredClone(row));
      }
      const next = nextCursorOf(f.body);
      f = next === undefined ? undefined : byCursor.get(next);
      if (next !== undefined) byCursor.delete(next);
    }
  };
  for (const f of fixtures) if (!new URLSearchParams(f.query).has('cursor')) add(f);
  for (const f of [...byCursor.values()]) add(f);
  return { rows, cursorOffsets };
}

/** The lists of the recorded GET answers, by path. */
export function buildCollections(fixtures: readonly DemoFixture[]): Map<string, DemoCollection> {
  const groups = new Map<string, DemoFixture[]>();
  for (const f of fixtures) {
    if (f.method.toUpperCase() !== 'GET' || f.status < 200 || f.status > 299 || !isListAnswer(f.body)) continue;
    const path = normalizePath(f.path);
    groups.set(path, [...(groups.get(path) ?? []), f]);
  }
  const out = new Map<string, DemoCollection>();
  for (const [path, group] of groups) {
    const sorted = [...group].sort(byRank);
    const base = sorted[0] as DemoFixture;
    const { rows, cursorOffsets } = joinRows(sorted);
    const size = Number(new URLSearchParams(base.query).get('pageSize')) || listRows(base.body).length;
    out.set(path, {
      path,
      template: structuredClone(base.body),
      rows,
      original: new Map(rows.flatMap((r) => (rowId(r) === undefined ? [] : [[rowId(r) as string, structuredClone(r)] as const]))),
      page: { defaultSize: size, cursorOffsets },
      changed: false,
      patches: new Map(),
      removed: new Set(),
    });
  }
  return out;
}

/** The list whose path is `path` or the longest one that holds it, and the path segments after it. */
export function findCollection(collections: ReadonlyMap<string, DemoCollection>, path: string): { collection: DemoCollection; rest: string[] } | undefined {
  let best: DemoCollection | undefined;
  for (const c of collections.values()) {
    if ((path === c.path || path.startsWith(`${c.path}/`)) && (best === undefined || c.path.length > best.path.length)) best = c;
  }
  if (best === undefined) return undefined;
  const rest = path.slice(best.path.length).split('/').filter((s) => s !== '').map((s) => decodeURIComponent(s));
  return { collection: best, rest };
}

/** The error answer of a row that no list holds, in the `{ error: { code, message } }` shape of `http`. */
export function rowMissing(path: string, id: string): DemoAnswer {
  return { status: 404, body: { error: { code: 'http.demo.not_found', message: `No row ${id} in ${path}` } } };
}

/** The recorded answer of one row with the fields that writes changed, at the top or one level down. */
function patched(body: unknown, id: string, patch: DemoRow): unknown {
  if (!isRecord(body)) return body;
  if (rowId(body) === id) return { ...body, ...patch };
  const [key] = Object.entries(body).find(([, v]) => isRecord(v) && rowId(v) === id) ?? [];
  return key === undefined ? body : { ...body, [key]: { ...(body[key] as DemoRow), ...patch } };
}

/** The index of the row that a path segment names: by `id`, else by `slug`. -1 for none. */
export function rowIndex(c: DemoCollection, segment: string): number {
  const byId = c.rows.findIndex((r) => rowId(r) === segment);
  return byId >= 0 ? byId : c.rows.findIndex((r) => r.slug === segment);
}

/**
 * The recorded GET answer of `<list>/<other row>/<tail>` with the same query, where the other row
 * is a row of the list. The recorder opens one row of a list, and each other row reads its shape.
 */
function siblingAnswer(c: DemoCollection, index: FixtureIndex, req: DemoRequest, segment: string, tail: readonly string[]): DemoFixture | undefined {
  const query = maskQuery(req.query);
  for (const f of index.exact.values()) {
    if (f.method.toUpperCase() !== 'GET' || f.status < 200 || f.status > 299 || maskQuery(f.query) !== query) continue;
    const path = normalizePath(f.path);
    if (!path.startsWith(`${c.path}/`)) continue;
    const rest = path.slice(c.path.length + 1).split('/').map((s) => decodeURIComponent(s));
    if (rest.length !== tail.length + 1 || rest[0] === segment || rowIndex(c, rest[0] as string) < 0) continue;
    if (tail.every((s, i) => rest[i + 1] === s)) return f;
  }
  return undefined;
}

/** The answer of a row read: `body` with the fields of `row` on its row, at the top or one level down. */
function withOwnRow(body: unknown, row: DemoRow): unknown {
  const slot = rowSlot(body);
  if (slot === undefined) return body;
  return withRow(body, slot, { ...slot.row, ...Object.fromEntries(Object.entries(row).filter(([k]) => k in slot.row)) });
}

/**
 * A GET of a list path or of a row under it, from memory. Undefined leaves the request to the
 * exact fixture: a list that no write changed, or a row with no change. A row that the recorder
 * did not open answers with the recorded answer of another row of the list and its own fields.
 */
export function readFromMemory(collections: ReadonlyMap<string, DemoCollection>, index: FixtureIndex, req: DemoRequest): DemoAnswer | undefined {
  const exact = findExact(index, req);
  const found = findCollection(collections, req.path);
  if (found === undefined) return undefined;
  const { collection: c, rest } = found;
  if (rest.length === 0) {
    if (exact !== undefined && !c.changed) return undefined;
    return { status: 200, body: listAnswer(c.template, c.rows, req.query, c.page) };
  }
  const segment = rest[0] as string;
  const tail = rest.slice(1);
  const at = rowIndex(c, segment);
  const row = c.rows[at];
  const id = row === undefined ? segment : (rowId(row) ?? segment);
  const own = tail.length === 0 && req.query === '';
  if (own && c.removed.has(id)) return rowMissing(c.path, id);
  if (exact !== undefined) {
    const patch = own ? c.patches.get(id) : undefined;
    return patch === undefined ? undefined : { status: exact.status, body: patched(exact.body, id, patch) };
  }
  if (row === undefined) return undefined;
  const sibling = siblingAnswer(c, index, req, segment, tail);
  if (sibling !== undefined) return { status: sibling.status, body: tail.length === 0 ? withOwnRow(structuredClone(sibling.body), row) : structuredClone(sibling.body) };
  return own ? { status: 200, body: structuredClone(row) } : undefined;
}
