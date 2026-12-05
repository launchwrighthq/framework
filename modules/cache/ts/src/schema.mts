// The table of the `database` cache driver. `lw db schema` reads it from `@launchwrighthq/cache/schema`.
import { table } from '@launchwrighthq/db';
import { index, jsonb, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * One cache entry per tenant and key. Table key `cache.entries`, default name `cache_entries`.
 * `tenant` is text. The empty string is the shared space of a project without tenants.
 * `expires_at` is null for an entry without a TTL. The sweeper finds expired rows through its index.
 */
export const cacheEntries = table(
  'cache',
  'entries',
  {
    tenant: text().notNull().default(''),
    key: text().notNull(),
    value: jsonb().notNull(),
    expiresAt: timestamp({ withTimezone: true, mode: 'date' }),
  },
  (t) => [primaryKey({ columns: [t.tenant, t.key] }), index().on(t.expiresAt)],
);
