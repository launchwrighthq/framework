// A write of a demo build answers with its recorded answer and changes the list in memory of its
// path. A POST on the list adds a row, a DELETE on `<list>/<id>` removes it, and another write on
// `<list>/<id>` or `<list>/<id>/<action>` changes the row: the fields that the recorded write
// changed, then the posted fields that the row has. The answer is the recorded one with its row
// replaced by the row of the request.
import { type DemoAnswer, type DemoCollection, findCollection, rowMissing } from './collections.mts';
import { type DemoFixture } from './fixtures.mts';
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

/** The row of an answer: the answer itself when it has an `id`, else its first object field that has one. */
interface RowSlot {
  row: DemoRow;
  /** The field that holds the row, or undefined for the answer itself. */
  key?: string;
}

function rowSlot(body: unknown): RowSlot | undefined {
  if (!isRecord(body)) return undefined;
  if (rowId(body) !== undefined) return { row: body };
  const found = Object.entries(body).find(([, v]) => isRecord(v) && rowId(v) !== undefined);
  return found === undefined ? undefined : { row: found[1] as DemoRow, key: found[0] };
}

function withRow(body: unknown, slot: RowSlot, row: DemoRow): unknown {
  return slot.key === undefined ? row : { ...(body as DemoRow), [slot.key]: row };
}

/** The fields of `fields` whose key `target` has, without `id`. */
function known(fields: DemoRow, target: DemoRow): DemoRow {
  return Object.fromEntries(Object.entries(fields).filter(([k]) => k in target && k !== 'id'));
}

/** The recorded answer with the posted fields on its row, or on its top level when it has no row. */
function overlay(body: unknown, posted: DemoRow, row?: DemoRow): unknown {
  const slot = rowSlot(body);
  if (slot !== undefined) return withRow(body, slot, { ...slot.row, ...known(posted, slot.row), ...row });
  return isRecord(body) ? { ...body, ...known(posted, body) } : body;
}

function create(c: DemoCollection, recorded: DemoFixture, posted: DemoRow, now: Date): DemoAnswer {
  const answer = rowSlot(recorded.body);
  const sample = c.rows[0] ?? answer?.row ?? {};
  const source: DemoRow = { ...answer?.row, ...posted };
  const row: DemoRow = {};
  for (const [key, value] of Object.entries(sample)) row[key] = key in source ? source[key] : emptyLike(value);
  for (const key of ['createdAt', 'updatedAt']) if (key in sample) row[key] = now.toISOString();
  row.id = newId(c);
  if (newestFirst(c.rows)) c.rows.unshift(row);
  else c.rows.push(row);
  c.changed = true;
  const stamps = Object.fromEntries(['createdAt', 'updatedAt'].filter((k) => k in (answer?.row ?? {})).map((k) => [k, now.toISOString()]));
  return { status: recorded.status, body: overlay(recorded.body, posted, { ...stamps, id: row.id }) };
}

/** The fields of the recorded answer row that differ from the recorded list row of the same id. */
function changedFields(c: DemoCollection, answer: DemoRow): DemoRow {
  const before = c.original.get(rowId(answer) ?? '');
  if (before === undefined) return {};
  return Object.fromEntries(Object.entries(answer).filter(([k, v]) => k in before && k !== 'id' && JSON.stringify(v) !== JSON.stringify(before[k])));
}

function change(c: DemoCollection, index: number, recorded: DemoFixture, posted: DemoRow, now: Date): DemoAnswer {
  const row = c.rows[index] as DemoRow;
  const answer = rowSlot(recorded.body);
  const update: DemoRow = { ...(answer === undefined ? {} : known(changedFields(c, answer.row), row)), ...known(posted, { ...answer?.row, ...row }) };
  if ('updatedAt' in row && !('updatedAt' in update)) update.updatedAt = now.toISOString();
  Object.assign(row, update);
  const id = rowId(row) as string;
  c.patches.set(id, { ...c.patches.get(id), ...update });
  c.changed = true;
  const body = answer === undefined ? overlay(recorded.body, posted) : withRow(recorded.body, answer, { ...answer.row, ...structuredClone(row) });
  return { status: recorded.status, body };
}

/** The index of the row that a path segment names: by `id`, else by `slug`. */
function rowIndex(c: DemoCollection, segment: string): number {
  const byId = c.rows.findIndex((r) => rowId(r) === segment);
  return byId >= 0 ? byId : c.rows.findIndex((r) => r.slug === segment);
}

/**
 * Applies a POST, PUT, PATCH or DELETE with its recorded answer to the list in memory of its path.
 * A path that no list holds gets the recorded answer with the posted fields overlaid.
 */
export function applyWrite(collections: ReadonlyMap<string, DemoCollection>, req: DemoRequest, body: unknown, recorded: DemoFixture, now: Date): DemoAnswer {
  const posted = isRecord(body) ? body : {};
  const found = findCollection(collections, req.path);
  const method = req.method.toUpperCase();
  if (found === undefined || (found.rest.length === 0 && method !== 'POST')) return { status: recorded.status, body: overlay(structuredClone(recorded.body), posted) };
  const { collection: c, rest } = found;
  if (rest.length === 0) return create(c, structuredClone(recorded), posted, now);
  const id = rest[0] as string;
  const index = rowIndex(c, id);
  if (index < 0) return rowMissing(c.path, id);
  if (rest.length === 1 && method === 'DELETE') {
    const [gone] = c.rows.splice(index, 1);
    const goneId = rowId(gone as DemoRow) as string;
    c.removed.add(goneId);
    c.patches.delete(goneId);
    c.changed = true;
    return { status: recorded.status, body: structuredClone(recorded.body) };
  }
  return change(c, index, structuredClone(recorded), posted, now);
}
