import type { Db } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COUNT_CAP, llmConfig } from '../../../../src/config.mts';
import { CallLog, DbLedger, llmCalls } from '../../../../src/store/index.mts';
import { createLlmTestDb } from '../../../../src/store/testing/index.mts';

type Client = { query: (...args: unknown[]) => Promise<unknown> };

const END = new Date(Date.UTC(2026, 10, 23));

let db: Db;

beforeEach(async () => {
  db = await createLlmTestDb();
});

afterEach(async () => {
  await db.close();
});

/** Inserts `n` ledger rows, every other one an error, one second apart before `END`. */
async function fill(n: number): Promise<void> {
  const table = sql.identifier(db.tableName('llm', 'calls'));
  await db.execute(sql`insert into ${table} (task, profile, driver, model, status, latency_ms, prompt_name, started_at)
    select 'chat', 'main', 'fake', 'm', case when g % 2 = 0 then 'ok' else 'error' end, 1, 'chat/reply',
      ${END.toISOString()}::timestamptz - make_interval(secs => g)
    from generate_series(1, ${n}) as g`);
}

/** The plan text of each statement that `fn` runs. */
async function plans(fn: () => Promise<unknown>): Promise<string[]> {
  const client = (db.orm as unknown as { $client: Client }).$client;
  const query = client.query.bind(client);
  const seen: Array<[string, unknown]> = [];
  client.query = (...args: unknown[]) => {
    seen.push([String(args[0]), args[1]]);
    return query(...args);
  };
  await fn();
  client.query = query;
  const out: string[] = [];
  for (const [text, params] of seen) {
    const res = (await client.query(`explain ${text}`, params)) as { rows: Array<Record<string, string>> };
    out.push(res.rows.map((r) => Object.values(r).join('')).join('\n'));
  }
  return out;
}

describe('CallLog.page', () => {
  it('takes the total of an unfiltered page from the table estimate and counts no row', async () => {
    await fill(COUNT_CAP + 500);
    await db.execute(sql`analyze ${sql.identifier(db.tableName('llm', 'calls'))}`);
    const log = new CallLog(db);
    let result: Awaited<ReturnType<CallLog['page']>> | undefined;
    const read = await plans(async () => {
      result = await log.page({}, { page: 1, pageSize: 25 });
    });
    expect(result?.estimated).toBe(true);
    expect(result?.rows).toHaveLength(25);
    expect(Math.abs((result?.total ?? 0) - (COUNT_CAP + 500))).toBeLessThan(500);
    expect(read.filter((p) => p.includes('Aggregate'))).toEqual([]);
  });

  it('caps the count of a filtered page and reads the status index', async () => {
    await fill(2 * COUNT_CAP + 10);
    const log = new CallLog(db);
    let result: Awaited<ReturnType<CallLog['page']>> | undefined;
    await db.execute(sql`set enable_seqscan = off`);
    const read = await plans(async () => {
      result = await log.page({ status: 'error' }, { page: 1, pageSize: 25 });
    });
    expect(result).toMatchObject({ total: COUNT_CAP, estimated: true });
    const counted = read.filter((p) => p.includes('Aggregate'));
    expect(counted).toHaveLength(1);
    expect(counted[0]).toMatch(/Limit/);
    expect(counted[0]).toMatch(/status_started_at/);
  });

  it('caps the count at config llm.ledger.countCap', async () => {
    await fill(80);
    const { countCap } = llmConfig.parse({ ledger: { countCap: 50 } }).ledger;
    const result = await new CallLog(db, countCap).page({ status: 'error' }, { page: 1, pageSize: 25 });
    expect(result).toMatchObject({ total: 40, estimated: false });
    const all = await new CallLog(db, countCap).page({ promptName: 'chat/reply' }, { page: 1, pageSize: 25 });
    expect(all).toMatchObject({ total: 50, estimated: true });
  });

  it('counts a small table exactly', async () => {
    await fill(30);
    const result = await new CallLog(db).page({ promptName: 'chat/reply' }, { page: 2, pageSize: 25 });
    expect(result).toMatchObject({ total: 30, estimated: false });
    expect(result.rows).toHaveLength(5);
  });
});

describe('DbLedger.purge', () => {
  it('deletes the rows that started before the cut in chunks and keeps the newer ones', async () => {
    // Row g started g seconds before END, so rows 1,001 to 2,500 are older than the cut.
    await fill(2_500);
    const cut = new Date(END.getTime() - 1_000_000);
    expect(await new DbLedger(db).purge(cut)).toBe(1_500);
    expect(await db.$count(llmCalls)).toBe(1_000);
  });
});

describe('DbLedger.record', () => {
  it('writes the stop reason column and reads it back', async () => {
    const ledger = new DbLedger(db);
    const base = { startedAt: END, task: 'chat', modality: 'chat', profile: 'main', driver: 'fake', model: 'm', chainPosition: 0, attempt: 1, images: 0, requestChars: 1, responseChars: 1, latencyMs: 1 } as const;
    await ledger.record({ ...base, status: 'ok', stopReason: 'max_tokens' });
    await ledger.record({ ...base, status: 'error', errorKind: 'server', startedAt: new Date(END.getTime() - 1_000) });
    const rows = await new CallLog(db).page({}, { page: 1, pageSize: 25 });
    expect(rows.rows.map((r) => [r.status, r.stopReason])).toEqual([
      ['ok', 'max_tokens'],
      ['error', null],
    ]);
  });
});
