// The column facts that the snapshot carries for Python and that SQL cannot hold: the runtime
// default of an insert, and what a Python `None` writes in a JSON column.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { PgColumn, PgColumnBuilderBase } from 'drizzle-orm/pg-core';

/** A value that JSON holds: what `jsonDefault` takes and the snapshot carries. */
export type JsonLiteral = string | number | boolean | null | JsonLiteral[] | { [key: string]: JsonLiteral };

/**
 * A default that the writer computes at insert time. `uuidv7`: `col.id()`. `now`: `$defaultFn(now)`.
 * `uuid4`: `$defaultFn(uuid4)`. `unixSeconds`: `$defaultFn(unixSeconds)`. `{ literal }`:
 * `$defaultFn(jsonDefault(value))`.
 */
export type RuntimeDefault = 'uuidv7' | 'now' | 'uuid4' | 'unixSeconds' | { literal: JsonLiteral };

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

const JSON_DEFAULT = Symbol.for('launchwright.db.jsonDefault');

function isJsonLiteral(value: unknown): value is JsonLiteral {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonLiteral);
  if (typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return false;
  return Object.values(value).every(isJsonLiteral);
}

/**
 * A `$defaultFn` that gives a copy of the JSON literal `value` on each call, so no two rows share
 * one object. The snapshot names it as `runtimeDefault: { literal: value }`.
 */
export function jsonDefault<T extends JsonLiteral>(value: T): () => T {
  if (!isJsonLiteral(value)) {
    throw new LaunchwrightError('db.default.invalid', 'jsonDefault takes a JSON value: null, a string, a boolean, a finite number, an array or a plain object of these.');
  }
  const literal = structuredClone(value);
  const make = (): T => structuredClone(literal);
  Object.defineProperty(make, JSON_DEFAULT, { value: literal, enumerable: false });
  return make;
}

function jsonDefaultOf(fn: unknown): RuntimeDefault | undefined {
  if (typeof fn !== 'function' || !Object.hasOwn(fn, JSON_DEFAULT)) return undefined;
  return { literal: structuredClone((fn as unknown as { [JSON_DEFAULT]: JsonLiteral })[JSON_DEFAULT]) };
}

/** The runtime default of `column` when its `$defaultFn` is a key of `known` or comes from `jsonDefault`, else undefined. */
export function runtimeDefaultOf(column: PgColumn, known: ReadonlyMap<unknown, RuntimeDefault>): RuntimeDefault | undefined {
  if (column.defaultFn === undefined) return undefined;
  return known.get(column.defaultFn) ?? jsonDefaultOf(column.defaultFn);
}
