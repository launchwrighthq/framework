import { eq } from 'drizzle-orm';
import { uniqueIndex } from 'drizzle-orm/pg-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  buildSnapshot,
  col,
  type Db,
  diffSnapshots,
  EMPTY_SNAPSHOT,
  extend,
  notDeleted,
  purgeSoftDeleted,
  restore,
  scopedQuery,
  softDelete,
  softDeleteTables,
  table,
  tenantScope,
  unique,
  withDeleted,
} from '../../../src/index.mts';
import { createTestDb } from '../../../src/testing/index.mts';

const TENANT = '0190f0f0-0000-7000-8000-00000000000a';

const members = table(
  'club',
  'members',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    email: col.text().personal(),
    handle: col.text().unique(),
    phone: col.text().nullable().personal(),
  },
  { softDelete: true, extra: (t) => [uniqueIndex().on(t.tenantId, t.email)] },
);

const notes = table('club', 'notes', { id: col.id(), code: col.text(), owner: col.text() }, { softDelete: true, extra: (t) => [unique('club_notes_code_owner').on(t.code, t.owner)] });

let db: Db;

beforeAll(async () => {
  db = await createTestDb([members, notes]);
});

afterEach(async () => {
  await db.delete(withDeleted(members));
});

afterAll(async () => {
  await db.close();
});

describe('table with softDelete', () => {
  it('adds a nullable deleted_at column and marks the snapshot entry', () => {
    const entry = buildSnapshot([members]).tables[0];
    expect(entry?.softDelete).toBe(true);
    expect(entry?.columns.find((c) => c.name === 'deleted_at')).toMatchObject({ key: 'deletedAt', type: 'timestamp with time zone', notNull: false });
  });

  it('gives each unique index and unique column the WHERE deleted_at IS NULL condition', () => {
    const entry = buildSnapshot([members, notes]);
    const m = entry.tables.find((t) => t.name === 'club_members');
    expect(m?.columns.find((c) => c.name === 'handle')?.unique).toBe(false);
    expect(m?.uniques).toEqual([]);
    expect(m?.indexes.filter((i) => i.unique)).toEqual([
      { name: null, columns: ['tenant_id', 'email'], unique: true, where: '"deleted_at" is null' },
      { name: 'club_members_handle_unique', columns: ['handle'], unique: true, where: '"deleted_at" is null' },
    ]);
    const n = entry.tables.find((t) => t.name === 'club_notes');
    expect(n?.uniques).toEqual([]);
    expect(n?.indexes).toEqual([{ name: 'club_notes_code_owner', columns: ['code', 'owner'], unique: true, where: '"deleted_at" is null' }]);
  });

  it('writes the same create statements for a table that does not declare the tenant option', async () => {
    expect(await diffSnapshots(EMPTY_SNAPSHOT, buildSnapshot([members, notes]))).toEqual([
      'CREATE TABLE "club_members" (\n\t"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t"tenant_id" uuid NOT NULL,\n\t"email" text NOT NULL,\n\t"handle" text NOT NULL,\n\t"phone" text,\n\t"deleted_at" timestamp with time zone\n);\n',
      'CREATE TABLE "club_notes" (\n\t"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t"code" text NOT NULL,\n\t"owner" text NOT NULL,\n\t"deleted_at" timestamp with time zone\n);\n',
      'CREATE INDEX "club_members_tenant_id_index" ON "club_members" USING btree ("tenant_id");',
      'CREATE UNIQUE INDEX "club_members_tenant_id_email_index" ON "club_members" USING btree ("tenant_id","email") WHERE "deleted_at" is null;',
      'CREATE UNIQUE INDEX "club_members_handle_unique" ON "club_members" USING btree ("handle") WHERE "deleted_at" is null;',
      'CREATE UNIQUE INDEX "club_notes_code_owner" ON "club_notes" USING btree ("code","owner") WHERE "deleted_at" is null;',
    ]);
  });

  it('refuses a soft-delete table that defines its own deleted_at column', () => {
    expect(() => table('club', 'bad', { id: col.id(), deletedAt: col.timestamp().nullable() }, { softDelete: true })).toThrow(expect.objectContaining({ code: 'db.softDelete.column' }));
  });

  it('keeps soft delete on an extension and lists the identity once', () => {
    const wider = extend(members, { nickname: col.text().nullable() });
    expect(buildSnapshot([wider]).tables[0]?.softDelete).toBe(true);
    expect(softDeleteTables([members, wider, notes])).toEqual([members, notes]);
  });
});

describe('soft delete helpers', () => {
  const q = () => scopedQuery(db, members, tenantScope(TENANT));

  it('hides a soft-deleted row from the helpers and shows it with withDeleted()', async () => {
    const [ann] = await q().insert([{ email: 'ann@example.com', handle: 'ann' }, { email: 'bob@example.com', handle: 'bob' }]);
    const gone = await softDelete(db, members, eq(members.id, ann?.id as string));
    expect(gone.map((r) => r.email)).toEqual(['ann@example.com']);
    expect((await q().select()).map((r) => r.email)).toEqual(['bob@example.com']);
    expect(await q().count()).toBe(1);
    expect(await q().first(eq(members.email, 'ann@example.com'))).toBeUndefined();
    expect((await q().withDeleted().select()).map((r) => r.email).sort()).toEqual(['ann@example.com', 'bob@example.com']);
    expect((await db.select().from(withDeleted(members)).where(notDeleted(members))).map((r) => r.email)).toEqual(['bob@example.com']);
  });

  it('inserts a new row with the unique email of a soft-deleted row', async () => {
    await q().insert({ email: 'ann@example.com', handle: 'ann' });
    await softDelete(db, members, eq(members.email, 'ann@example.com'));
    const [again] = await q().insert({ email: 'ann@example.com', handle: 'ann' });
    expect(again?.deletedAt).toBeNull();
    await expect(q().insert({ email: 'ann@example.com', handle: 'ann2' })).rejects.toThrow();
  });

  it('restores a soft-deleted row so the helpers show it again', async () => {
    await q().insert({ email: 'cy@example.com', handle: 'cy' });
    await softDelete(db, members, eq(members.handle, 'cy'));
    const back = await restore(db, members, eq(members.handle, 'cy'));
    expect(back.map((r) => r.deletedAt)).toEqual([null]);
    expect((await q().select()).map((r) => r.handle)).toEqual(['cy']);
  });

  it('purges only the rows deleted before the cutoff, in chunks', async () => {
    await q().insert([1, 2, 3, 4, 5].map((n) => ({ email: `u${n}@example.com`, handle: `u${n}` })));
    await softDelete(db, members, eq(members.handle, 'u1'), new Date('2026-01-01T00:00:00Z'));
    await softDelete(db, members, eq(members.handle, 'u2'), new Date('2026-01-02T00:00:00Z'));
    await softDelete(db, members, eq(members.handle, 'u3'), new Date('2026-01-03T00:00:00Z'));
    await softDelete(db, members, eq(members.handle, 'u4'), new Date('2026-03-01T00:00:00Z'));
    expect(await purgeSoftDeleted(db, members, new Date('2026-02-01T00:00:00Z'), 2)).toBe(3);
    expect((await q().withDeleted().select()).map((r) => r.handle).sort()).toEqual(['u4', 'u5']);
  });

  it('refuses a table with tenant: true outside a tenant', async () => {
    const badges = table('shop', 'badges', { id: col.id() }, { tenant: true, softDelete: true });
    await expect(purgeSoftDeleted(db, badges, new Date('2026-02-01T00:00:00Z'), 2)).rejects.toMatchObject({ code: 'db.tenant.missing', context: { table: 'shop.badges' } });
  });
});
