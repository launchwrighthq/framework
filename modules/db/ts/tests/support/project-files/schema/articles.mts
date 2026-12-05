// A project table and a table without tenant_id.
import { col, table } from '../../../../src/index.mts';
import { users } from '../../auth-schema.mts';

export const articles = table('app', 'articles', {
  id: col.id(),
  tenantId: col.tenantId(),
  ownerId: col.ref(() => users.id),
  name: col.text(),
  price: col.money(),
  currency: col.currency().default('EUR'),
  publishedAt: col.timestamp().nullable(),
});

export const countries = table('app', 'countries', {
  code: col.text().primaryKey(),
  name: col.text(),
  active: col.bool().default(true),
});
