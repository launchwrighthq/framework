import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { type Db, DEFAULT_TENANT_ID, scopedQuery, tenantScope } from '../../../src/index.mts';
import { createTestDb } from '../../../src/testing/index.mts';
import { users } from '../../support/auth-schema.mts';
import { appUsers } from '../../support/project-files/extend/auth.mts';
import { countries } from '../../support/project-files/schema/articles.mts';
import { customers } from '../../support/tenant-tables.mts';

const A = '0190f0f0-0000-7000-8000-00000000000a';
const B = '0190f0f0-0000-7000-8000-00000000000b';

let db: Db;

beforeAll(async () => {
  db = await createTestDb([users, appUsers, countries, customers]);
  await scopedQuery(db, users, tenantScope(A)).insert([{ displayName: 'Ann' }, { displayName: 'Abe' }]);
  await scopedQuery(db, users, tenantScope(B)).insert({ displayName: 'Bea' });
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await db.close();
});

describe('scopedQuery', () => {
  it('throws db.tenant.missing for a tenant-scoped table with no TenantScope', () => {
    expect(() => scopedQuery(db, users)).toThrow(expect.objectContaining({ code: 'db.tenant.missing' }));
    expect(() => scopedQuery(db, appUsers, undefined)).toThrow(/No TenantScope for table auth\.users/);
  });

  it('reads only the rows of its tenant', async () => {
    const rows = await scopedQuery(db, users, tenantScope(A)).select();
    expect(rows.map((r) => r.displayName).sort()).toEqual(['Abe', 'Ann']);
    expect(rows.every((r) => r.tenantId === A)).toBe(true);
    expect(await scopedQuery(db, users, tenantScope(B)).count()).toBe(1);
    expect(await scopedQuery(db, users, tenantScope(DEFAULT_TENANT_ID)).select()).toEqual([]);
  });

  it('adds conditions to the tenant filter', async () => {
    const q = scopedQuery(db, users, tenantScope(B));
    expect(await q.first(eq(users.displayName, 'Ann'))).toBeUndefined();
    expect((await q.first(eq(users.displayName, 'Bea')))?.tenantId).toBe(B);
  });

  it('changes and deletes only the rows of its tenant', async () => {
    const updated = await scopedQuery(db, users, tenantScope(B)).update({ locale: 'de' });
    expect(updated.map((r) => r.displayName)).toEqual(['Bea']);
    const a = await scopedQuery(db, users, tenantScope(A)).select();
    expect(a.every((r) => r.locale === 'en')).toBe(true);
    const removed = await scopedQuery(db, users, tenantScope(A)).delete(eq(users.displayName, 'Bea'));
    expect(removed).toEqual([]);
  });

  it('refuses a row or a change for another tenant', async () => {
    const q = scopedQuery(db, users, tenantScope(A));
    await expect(q.insert({ displayName: 'Eve', tenantId: B })).rejects.toMatchObject({ code: 'db.tenant.mismatch' });
    await expect(q.update({ tenantId: B })).rejects.toMatchObject({ code: 'db.tenant.mismatch' });
  });

  it('reads extension columns through the extended table, in the same tenant filter', async () => {
    const q = scopedQuery(db, appUsers, tenantScope(A));
    await q.update({ credits: 5 }, eq(appUsers.displayName, 'Ann'));
    const ann = await q.first(eq(appUsers.displayName, 'Ann'));
    const credits: number | undefined = ann?.credits;
    const pro: Date | null | undefined = ann?.proUntil;
    expect(credits).toBe(5);
    expect(pro).toBeNull();
  });

  it('puts the tenant into each statement once on a table with tenant: true', async () => {
    const { $client } = db.orm as unknown as { $client: PGlite };
    const query = vi.spyOn($client, 'query');
    const q = scopedQuery(db, customers, tenantScope(A));
    await q.insert({ name: 'Ann' });
    await q.select(eq(customers.name, 'Ann'));
    await q.count();
    await q.update({ name: 'Abe' });
    await q.delete();
    expect(query.mock.calls.map(([, params]) => params?.filter((p) => p === A).length)).toEqual([1, 1, 1, 1, 1]);
  });

  it('needs no scope for a table without tenant_id', async () => {
    const q = scopedQuery(db, countries);
    await q.insert({ code: 'de', name: 'Germany' });
    expect(q.scope).toBeUndefined();
    expect(await scopedQuery(db, countries, tenantScope(A)).count()).toBe(1);
  });
});

describe('tenantScope', () => {
  it('builds the tenant_id filter for a table', () => {
    const where = tenantScope(A).of(users);
    const rows = db.select().from(users).where(where).toSQL();
    expect(rows.sql).toContain('"auth_users"."tenant_id" = $1');
    expect(rows.params).toEqual([A]);
  });

  it('stamps a row with the tenant', () => {
    expect(tenantScope(A).stamp({ displayName: 'x' })).toEqual({ displayName: 'x', tenantId: A });
  });

  it('refuses a table without tenant_id and a tenant id that is not a UUID', () => {
    expect(() => tenantScope(A).of(countries)).toThrow(expect.objectContaining({ code: 'db.tenant.column' }));
    expect(() => tenantScope('acme')).toThrow(expect.objectContaining({ code: 'db.tenant.invalid' }));
  });
});

describe('Db', () => {
  it('runs a transaction with a Db and rolls it back on an error', async () => {
    await expect(
      db.transaction(async (tx) => {
        await scopedQuery(tx, countries).insert({ code: 'fr', name: 'France' });
        expect(tx.dialect).toBe('pglite');
        await expect(tx.close()).rejects.toMatchObject({ code: 'db.close.transaction' });
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');
    expect(await scopedQuery(db, countries).first(eq(countries.code, 'fr'))).toBeUndefined();
  });
});
