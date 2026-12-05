// The `personal` marker of a column: the column holds personal data, such as an email, a name or a
// phone, and erasure wipes it. The snapshot carries the marker, so Python wipes the same columns.
import { getTableConfig, type PgColumn, type PgColumnBuilderBase, type PgTable } from 'drizzle-orm/pg-core';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/**
 * How erasure wipes a personal column: set it to NULL, to a one-way hash of the old value, or to
 * the JSON `null` (a NOT NULL JSON column).
 */
export type PersonalWipe = 'null' | 'hash' | 'json-null';

export interface PersonalOptions {
  /** True: erasure writes a one-way hash even when the column takes NULL. */
  hash?: boolean;
}

const PERSONAL = Symbol.for('launchwright.db.personal');

/** A builder with `.personal()`. The call marks the column and gives the same builder back. */
export type PersonalColumn<B> = B & { personal(opts?: PersonalOptions): PersonalColumn<B> };

/** Marks `builder` as a personal column. */
export function personal<B extends PgColumnBuilderBase>(builder: B, opts: PersonalOptions = {}): B {
  Object.defineProperty(builder, PERSONAL, { value: { hash: opts.hash === true }, enumerable: false, configurable: true });
  return builder;
}

/** Adds the `.personal()` method to a builder. */
export function withPersonal<B extends PgColumnBuilderBase>(builder: B): PersonalColumn<B> {
  return Object.assign(builder, {
    personal(opts?: PersonalOptions) {
      return personal(builder, opts) as PersonalColumn<B>;
    },
  }) as PersonalColumn<B>;
}

/** The marker of a column builder, or undefined for a column that holds no personal data. */
export function personalOf(builder: unknown): { hash: boolean } | undefined {
  if (typeof builder !== 'object' || builder === null) return undefined;
  return (builder as { [PERSONAL]?: { hash: boolean } })[PERSONAL];
}

/** The SQL types that can hold the hash text. */
const TEXT_TYPES = /^(text|varchar|character varying)$/;

/** The SQL types whose wipe value is the JSON `null`, which a NOT NULL column takes. */
const JSON_TYPES = /^jsonb?$/;

/** The names of the columns of `t` that a unique constraint or a unique index holds. */
export function uniqueColumnNames(t: PgTable): Set<string> {
  const config = getTableConfig(t);
  const out = new Set(config.columns.filter((c) => c.isUnique).map((c) => c.name));
  for (const u of config.uniqueConstraints) for (const c of u.columns) out.add(c.name);
  for (const i of config.indexes) {
    if (!i.config.unique) continue;
    for (const c of i.config.columns) if (typeof (c as { name?: unknown }).name === 'string') out.add((c as PgColumn).name);
  }
  return out;
}

/**
 * The wipe of one personal column. A hash when the marker asks for it, or when the column is NOT
 * NULL or unique. A NOT NULL JSON column gets the JSON `null`. A hash needs a text column, so any
 * other type that cannot take NULL throws `db.personal.type`.
 */
export function wipeOf(column: PgColumn, marker: { hash: boolean }, unique: boolean, where: string): PersonalWipe {
  const type = column.getSQLType().toLowerCase();
  const hash = marker.hash || column.notNull || unique;
  if (!hash) return 'null';
  if (TEXT_TYPES.test(type)) return 'hash';
  if (JSON_TYPES.test(type) && !marker.hash && !unique) return 'json-null';
  throw new LaunchwrightError('db.personal.type', `Personal column ${where}.${column.name} has type ${type}, which takes no hash. Make it nullable, or use a text column.`, {
    context: { table: where, column: column.name, type },
  });
}
