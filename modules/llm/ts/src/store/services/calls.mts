// Reads the usage ledger `llm_calls` for the console: a filtered page of rows and the totals of the filter.
import { type Db, paged, type PageQuery } from '@launchwrighthq/db';
import { and, count, desc, eq, gte, isNull, lt, type SQL, sql, sum } from 'drizzle-orm';
import { COUNT_CAP } from '../../config.mts';
import { llmCalls } from '../schema.mts';

export type CallRow = typeof llmCalls.$inferSelect;

/**
 * The filter of a ledger read. `tenantId` null: only the rows without a tenant. `tenantId` absent:
 * the rows of every tenant.
 */
export interface CallFilter {
  tenantId?: string | null;
  task?: string;
  profile?: string;
  driver?: string;
  model?: string;
  status?: 'ok' | 'error';
  promptName?: string;
  promptHash?: string;
  from?: Date;
  to?: Date;
}

/** The totals of the rows that match a filter. `costUsd` is the sum of the priced rows. */
export interface CallTotals {
  calls: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

function where(f: CallFilter): SQL | undefined {
  const parts: SQL[] = [];
  if (f.tenantId === null) parts.push(isNull(llmCalls.tenantId));
  else if (f.tenantId !== undefined) parts.push(eq(llmCalls.tenantId, f.tenantId));
  if (f.task !== undefined) parts.push(eq(llmCalls.task, f.task));
  if (f.profile !== undefined) parts.push(eq(llmCalls.profile, f.profile));
  if (f.driver !== undefined) parts.push(eq(llmCalls.driver, f.driver));
  if (f.model !== undefined) parts.push(eq(llmCalls.model, f.model));
  if (f.status !== undefined) parts.push(eq(llmCalls.status, f.status));
  if (f.promptName !== undefined) parts.push(eq(llmCalls.promptName, f.promptName));
  if (f.promptHash !== undefined) parts.push(eq(llmCalls.promptHash, f.promptHash));
  if (f.from !== undefined) parts.push(gte(llmCalls.startedAt, f.from));
  if (f.to !== undefined) parts.push(lt(llmCalls.startedAt, f.to));
  return parts.length === 0 ? undefined : and(...parts);
}

/** Reads `llm_calls`, newest first. The table has no message text, so a read shows no prompt content. */
export class CallLog {
  constructor(
    private readonly db: Db,
    /** The most rows that the total of a page counts (config `llm.ledger.countCap`). */
    private readonly countCap: number = COUNT_CAP,
  ) {}

  /**
   * One page of the rows that match `filter`, and their total. The total never counts the whole
   * table: see `total`. Throws `db.page.invalid` for a page outside the limits.
   */
  async page(filter: CallFilter, page: Partial<PageQuery>): Promise<{ rows: CallRow[]; total: number; estimated: boolean }> {
    const w = where(filter);
    const rows = await paged(this.db.select().from(llmCalls).where(w).orderBy(desc(llmCalls.startedAt), desc(llmCalls.id)), page);
    return { rows, ...(await this.total(w)) };
  }

  /**
   * Without a filter, the row estimate of `pg_class` once it reaches `countCap`. Otherwise a count
   * that stops after `countCap` rows: past the cap the total is `countCap` and `estimated` is true.
   */
  private async total(w: SQL | undefined): Promise<{ total: number; estimated: boolean }> {
    if (w === undefined) {
      const estimate = await this.estimate();
      if (estimate >= this.countCap) return { total: estimate, estimated: true };
    }
    const capped = this.db.select({ one: sql`1` }).from(llmCalls).where(w).limit(this.countCap + 1).as('capped');
    const [n] = await this.db.select({ n: count() }).from(capped);
    const total = Number(n?.n ?? 0);
    return total > this.countCap ? { total: this.countCap, estimated: true } : { total, estimated: false };
  }

  /** The planner's row estimate of the table, or -1 before the first analyze. */
  private async estimate(): Promise<number> {
    const name = `"${this.db.schema}"."${this.db.tableName('llm', 'calls')}"`;
    const res = (await this.db.execute(sql`select reltuples::float8 as n from pg_class where oid = to_regclass(${name})`)) as unknown as { rows: Array<{ n: number | string }> };
    return Math.round(Number(res.rows[0]?.n ?? -1));
  }

  async totals(filter: CallFilter): Promise<CallTotals> {
    const [t] = await this.db
      .select({
        calls: count(),
        errors: sql<string>`count(*) filter (where ${llmCalls.status} = 'error')`,
        inputTokens: sum(llmCalls.inputTokens),
        outputTokens: sum(llmCalls.outputTokens),
        costUsd: sum(llmCalls.costUsd),
      })
      .from(llmCalls)
      .where(where(filter));
    return {
      calls: Number(t?.calls ?? 0),
      errors: Number(t?.errors ?? 0),
      inputTokens: Number(t?.inputTokens ?? 0),
      outputTokens: Number(t?.outputTokens ?? 0),
      costUsd: Number(t?.costUsd ?? 0),
    };
  }
}
