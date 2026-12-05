// The Postgres enum types that `col.enum` columns name. The snapshot carries them in `enums`, so
// the Python `tables.py` generator maps such a column.
import type { PgColumnBuilderBase } from 'drizzle-orm/pg-core';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The key of the enum type on a column builder from `col.enum`. */
export const ENUM_TYPE = Symbol.for('launchwright.db.enum');

export interface EnumType {
  name: string;
  values: string[];
}

/** Marks `builder` as a column of enum type `name` with `values`. */
export function markEnum<B extends PgColumnBuilderBase>(builder: B, name: string, values: readonly string[]): B {
  Object.defineProperty(builder, ENUM_TYPE, { value: { name, values: [...values] } satisfies EnumType, enumerable: false });
  return builder;
}

/** The enum type of a column builder, or undefined for a column of another type. */
export function enumOf(builder: unknown): EnumType | undefined {
  if (typeof builder !== 'object' || builder === null) return undefined;
  return (builder as { [ENUM_TYPE]?: EnumType })[ENUM_TYPE];
}

/**
 * Adds `found` to `into`. One enum name with two value lists throws `db.schema.enum`, because
 * Postgres has one type per name.
 */
export function addEnum(into: Map<string, string[]>, found: EnumType, where: string): void {
  const known = into.get(found.name);
  if (known === undefined) {
    into.set(found.name, found.values);
    return;
  }
  if (known.join('\u0000') !== found.values.join('\u0000')) {
    throw new LaunchwrightError('db.schema.enum', `Enum type ${found.name} has two value lists (${known.join(', ')} and ${found.values.join(', ')}); ${where} disagrees. Give each column the same values.`, {
      context: { enum: found.name, where },
    });
  }
}
