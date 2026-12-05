import type { Db } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { cacheEntries } from '../schema.mts';

export interface SweepOptions {
  /** The most rows that one delete statement removes. */
  batch: number;
  /** Stops the sweep between two batches. */
  signal?: AbortSignal;
}

/**
 * Deletes the expired rows of `cache_entries` for every tenant, `batch` rows per statement. It repeats
 * until a batch is not full or `signal` aborts. Returns the number of deleted rows.
 */
export async function sweepExpired(db: Db, opts: SweepOptions): Promise<number> {
  let deleted = 0;
  for (;;) {
    if (opts.signal?.aborted === true) return deleted;
    const res = (await db.execute(sql`
      with gone as (
        delete from ${cacheEntries} where ctid in (
          select ctid from ${cacheEntries} where expires_at <= now() limit ${opts.batch}::int
        ) returning 1
      ) select count(*)::int as n from gone`)) as unknown as { rows: Array<{ n: number | string }> };
    const n = Number(res.rows[0]?.n ?? 0);
    deleted += n;
    if (n < opts.batch) return deleted;
  }
}
