import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { testDb } from '../../../src/testing/test-db.mts';
import { workerDatabaseUrl } from '../../../src/testing/template.mts';

const MIGRATIONS = fileURLToPath(new URL('../../../../fixtures/migrations', import.meta.url));

const t = await testDb({ migrations: MIGRATIONS, driver: 'pg' });

async function names(): Promise<string[]> {
  return ((await t.db.execute(sql`select name from items order by name`)).rows as Array<{ name: string }>).map((r) => r.name);
}

describe('testDb on Postgres', () => {
  it('rolls back a row before the next test', async () => {
    await t.db.execute(sql`insert into items (name) values ('first')`);
    expect(await names()).toEqual(['first']);
  });

  it('starts the next test without the row of the last one', async () => {
    await t.db.execute(sql`insert into items (name) values ('first')`);
    expect(await names()).toEqual(['first']);
  });

  it('gives a savepoint to code that opens a transaction', async () => {
    await t.db.execute(sql`insert into items (name) values ('outer')`);
    await expect(
      t.db.transaction(async (tx) => {
        await tx.execute(sql`insert into items (name) values ('undone')`);
        throw new Error('the code under test fails');
      }),
    ).rejects.toThrow('the code under test fails');
    expect(await names()).toEqual(['outer']);
  });

  it('runs on the database of this worker', () => {
    expect(workerDatabaseUrl()).toMatch(/\/lwt_[0-9a-f]{8}_[0-9a-f]{8}_w\d+\?/);
  });
});
