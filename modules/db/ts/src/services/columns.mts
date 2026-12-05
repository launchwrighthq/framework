// `col`: the framework column kinds, a thin layer over the drizzle pg-core builders.
import { randomBytes, randomUUID } from 'node:crypto';
import { systemClock } from '@launchwrighthq/kernel';
import { type NotNull, sql } from 'drizzle-orm';
import { type AnyPgColumn, bigint, boolean, char, customType, integer, json, jsonb, type PgColumnBuilderBase, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { markEnum } from './enums.mts';
import { type PersonalColumn, type PersonalOptions, withPersonal } from './personal.mts';
import { type JsonNull, markJsonNull, type RuntimeDefault } from './runtime.mts';

/**
 * A builder that is NOT NULL. `nullable()` drops the NOT NULL; call it before `default()`.
 * `personal()` marks a column that erasure wipes.
 */
export type RequiredColumn<B extends PgColumnBuilderBase> = NotNull<B> & {
  nullable(): PersonalColumn<B>;
  personal(opts?: PersonalOptions): RequiredColumn<B>;
};

function required<B extends PgColumnBuilderBase>(builder: B): RequiredColumn<B> {
  const b = builder as unknown as { notNull(): unknown; config: { notNull: boolean } };
  b.notNull();
  return Object.assign(withPersonal(builder), {
    nullable(): PersonalColumn<B> {
      b.config.notNull = false;
      return builder as PersonalColumn<B>;
    },
  }) as unknown as RequiredColumn<B>;
}

/** The time and the counter of the last `uuidv7` of this process. */
let lastMs = -1;
let counter = 0;

/**
 * A UUID version 7: 48 bits of Unix time in milliseconds, a 12-bit counter, then random bits
 * (RFC 9562 section 6.2, method 1). The ids of one process sort in the order it made them. A new
 * millisecond starts the counter at a random value below 2048. Each id in the same millisecond, or
 * after a clock step back, adds one. A full counter moves the time one millisecond on.
 * A schema default has no app, so the time comes from the system clock of the kernel.
 */
export function uuidv7(): string {
  const bytes = randomBytes(16);
  const now = systemClock.now();
  if (now > lastMs) {
    lastMs = now;
    counter = (((bytes[6] ?? 0) & 0x07) << 8) | (bytes[7] ?? 0);
  } else if (counter === 0xfff) {
    lastMs += 1;
    counter = 0;
  } else {
    counter += 1;
  }
  bytes.writeUIntBE(lastMs, 0, 6);
  bytes[6] = 0x70 | (counter >> 8);
  bytes[7] = counter & 0xff;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The time now. A `$defaultFn(now)` column gets `runtimeDefault: 'now'` in the snapshot. */
export function now(): Date {
  return systemClock.date();
}

/** A random UUID version 4. A `$defaultFn(uuid4)` column gets `runtimeDefault: 'uuid4'` in the snapshot. */
export function uuid4(): string {
  return randomUUID();
}

/**
 * The time now in seconds since the Unix epoch, with a fraction. A `$defaultFn(unixSeconds)`
 * column gets `runtimeDefault: 'unixSeconds'` in the snapshot.
 */
export function unixSeconds(): number {
  return systemClock.now() / 1000;
}

/** The `$defaultFn` functions that the snapshot names as a `runtimeDefault`. */
export const RUNTIME_DEFAULTS: ReadonlyMap<unknown, RuntimeDefault> = new Map<unknown, RuntimeDefault>([
  [uuidv7, 'uuidv7'],
  [now, 'now'],
  [uuid4, 'uuid4'],
  [unixSeconds, 'unixSeconds'],
]);

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => 'bytea',
});

/** A column of SQL type `type`, NOT NULL. `name` is the SQL name when it is not the snake_case key. */
function sqlColumn<T = unknown>(type: string, name?: string) {
  const builder = customType<{ data: T; driverData: unknown }>({ dataType: () => type });
  return required(name === undefined ? builder() : builder(name));
}

const jsonbOf = <T,>() => required(jsonb().$type<T>());
const jsonOf = <T,>() => required(json().$type<T>());

function jsonColumn<T>(opts?: { nullAs?: JsonNull; type?: 'jsonb' }): ReturnType<typeof jsonbOf<T>>;
function jsonColumn<T>(opts: { nullAs?: JsonNull; type: 'json' }): ReturnType<typeof jsonOf<T>>;
function jsonColumn<T>(opts: { nullAs?: JsonNull; type?: 'jsonb' | 'json' } = {}) {
  return markJsonNull(opts.type === 'json' ? jsonOf<T>() : jsonbOf<T>(), opts.nullAs);
}

export type ReferenceAction = 'cascade' | 'restrict' | 'set null' | 'no action';

/**
 * The framework column kinds. Every kind is NOT NULL; call `.nullable()` to allow NULL.
 * `.personal()` marks a column that holds personal data (the kinds that return `RequiredColumn`).
 * The column name in SQL is the snake_case form of the key in the table (`tenantId` is `tenant_id`).
 * Any drizzle pg-core builder is also accepted in `table()`.
 */
export const col = {
  /** uuid primary key. TS inserts a UUID v7; other writers get the SQL default `gen_random_uuid()`. */
  id: () => uuid().primaryKey().default(sql`gen_random_uuid()`).$defaultFn(uuidv7),
  /** tenant_id: uuid, NOT NULL, indexed. `TenantScope.of()` filters on it and `stamp()` sets it. */
  tenantId: () => uuid().notNull(),
  text: () => required(text()),
  integer: () => required(integer()),
  bool: () => required(boolean()),
  /** timestamp with time zone, read as a `Date`. */
  timestamp: () => required(timestamp({ withTimezone: true, mode: 'date' })),
  /**
   * A JSON column, typed as T. `type` is the SQL type: `'jsonb'` (default) or `'json'`. `nullAs` is
   * what a Python `None` writes: `'json'` (default) the JSON `null`, `'sql'` an SQL NULL
   * (`none_as_null=True` in `tables.py`).
   */
  json: jsonColumn,
  /** bytea, read as a `Uint8Array` (a `Buffer` on pg). */
  bytes: () => required(bytea()),
  /** A BCP 47 language tag, for example `en` or `pt-BR`. */
  locale: () => required(text()),
  /** An amount in integer minor units (cents). Keep the currency in a `col.currency()` column. */
  money: () => required(bigint({ mode: 'number' })),
  /** An ISO 4217 currency code, for example `EUR`. */
  currency: () => required(char({ length: 3 })),
  /** A uuid foreign key to `target()`. */
  ref: (target: () => AnyPgColumn, opts: { onDelete?: ReferenceAction } = {}) =>
    required(uuid().references(target, opts.onDelete ? { onDelete: opts.onDelete } : {})),
  createdAt: () => timestamp({ withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  /**
   * A column of any SQL type, given as the snapshot type (`double precision`, `varchar(40)`,
   * `integer[]`, an enum name). `T` is the TS type of a value. `name` is the SQL name when it is
   * not the snake_case form of the key. `lw db import` writes these columns.
   */
  sql: sqlColumn,
  /**
   * A column of Postgres enum type `type` (`mood`, or `mood[]` for an array) with `values` in
   * order. The snapshot lists the type in `enums`. A migration that creates the type is hand-written.
   */
  enum: <T = string,>(type: string, values: readonly string[], name?: string) => markEnum(sqlColumn<T>(type, name), type.replace(/(\[\])+$/, ''), values),
  /** Set to now on insert and on each update through Drizzle. */
  updatedAt: () =>
    timestamp({ withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow()
      .$onUpdate(() => systemClock.date()),
};
