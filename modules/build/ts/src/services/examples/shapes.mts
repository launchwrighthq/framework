// The comparison of `lw example record --check`: the calls of a record and the JSON shape of each
// answer. Two records of one seed differ in each generated id, in each date, and in each date that
// the browser puts in a query, so the check compares no value. A call that comes or goes, a key
// that comes or goes and a type that changes are changes of the wire.

/** A date (`YYYY-MM-DD`) or a whole ISO 8601 date-time, with or without a zone. */
const DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The text that `maskValue` puts in place of a date and of a UUID. */
export const VALUE_MARKS = { date: '<date>', uuid: '<uuid>' } as const;

/** `text`, or its mark when it is a date, a date-time or a UUID. */
export function maskValue(text: string): string {
  if (DATE.test(text)) return VALUE_MARKS.date;
  return UUID.test(text) ? VALUE_MARKS.uuid : text;
}

function byText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * The call of a fixture as the check compares it: the method, the path and the sorted query, with
 * each date and UUID in a path segment or a query value masked. `GET /v1/users/<uuid>?to=<date>`.
 */
export function callKey(method: string, path: string, query: string): string {
  const masked = path.split('/').map(maskValue).join('/');
  const pairs = [...new URLSearchParams(query)].map(([k, v]) => `${k}=${maskValue(v)}`).sort(byText);
  return `${method.toUpperCase()} ${masked}${pairs.length === 0 ? '' : `?${pairs.join('&')}`}`;
}

/** The JSON shape of the values seen at one place: the scalar types, the object keys and the array items. */
export interface JsonShape {
  /** `string`, `number`, `boolean` and `null`, as seen. */
  scalars: Set<string>;
  /** The keys of the objects seen, or null for no object. A key that one object lacks is optional. */
  object: Map<string, { shape: JsonShape; optional: boolean }> | null;
  /** The union of the item shapes of the arrays seen; `items` is null when each array was empty. */
  array: { items: JsonShape | null } | null;
}

function emptyShape(): JsonShape {
  return { scalars: new Set(), object: null, array: null };
}

/** The union of two shapes. */
export function mergeShapes(a: JsonShape, b: JsonShape): JsonShape {
  const out: JsonShape = { scalars: new Set([...a.scalars, ...b.scalars]), object: a.object ?? b.object, array: a.array ?? b.array };
  if (a.object !== null && b.object !== null) {
    const keys = new Map<string, { shape: JsonShape; optional: boolean }>();
    for (const key of new Set([...a.object.keys(), ...b.object.keys()])) {
      const [x, y] = [a.object.get(key), b.object.get(key)];
      if (x === undefined || y === undefined) keys.set(key, { ...((x ?? y) as { shape: JsonShape }), optional: true });
      else keys.set(key, { shape: mergeShapes(x.shape, y.shape), optional: x.optional || y.optional });
    }
    out.object = keys;
  }
  if (a.array !== null && b.array !== null) {
    const [x, y] = [a.array.items, b.array.items];
    out.array = { items: x !== null && y !== null ? mergeShapes(x, y) : (x ?? y) };
  }
  return out;
}

/** The shape of a JSON value. An object key that is a date or a UUID counts as its mark. */
export function shapeOf(value: unknown): JsonShape {
  const shape = emptyShape();
  if (Array.isArray(value)) {
    shape.array = { items: value.length === 0 ? null : value.map(shapeOf).reduce(mergeShapes) };
    return shape;
  }
  if (value !== null && typeof value === 'object') {
    const keys = new Map<string, { shape: JsonShape; optional: boolean }>();
    for (const [key, item] of Object.entries(value)) {
      const seen = keys.get(maskValue(key));
      keys.set(maskValue(key), { shape: seen === undefined ? shapeOf(item) : mergeShapes(seen.shape, shapeOf(item)), optional: false });
    }
    shape.object = keys;
    return shape;
  }
  shape.scalars.add(value === null ? 'null' : typeof value);
  return shape;
}

/** The shape as text: `string|null`, `{id:string,note?:null|string}`, `[{...}]`, or `[]` for empty arrays only. */
export function renderShape(shape: JsonShape): string {
  const parts = [...shape.scalars].sort(byText);
  if (shape.object !== null) {
    const keys = [...shape.object].sort(([a], [b]) => byText(a, b));
    parts.push(`{${keys.map(([k, v]) => `${k}${v.optional ? '?' : ''}:${renderShape(v.shape)}`).join(',')}}`);
  }
  if (shape.array !== null) parts.push(shape.array.items === null ? '[]' : `[${renderShape(shape.array.items)}]`);
  return parts.length === 0 ? 'none' : parts.join('|');
}

/** One fixture as the check reads it. */
export interface FixtureCall {
  method: string;
  path: string;
  query: string;
  status: number;
  body?: unknown;
}

/** The status and the answer shape of each call, as text, by `callKey`. Two fixtures of one call merge. */
export function callShapes(fixtures: Iterable<FixtureCall>): Map<string, string> {
  const merged = new Map<string, { statuses: Set<number>; shape: JsonShape }>();
  for (const f of fixtures) {
    const key = callKey(f.method, f.path, f.query);
    const shape = f.body === undefined ? emptyShape() : shapeOf(f.body);
    const seen = merged.get(key);
    if (seen === undefined) merged.set(key, { statuses: new Set([f.status]), shape });
    else merged.set(key, { statuses: seen.statuses.add(f.status), shape: mergeShapes(seen.shape, shape) });
  }
  return new Map([...merged].map(([key, v]) => [key, `${[...v.statuses].sort((a, b) => a - b).join('|')} ${renderShape(v.shape)}`]));
}

/** A call that one record has and the other lacks, or whose status or answer shape differs. */
export interface CallChange {
  call: string;
  change: 'added' | 'removed' | 'changed';
  /** The committed status and shape of a changed call. */
  was?: string;
  /** The recorded status and shape of a changed call. */
  now?: string;
}

/** The changes from the `committed` call shapes to the `recorded` ones, sorted by call. */
export function shapeChanges(committed: ReadonlyMap<string, string>, recorded: ReadonlyMap<string, string>): CallChange[] {
  const out: CallChange[] = [];
  for (const [call, shape] of recorded) {
    const old = committed.get(call);
    if (old === undefined) out.push({ call, change: 'added' });
    else if (old !== shape) out.push({ call, change: 'changed', was: old, now: shape });
  }
  for (const call of committed.keys()) if (!recorded.has(call)) out.push({ call, change: 'removed' });
  return out.sort((a, b) => byText(a.call, b.call));
}
