// A module schema, as `@launchwrighthq/auth/schema` would give it.
import { col, table } from '../../src/index.mts';

export const users = table('auth', 'users', {
  id: col.id(),
  tenantId: col.tenantId(),
  email: col.text().nullable().unique(),
  displayName: col.text(),
  locale: col.locale().default('en'),
  createdAt: col.createdAt(),
  updatedAt: col.updatedAt(),
});

export const sessions = table('auth', 'sessions', {
  id: col.id(),
  userId: col.ref(() => users.id, { onDelete: 'cascade' }),
  tokenHash: col.bytes(),
  place: col.json<{ ip: string; country?: string }>({ nullAs: 'sql' }),
  revokedAt: col.timestamp().nullable(),
  createdAt: col.createdAt(),
});
