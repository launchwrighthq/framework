import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { acrossTenants, buildSnapshot, col, type Db, type ErasableTable, erasableTables, eraseRows, exportRows, restoreRows, table, withDeleted } from '../../../src/index.mts';
import { createTestDb } from '../../../src/testing/index.mts';

const ANN = '0190f0f0-0000-7000-8000-0000000000a1';
const BOB = '0190f0f0-0000-7000-8000-0000000000b2';
const AT = new Date('2026-05-01T10:00:00Z');

const owners = table('shop', 'owners', { id: col.id(), name: col.text().personal() });

const profiles = table(
  'shop',
  'profiles',
  {
    id: col.id(),
    userId: col.ref(() => owners.id),
    email: col.text().personal(),
    phone: col.text().nullable().personal(),
    nick: col.text().nullable().unique().personal(),
    extra: col.json<Record<string, unknown>>().personal(),
    city: col.text().nullable(),
  },
  { softDelete: true },
);

const orders = table('shop', 'orders', { id: col.id(), userId: col.text(), note: col.text().nullable().personal({ hash: true }) });

let db: Db;

beforeAll(async () => {
  db = await createTestDb([owners, profiles, orders]);
});

afterEach(async () => {
  await db.delete(orders);
  await db.delete(withDeleted(profiles));
  await db.delete(owners);
});

afterAll(async () => {
  await db.close();
});

async function seed(): Promise<void> {
  await db.insert(owners).values([
    { id: ANN, name: 'Ann' },
    { id: BOB, name: 'Bob' },
  ]);
  await db.insert(profiles).values([
    { userId: ANN, email: 'ann@example.com', phone: '+100', nick: 'annie', extra: { born: 1990 }, city: 'Oslo' },
    { userId: BOB, email: 'bob@example.com', phone: '+200', nick: 'bobby', extra: { born: 1980 }, city: 'Rome' },
  ]);
  await db.insert(orders).values([
    { userId: ANN, note: 'leave at the door' },
    { userId: ANN, note: 'ring twice' },
  ]);
}

function facts(name: string): ErasableTable {
  const found = erasableTables([owners, profiles, orders]).find((t) => t.name === name);
  if (found === undefined) throw new Error(`no erasable table ${name}`);
  return found;
}
const byUser = (id: string) => sql`${sql.identifier('user_id')} = ${id}`;

describe('erasableTables', () => {
  it('gives each personal column its wipe and each foreign key its target', () => {
    expect(facts('shop_profiles').columns.filter((c) => c.wipe || c.references)).toEqual([
      { name: 'user_id', references: { table: 'shop_owners', column: 'id' } },
      { name: 'email', wipe: 'hash' },
      { name: 'phone', wipe: 'null' },
      { name: 'nick', wipe: 'hash' },
      { name: 'extra', wipe: 'json-null' },
    ]);
    expect(facts('shop_profiles').softDelete).toBe(true);
    expect(facts('shop_orders').columns.find((c) => c.name === 'note')?.wipe).toBe('hash');
  });

  it('writes the same wipe of each personal column into the snapshot', () => {
    const entry = buildSnapshot([profiles]).tables[0];
    expect(Object.fromEntries((entry?.columns ?? []).filter((c) => c.personal).map((c) => [c.name, c.personal]))).toEqual({ email: 'hash', phone: 'null', nick: 'hash', extra: 'json-null' });
  });

  it('refuses a personal column that is NOT NULL and holds no text', () => {
    const bad = table('shop', 'bad', { id: col.id(), age: col.integer().personal() });
    expect(() => erasableTables([bad])).toThrow(expect.objectContaining({ code: 'db.personal.type' }));
  });
});

describe('eraseRows', () => {
  it('wipes the personal columns of one user and soft-deletes the rows', async () => {
    await seed();
    expect(await eraseRows(db, facts('shop_profiles'), byUser(ANN), AT)).toBe(1);
    const [ann] = await exportRows(db, facts('shop_profiles'), byUser(ANN));
    expect(ann).toMatchObject({ phone: null, extra: null, city: 'Oslo' });
    expect(new Date(String(ann?.deleted_at))).toEqual(AT);
    expect(String(ann?.email)).toMatch(/^erased:[0-9a-f]{64}$/);
    expect(String(ann?.nick)).toMatch(/^erased:[0-9a-f]{64}$/);
    const [bob] = await exportRows(db, facts('shop_profiles'), byUser(BOB));
    expect(bob).toMatchObject({ email: 'bob@example.com', phone: '+200', nick: 'bobby', deleted_at: null });
  });

  it('gives each row its own hash, so a unique column stays unique', async () => {
    await seed();
    await eraseRows(db, facts('shop_orders'), byUser(ANN), AT);
    const notes = (await exportRows(db, facts('shop_orders'), byUser(ANN))).map((r) => r.note);
    expect(new Set(notes).size).toBe(2);
    expect(notes.every((n) => String(n).startsWith('erased:'))).toBe(true);
  });

  it('keeps the first deletion time on a second erasure', async () => {
    await seed();
    await eraseRows(db, facts('shop_profiles'), byUser(ANN), AT);
    await eraseRows(db, facts('shop_profiles'), byUser(ANN), new Date('2026-06-01T00:00:00Z'));
    const [ann] = await exportRows(db, facts('shop_profiles'), byUser(ANN));
    expect(new Date(String(ann?.deleted_at))).toEqual(AT);
  });
});

describe('restoreRows', () => {
  it('clears deleted_at only for rows deleted at or after the cutoff', async () => {
    await seed();
    await eraseRows(db, facts('shop_profiles'), byUser(ANN), AT);
    expect(await restoreRows(db, facts('shop_profiles'), byUser(ANN), new Date('2026-05-02T00:00:00Z'))).toBe(0);
    expect(await restoreRows(db, facts('shop_profiles'), byUser(ANN), new Date('2026-04-01T00:00:00Z'))).toBe(1);
    const [ann] = await exportRows(db, facts('shop_profiles'), byUser(ANN));
    expect(ann?.deleted_at).toBeNull();
    expect(String(ann?.email)).toMatch(/^erased:/);
  });
});

describe('a tenant table', () => {
  const visits = table('shop', 'visits', { id: col.id(), userId: col.text(), note: col.text().nullable().personal() }, { tenant: true, softDelete: true });
  const [ofAnn, ofBob] = ['0190f0f0-0000-7000-8000-00000000000a', '0190f0f0-0000-7000-8000-00000000000b'] as const;

  it('exports, erases and restores the rows of the match without an ambient tenant', async () => {
    const shop = await createTestDb([visits]);
    try {
      await acrossTenants('seed two tenants', () =>
        shop.insert(visits).values([ofAnn, ofBob].map((tenantId) => ({ tenantId, userId: ANN, note: 'x' }))),
      );
      const [t] = erasableTables([visits]);
      const match = sql`${byUser(ANN)} and ${sql.identifier('tenant_id')} = ${ofAnn}`;
      expect(await eraseRows(shop, t as ErasableTable, match, AT)).toBe(1);
      const rows = await exportRows(shop, t as ErasableTable, byUser(ANN));
      expect(rows.map((r) => [r.tenant_id, r.note]).sort()).toEqual([
        [ofAnn, null],
        [ofBob, 'x'],
      ]);
      expect(await restoreRows(shop, t as ErasableTable, match, AT)).toBe(1);
    } finally {
      await shop.close();
    }
  });
});

describe('a table that the table map renames', () => {
  let renamed: Db;

  beforeAll(async () => {
    renamed = await createTestDb([owners, profiles, orders], { tableMap: { shop: { profiles: 'people', owners: 'members' } } });
  });

  afterAll(async () => {
    await renamed.close();
  });

  it('exports, erases and restores the rows under the physical name', async () => {
    await renamed.insert(owners).values([{ id: ANN, name: 'Ann' }]);
    await renamed.insert(profiles).values([{ userId: ANN, email: 'ann@example.com', extra: {} }]);
    const t = facts('shop_profiles');
    expect(await eraseRows(renamed, t, byUser(ANN), AT)).toBe(1);
    const [ann] = await exportRows(renamed, t, byUser(ANN));
    expect(String(ann?.email)).toMatch(/^erased:/);
    expect(await restoreRows(renamed, t, byUser(ANN), AT)).toBe(1);
    const rows = await renamed.execute(sql`select email, deleted_at from people`);
    expect(rows.rows).toEqual([{ email: ann?.email, deleted_at: null }]);
  });
});
