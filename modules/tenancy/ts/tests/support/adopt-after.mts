// The shop of `adopt-before.mts` with tenants. Two keys keep their names, and one key stays global.
import { acrossTenants, col, primaryKey, sql, table, unique, uniqueIndex } from '@launchwrighthq/db';

export const customers = table('app', 'customers', { id: col.id(), email: col.text().unique() }, { tenant: true });

export const orders = table(
  'app',
  'orders',
  { id: col.id(), customerId: col.ref(() => customers.id), number: col.text(), code: col.text(), publicCode: col.text() },
  {
    tenant: true,
    extra: (t) => [
      unique('orders_number_key').on(t.number),
      uniqueIndex('orders_code_live').on(t.code.desc()).where(sql`code <> ''`),
      acrossTenants(uniqueIndex('orders_public_code').on(t.publicCode)),
    ],
  },
);

export const labels = table('app', 'labels', { id: col.id(), name: col.text().unique() }, { tenant: true, softDelete: true });
export const settings = table('app', 'settings', { key: col.text(), value: col.text() }, { tenant: true, extra: (t) => [primaryKey({ columns: [t.tenantId, t.key] })] });
export const rates = table('app', 'rates', { source: col.text(), target: col.text() }, { tenant: true, extra: (t) => [primaryKey({ columns: [t.tenantId, t.source, t.target] })] });
export const countries = table('app', 'countries', { code: col.text().primaryKey() }, { tenant: false });
