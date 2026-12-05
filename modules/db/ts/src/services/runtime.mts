// The column facts that the snapshot carries for Python and that SQL cannot hold: the runtime
// default of an insert, and what a Python `None` writes in a JSON column.
import type { PgColumn, PgColumnBuilderBase } from 'drizzle-orm/pg-core';

/** A default that the writer computes at insert time. `uuidv7`: `col.id()`. `now`: `$defaultFn(now)`. */
export type RuntimeDefault = 'uuidv7' | 'now';

/** What a Python `None` writes in a JSON column: the JSON `null`, or an SQL NULL. */
export type JsonNull = 'sql' | 'json';

const JSON_NULL = Symbol.for('launchwright.db.jsonNull');

/** Marks `builder` with `nullAs`. Undefined leaves the builder as it is, and the snapshot omits the field. */
export function markJsonNull<B extends PgColumnBuilderBase>(builder: B, nullAs: JsonNull | undefined): B {
  if (nullAs !== undefined) Object.defineProperty(builder, JSON_NULL, { value: nullAs, enumerable: false });
  return builder;
}

/** The `nullAs` of a column builder from `col.json({ nullAs })`, or undefined. */
export function jsonNullOf(builder: unknown): JsonNull | undefined {
  if (typeof builder !== 'object' || builder === null) return undefined;
  return (builder as { [JSON_NULL]?: JsonNull })[JSON_NULL];
}

/** The runtime default of `column` when its `$defaultFn` is a key of `known`, else undefined. */
export function runtimeDefaultOf(column: PgColumn, known: ReadonlyMap<unknown, RuntimeDefault>): RuntimeDefault | undefined {
  return column.defaultFn === undefined ? undefined : known.get(column.defaultFn);
}
