// The tables of the config module. The table map can rename both.
import { col, table } from '@launchwrighthq/db';
import { bigserial, primaryKey } from 'drizzle-orm/pg-core';

/**
 * One row per override: a key, its scope and the scope id. Only overrides are stored: the
 * default of a key lives in the registry. `scope_id` is `''` for a global row, the tenant id for
 * a tenant row, the environment name for an environment row and the machine id for a machine row.
 * `value` is the JSON input value.
 */
export const configOverrides = table(
  'config',
  'overrides',
  {
    key: col.text(),
    scope: col.text(),
    scopeId: col.text().default(''),
    value: col.json<unknown>(),
    updatedBy: col.text(),
    reason: col.text(),
    updatedAt: col.updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.key, t.scope, t.scopeId] })],
);

/**
 * Append-only: one row per accepted change. `old_value` is NULL when the scope had no row
 * before. `new_value` is NULL after a reset. A JSON null is a jsonb `null`, not SQL NULL.
 */
export const configAudit = table('config', 'audit', {
  id: bigserial({ mode: 'number' }).primaryKey(),
  key: col.text(),
  scope: col.text(),
  scopeId: col.text().default(''),
  oldValue: col.json<unknown>().nullable(),
  newValue: col.json<unknown>().nullable(),
  updatedBy: col.text(),
  reason: col.text(),
  createdAt: col.createdAt(),
});

/** Both tables, for `createTables` and `lw db schema`. */
export const configTables = [configOverrides, configAudit];
