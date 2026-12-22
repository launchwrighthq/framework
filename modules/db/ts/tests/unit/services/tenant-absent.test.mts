// A process without a tenant table: the client adds no check. No import of this file declares one.
import { sql } from 'drizzle-orm';
import { pgView, text } from 'drizzle-orm/pg-core';
import { expect, it } from 'vitest';
import { col, table } from '../../../src/index.mts';
import { createTestDb } from '../../../src/testing/index.mts';

const notes = table('app', 'notes', { id: col.id(), body: col.text() });

it('reads an existing() view, a raw table and an identifier without a marker', async () => {
  const db = await createTestDb([notes]);
  try {
    await db.insert(notes).values({ body: 'one' });
    await db.execute(sql`create view bodies as select body from notes`);
    expect(await db.select().from(pgView('bodies', { body: text() }).existing())).toEqual([{ body: 'one' }]);
    expect((await db.execute(sql`select body from ${notes}`)).rows).toEqual([{ body: 'one' }]);
    expect((await db.execute(sql`select body from ${sql.identifier('notes')}`)).rows).toEqual([{ body: 'one' }]);
  } finally {
    await db.close();
  }
});
