// The schema of a single-tenant shop, with each kind of unique key.
import { col, primaryKey, sql, table, unique, uniqueIndex } from '@launchwrighthq/db';

export const customers = table('app', 'customers', { id: col.id(), email: col.text().unique() });

export const orders = table(
  'app',
  'orders',
  { id: col.id(), customerId: col.ref(() => customers.id), number: col.text(), code: col.text(), publicCode: col.text() },
  (t) => [
    unique('orders_number_key').on(t.number),
    uniqueIndex('orders_code_live').on(t.code.desc()).where(sql`code <> ''`),
    uniqueIndex('orders_public_code').on(t.publicCode),
  ],
);

export const labels = table('app', 'labels', { id: col.id(), name: col.text().unique() }, { softDelete: true });
export const settings = table('app', 'settings', { key: col.text().primaryKey(), value: col.text() });
export const rates = table('app', 'rates', { source: col.text(), target: col.text() }, (t) => [primaryKey({ columns: [t.source, t.target] })]);
export const countries = table('app', 'countries', { code: col.text().primaryKey() });
