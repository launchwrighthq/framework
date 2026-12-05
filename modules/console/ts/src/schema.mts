// The table of `console`. Its physical name is `console_preferences` unless
// the table map renames it.
import { col, table } from '@launchwrighthq/db';
import { uniqueIndex } from 'drizzle-orm/pg-core';

/**
 * One saved console preference per tenant, user and key: the column layout of a DataGrid
 * (`grid.<id>`) or the widget layout of the dashboard (`dashboard.layout`).
 */
export const preferences = table(
  'console',
  'preferences',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    userId: col.text(),
    key: col.text(),
    value: col.json<unknown>(),
    updatedAt: col.updatedAt(),
  },
  (t) => [uniqueIndex().on(t.tenantId, t.userId, t.key)],
);

/** Every table of the module, for `createTables` in a test and for the schema sources. */
export const consoleTables = [preferences] as const;
