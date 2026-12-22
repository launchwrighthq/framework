// The keys of a tenant table on real Postgres, from the statements that `lw db diff` writes.
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  acrossTenants,
  asTenant,
  buildSnapshot,
  col,
  createDb,
  type Db,
  diffSnapshots,
  EMPTY_SNAPSHOT,
  isSqlState,
  softDelete,
  sql,
  SQLSTATE,
  table,
  uniqueIndex,
} from '../../../src/index.mts';
import { sourceDatabase } from '../../../src/testing/index.mts';

const A = '0190f0f0-0000-7000-8000-00000000000a';
const B = '0190f0f0-0000-7000-8000-00000000000b';

const parcels = table(
  'app',
  'tenant_parcels',
  { id: col.id(), number: col.text().unique(), publicCode: col.text() },
  { tenant: true, extra: (t) => [acrossTenants(uniqueIndex().on(t.publicCode))] },
);
const labels = table('app', 'tenant_labels', { id: col.id(), name: col.text().unique() }, { tenant: true, softDelete: true });

const schema = `lwdb_tenant_schema_${process.pid}`;
let db: Db;

beforeAll(async () => {
  db = await createDb({ driver: 'pg', url: await sourceDatabase({}), schema });
  await db.execute(sql.raw(`CREATE SCHEMA IF NOT EXISTS "${schema}"`));
  for (const statement of await diffSnapshots(EMPTY_SNAPSHOT, buildSnapshot([parcels, labels]))) await db.execute(sql.raw(statement));
});

afterEach(async () => {
  for (const tenant of [A, B]) {
    await asTenant(tenant, async () => {
      await db.delete(parcels);
      await db.delete(labels);
    });
  }
});

afterAll(async () => {
  await db.execute(sql.raw(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`));
  await db.close();
});

const isDuplicate = (constraint: string) => (error: unknown) => isSqlState(error, SQLSTATE.uniqueViolation, constraint);

describe('unique keys of a tenant table on Postgres', () => {
  it('lets two tenants hold one number and refuses it twice in one tenant', async () => {
    const add = (tenant: string, publicCode: string) => asTenant(tenant, async () => db.insert(parcels).values({ number: 'A-17', publicCode }).returning());
    expect((await add(A, 'one')).map((r) => r.tenantId)).toEqual([A]);
    expect((await add(B, 'two')).map((r) => r.tenantId)).toEqual([B]);
    await expect(add(A, 'three')).rejects.toSatisfy(isDuplicate('tenant_parcels_tenant_id_number_unique'));
  });

  it('refuses a key in acrossTenants() that another tenant holds', async () => {
    const add = (tenant: string, number: string) => asTenant(tenant, async () => db.insert(parcels).values({ number, publicCode: 'shared' }));
    await add(A, 'A-1');
    await expect(add(B, 'B-1')).rejects.toSatisfy(isDuplicate('tenant_parcels_public_code_index'));
  });

  it('frees the key of a soft-deleted row in its tenant only', async () => {
    const add = (tenant: string) => asTenant(tenant, async () => db.insert(labels).values({ name: 'new' }));
    await add(A);
    await add(B);
    await asTenant(A, async () => softDelete(db, labels, and(eq(labels.tenantId, A), eq(labels.name, 'new'))));
    await add(A);
    await expect(add(B)).rejects.toSatisfy(isDuplicate('tenant_labels_tenant_id_name_unique'));
  });
});
