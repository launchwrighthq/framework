import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { committedDb } from '../../../src/testing/committed.mts';

const MIGRATIONS = fileURLToPath(new URL('../../../../fixtures/migrations', import.meta.url));

const c = await committedDb({ migrations: MIGRATIONS });

async function rows(): Promise<Array<{ id: number; name: string }>> {
  return (await c.db.execute(sql`select id, name from items order by id`)).rows as Array<{ id: number; name: string }>;
}

describe('committedDb', () => {
  // Both tests commit the same row. Each one sees only its own row with id 1: the truncation runs
  // before the test and resets the sequence.
  it('truncates tables with rows before a committed test', async () => {
    await c.db.execute(sql`insert into items (name) values ('committed')`);
    expect(await rows()).toEqual([{ id: 1, name: 'committed' }]);
  });

  it('resets the sequence of a truncated table', async () => {
    await c.db.execute(sql`insert into items (name) values ('committed')`);
    expect(await rows()).toEqual([{ id: 1, name: 'committed' }]);
  });

  it('keeps the applied migrations of the template', async () => {
    const applied = await c.db.execute(sql`select name from db_migrations`);
    expect(applied.rows).toEqual([{ name: '0001_items.sql' }]);
  });

  it('gives the worker database URL to code that opens its own connection', () => {
    expect(new URL(c.url).pathname).toMatch(/^\/lwt_[0-9a-f]{8}_[0-9a-f]{8}_w\d+$/);
  });
});
