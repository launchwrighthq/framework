// A purge that deletes in chunks: each statement takes at most one chunk of rows, so no delete
// holds its locks or writes its WAL for the whole table at once.
import { inArray, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { Db } from './client.mts';

/** Rows per delete statement of `deleteInChunks`. */
export const DELETE_CHUNK = 1_000;

/**
 * Deletes the rows of `table` that match `where`, at most `chunk` rows per statement, until a
 * statement deletes fewer. `key` is a unique column of the table, such as its id. Gives the count.
 */
export async function deleteInChunks(db: Db, table: PgTable, key: PgColumn, where: SQL | undefined, opts: { chunk?: number } = {}): Promise<number> {
  const chunk = opts.chunk ?? DELETE_CHUNK;
  let total = 0;
  for (;;) {
    const ids = db.select({ key }).from(table).where(where).limit(chunk);
    const gone = await db.delete(table).where(inArray(key, ids)).returning({ key });
    total += gone.length;
    if (gone.length < chunk) return total;
  }
}
