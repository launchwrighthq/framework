// The schema side of soft delete: the `deleted_at` column, and unique indexes that skip deleted rows.
import { and, is, isNull, type SQL } from 'drizzle-orm';
import {
  IndexBuilder,
  type PgColumn,
  type PgColumnBuilderBase,
  type PgTableExtraConfigValue,
  timestamp,
  UniqueConstraintBuilder,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The key of the soft delete column. Its SQL name is `deleted_at`. */
export const DELETED_AT = 'deletedAt';

/** The SQL name of the soft delete column. */
export const DELETED_AT_NAME = 'deleted_at';

/** The name of a one-column unique that became a partial unique index. */
const PARTIAL_UNIQUE = Symbol.for('launchwright.db.partialUnique');

const deletedAtBuilder = () => timestamp(DELETED_AT_NAME, { withTimezone: true, mode: 'date' });

/** The builder type of `deletedAt`: a nullable timestamp with time zone, read as a `Date`. */
export type DeletedAtColumn = ReturnType<typeof deletedAtBuilder>;

interface UniqueConfig {
  name: string;
  isUnique: boolean;
  uniqueName: string | undefined;
  uniqueType: string | undefined;
}

/** The `deletedAt` column of a soft-delete table. A column of that key or name throws `db.softDelete.column`. */
export function softDeleteColumns(columns: Record<string, PgColumnBuilderBase>, where: string): { deletedAt: DeletedAtColumn } {
  for (const [key, builder] of Object.entries(columns)) {
    const name = (builder as unknown as { config: UniqueConfig }).config.name;
    if (key === DELETED_AT || name === DELETED_AT_NAME) {
      throw new LaunchwrightError('db.softDelete.column', `Table ${where} has softDelete: true and its own column "${key}". Soft delete adds deleted_at; remove the column.`, {
        context: { table: where, column: key },
      });
    }
  }
  return { deletedAt: deletedAtBuilder() };
}

/**
 * Turns each one-column `.unique()` of a soft-delete table into a mark, so drizzle makes no unique
 * constraint. `partialUniques` makes a unique index with the same name for each mark.
 */
export function markColumnUniques(columns: Record<string, PgColumnBuilderBase>, tableName: string): void {
  for (const builder of Object.values(columns)) {
    const config = (builder as unknown as { config: UniqueConfig }).config;
    if (!config.isUnique) continue;
    if (config.uniqueType === 'not distinct') throw nullsNotDistinct(tableName);
    Object.defineProperty(builder, PARTIAL_UNIQUE, { value: config.uniqueName ?? `${tableName}_${config.name}_unique`, enumerable: false, configurable: true });
    config.isUnique = false;
    config.uniqueName = undefined;
  }
}

function nullsNotDistinct(where: string): LaunchwrightError {
  return new LaunchwrightError('db.softDelete.unique', `Table ${where} has softDelete: true and a NULLS NOT DISTINCT unique, which a partial unique index cannot hold.`, {
    context: { table: where },
  });
}

/**
 * The extra items of a soft-delete table: each unique index gets `deleted_at IS NULL` in its
 * WHERE, each unique constraint becomes such an index, and each marked column gets one.
 */
export function partialUniques(self: Record<string, PgColumn>, items: PgTableExtraConfigValue[], columns: Record<string, PgColumnBuilderBase>, where: string): PgTableExtraConfigValue[] {
  const live = isNull(self[DELETED_AT] as PgColumn);
  const out = items.map((item): PgTableExtraConfigValue => {
    if (is(item, IndexBuilder)) {
      // `config` is internal in the drizzle types; the builder holds it at run time.
      const config = (item as unknown as { config: { unique: boolean; where?: SQL } }).config;
      if (!config.unique) return item;
      return item.where(config.where ? (and(config.where, live) as SQL) : live);
    }
    if (is(item, UniqueConstraintBuilder)) {
      const u = item as unknown as { name?: string; columns: PgColumn[]; nullsNotDistinctConfig: boolean };
      if (u.nullsNotDistinctConfig) throw nullsNotDistinct(where);
      const [first, ...rest] = u.columns as [PgColumn, ...PgColumn[]];
      return (u.name ? uniqueIndex(u.name) : uniqueIndex()).on(first, ...rest).where(live);
    }
    return item;
  });
  for (const [key, builder] of Object.entries(columns)) {
    const name = (builder as { [PARTIAL_UNIQUE]?: string })[PARTIAL_UNIQUE];
    if (name !== undefined) out.push(uniqueIndex(name).on(self[key] as PgColumn).where(live));
  }
  return out;
}
