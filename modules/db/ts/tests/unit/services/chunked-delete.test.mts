import { lt, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { col, type Db, deleteInChunks, table } from '../../../src/index.mts';
import { createTestDb } from '../../../src/testing/index.mts';

const rows = table('demo', 'rows', { id: col.id(), n: col.integer() });

let db: Db;

beforeEach(async () => {
  db = await createTestDb([rows]);
  await db.execute(sql`insert into ${rows} (n) select g from generate_series(1, 5000) as g`);
});

afterEach(async () => {
  await db.close();
});

describe('deleteInChunks', () => {
  it('deletes 2,500 matching rows of 5,000 in 3 statements of at most 1,000 rows', async () => {
    const client = (db.orm as unknown as { $client: { query: (...args: unknown[]) => Promise<unknown> } }).$client;
    const query = client.query.bind(client);
    let deletes = 0;
    client.query = (...args: unknown[]) => {
      if (/^delete/i.test(String(args[0]))) deletes += 1;
      return query(...args);
    };
    expect(await deleteInChunks(db, rows, rows.id, lt(rows.n, 2_501))).toBe(2_500);
    expect(deletes).toBe(3);
    expect(await db.$count(rows)).toBe(2_500);
  });
});
