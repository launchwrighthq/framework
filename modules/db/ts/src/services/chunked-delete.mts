// A purge that deletes in chunks: each statement takes at most one chunk of rows, so no delete
// holds its locks or writes its WAL for the whole table at once.
import { inArray, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { DELETE_CHUNK } from '../config.mts';
import type { Db } from './client.mts';

/**
 * Runs `step` with a limit of `chunk` rows until a step deletes fewer. `step` deletes at most
 * `limit` rows and gives how many it deleted. Gives the count of all deleted rows.
 */
export async function runInChunks(step: (limit: number) => Promise<number>, opts: { chunk?: number } = {}): Promise<number> {
  const chunk = opts.chunk ?? DELETE_CHUNK;
  let total = 0;
  for (;;) {
    const gone = await step(chunk);
    total += gone;
    if (gone < chunk) return total;
  }
}

/**
 * Deletes the rows of `table` that match `where`, at most `chunk` rows per statement, until a
 * statement deletes fewer. `chunk` defaults to `db.deleteChunk`. `key` is a unique column of the
 * table, such as its id. Gives the count.
 */
export async function deleteInChunks(db: Db, table: PgTable, key: PgColumn, where: SQL | undefined, opts: { chunk?: number } = {}): Promise<number> {
  return runInChunks(
    async (limit) => {
      const ids = db.select({ key }).from(table).where(where).limit(limit);
      return (await db.delete(table).where(inArray(key, ids)).returning({ key })).length;
    },
    { chunk: opts.chunk ?? db.deleteChunk },
  );
}
