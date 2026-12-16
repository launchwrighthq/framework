// A write of a demo build changes the list in memory of its path and answers like the API: a POST
// on the list creates a row, a PATCH, PUT or POST on `<list>/<id>` changes the row, a DELETE removes
// it, and a write on `<list>/<id>/<action>` changes the fields of the row that the body names.
import { type DemoAnswer, type DemoCollection, findCollection, rowMissing } from './collections.mts';
import { type DemoRequest, type DemoRow, rowId } from './match.mts';

function isRecord(value: unknown): value is DemoRow {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A free id that no row had: the next integer when every id is a number, else `demo-<n>`. */
function newId(c: DemoCollection): string | number {
  const ids = c.rows.map((r) => r.id);
  if (ids.length > 0 && ids.every((id) => typeof id === 'number')) {
    const removed = [...c.removed].map(Number).filter((n) => Number.isInteger(n));
    return Math.max(...(ids as number[]), ...removed) + 1;
  }
  const taken = new Set([...c.rows.map(rowId), ...c.removed]);
  let n = c.rows.length + 1;
  while (taken.has(`demo-${n}`)) n += 1;
  return `demo-${n}`;
}

/** An empty value of the type of `sample`, so a new row has each field that the grid reads. */
function emptyLike(sample: unknown): unknown {
  if (Array.isArray(sample)) return [];
  if (typeof sample === 'string') return '';
  if (typeof sample === 'number') return 0;
  if (typeof sample === 'boolean') return false;
  return null;
}

/** True when the list is newest first by `createdAt`, so a new row goes to the front. */
function newestFirst(rows: readonly DemoRow[]): boolean {
  const first = rows[0]?.createdAt;
  const last = rows.at(-1)?.createdAt;
  return rows.length > 1 && typeof first === 'string' && typeof last === 'string' && first > last;
}

function create(c: DemoCollection, body: DemoRow, now: Date): DemoAnswer {
  const sample = c.rows[0] ?? {};
  const row: DemoRow = {};
  for (const [key, value] of Object.entries(sample)) row[key] = emptyLike(value);
  for (const key of ['createdAt', 'updatedAt']) if (key in sample) row[key] = now.toISOString();
  Object.assign(row, body, { id: newId(c) });
  if (newestFirst(c.rows)) c.rows.unshift(row);
  else c.rows.push(row);
  return { status: 201, body: structuredClone(row) };
}

function change(c: DemoCollection, index: number, fields: DemoRow, now: Date): DemoAnswer {
  const row = c.rows[index] as DemoRow;
  const id = rowId(row) as string;
  const update: DemoRow = { ...fields, id: row.id };
  if ('updatedAt' in row && !('updatedAt' in fields)) update.updatedAt = now.toISOString();
  Object.assign(row, update);
  c.patches.set(id, { ...c.patches.get(id), ...update });
  return { status: 200, body: structuredClone(row) };
}

/**
 * Applies a POST, PUT, PATCH or DELETE to the list in memory of its path. Undefined: no recorded
 * list holds the path, or the write is on the list path with another method than POST.
 */
export function applyWrite(collections: ReadonlyMap<string, DemoCollection>, req: DemoRequest, body: unknown, now: Date): DemoAnswer | undefined {
  const found = findCollection(collections, req.path);
  if (found === undefined) return undefined;
  const { collection: c, rest } = found;
  const method = req.method.toUpperCase();
  const fields = isRecord(body) ? body : {};
  if (rest.length === 0) {
    if (method !== 'POST') return undefined;
    c.changed = true;
    return create(c, fields, now);
  }
  const id = rest[0] as string;
  const index = c.rows.findIndex((r) => rowId(r) === id);
  if (index < 0) return rowMissing(c.path, id);
  c.changed = true;
  if (rest.length === 1 && method === 'DELETE') {
    c.rows.splice(index, 1);
    c.removed.add(id);
    c.patches.delete(id);
    return { status: 204, body: undefined };
  }
  if (rest.length === 1) return change(c, index, fields, now);
  if (method === 'DELETE') return { status: 204, body: undefined };
  const row = c.rows[index] as DemoRow;
  return change(c, index, Object.fromEntries(Object.entries(fields).filter(([k]) => k in row && k !== 'id')), now);
}
