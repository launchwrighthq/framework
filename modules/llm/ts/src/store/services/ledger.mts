// The usage ledger in the database: one row per attempt in `llm_calls`.
import { type Db, deleteInChunks, type WriteOptions } from '@launchwrighthq/db';
import { desc, lt } from 'drizzle-orm';
import type { LedgerRow, LedgerSink } from '../../services/ledger.mts';
import { llmCalls } from '../schema.mts';

/** Writes each row to `llm_calls` (the table map name). */
export class DbLedger implements LedgerSink {
  constructor(private readonly db: Db) {}

  /** Writes one row. With `opts.tx`, the row joins the caller's transaction. */
  async record(row: LedgerRow, opts: WriteOptions = {}): Promise<void> {
    await (opts.tx ?? this.db).insert(llmCalls).values({ ...row, costUsd: row.costUsd === undefined || row.costUsd === null ? null : row.costUsd.toFixed(9) });
  }

  /** The newest rows first. */
  async recent(limit = 100): Promise<Array<typeof llmCalls.$inferSelect>> {
    return this.db.select().from(llmCalls).orderBy(desc(llmCalls.startedAt)).limit(limit);
  }

  /** Deletes the rows that started before `before`, 1,000 rows per statement. Gives the count. */
  async purge(before: Date, opts: WriteOptions = {}): Promise<number> {
    return deleteInChunks(opts.tx ?? this.db, llmCalls, llmCalls.id, lt(llmCalls.startedAt, before));
  }
}
