import type { Db } from '@launchwrighthq/db';
import { BaseDriver, LaunchwrightError } from '@launchwrighthq/kernel';
import { type SQL, sql } from 'drizzle-orm';
import { type BucketState, isAnchored, keepMs, refillPerMs, type Step, type StepResult, windowStart } from '../../services/algorithm.mts';
import { buckets } from '../../schema.mts';
import { factsText } from '../../services/facts.mts';
import { RATE_STORE_SPEC_VERSION, type RateStoreDriver, type StoredBucket } from './contract.mts';

interface Row {
  key?: string;
  count: number | string;
  prev: number | string;
  start: number | string | bigint;
  allowed?: boolean;
}

function stateOf(r: Row): BucketState {
  return { count: Number(r.count), prev: Number(r.prev), start: Number(r.start) };
}

/** `prefix` for a LIKE pattern: `\`, `%` and `_` are literal. */
export function likePrefix(prefix: string): string {
  return `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * The upsert of one step. One statement per take: the row lock of `ON CONFLICT DO
 * UPDATE` makes parallel takes on one key wait for each other, so they never pass more than the
 * limit. Every SET expression reads the old row (`b`). The Python store runs the same SQL.
 */
export function takeSql(s: Step, key: string, now: number): SQL {
  const L = sql`${s.limit}::float8`;
  const C = sql`${s.cost}::float8`;
  const exp = sql`${new Date(now + keepMs(s, now)).toISOString()}::timestamptz`;
  if (s.algorithm === 'token-bucket') {
    const cap = sql`${s.capacity}::float8`;
    const tok = sql`least(${cap}, b.count + greatest(0, ${now}::int8 - b.start) * ${refillPerMs(s)}::float8)`;
    return sql`insert into ${buckets} as b (key, count, prev, start, allowed, expires_at)
      values (${key}, case when ${cap} >= ${C} then ${cap} - ${C} else ${cap} end, 0, ${now}::int8, ${cap} >= ${C}, ${exp})
      on conflict (key) do update set
        count = case when ${tok} >= ${C} then ${tok} - ${C} else ${tok} end,
        prev = 0, start = ${now}::int8, allowed = ${tok} >= ${C}, expires_at = ${exp}
      returning count, prev, start, allowed`;
  }
  if (isAnchored(s)) return anchoredSql(s, key);
  const ws = windowStart(now, s.windowMs);
  const WS = sql`${ws}::int8`;
  const cur = sql`(case when b.start = ${WS} then b.count else 0 end)`;
  const prv =
    s.algorithm === 'sliding-window'
      ? sql`(case when b.start = ${WS} then b.prev when b.start = ${ws - s.windowMs}::int8 then b.count else 0::float8 end)`
      : sql`0::float8`;
  const used = s.algorithm === 'sliding-window' ? sql`(${prv} * ${s.windowMs - (now - ws)}::float8 / ${s.windowMs}::float8 + ${cur})` : cur;
  return sql`insert into ${buckets} as b (key, count, prev, start, allowed, expires_at)
    values (${key}, case when ${C} <= ${L} then ${C} else 0 end, 0, ${WS}, ${C} <= ${L}, ${exp})
    on conflict (key) do update set
      count = case when ${used} + ${C} <= ${L} then ${cur} + ${C} else ${cur} end,
      prev = ${prv}, start = ${WS}, allowed = ${used} + ${C} <= ${L}, expires_at = ${exp}
    returning count, prev, start, allowed`;
}

/** The time of the database in milliseconds since the epoch. One statement reads one value. */
const DB_NOW = sql`(extract(epoch from now()) * 1000)::int8`;

/**
 * The upsert of an anchored fixed window. The window starts at the first take and lives
 * `windowMs` on the database clock, so a replica whose clock drifted cannot move or reopen it.
 * `now()` is the clock of the transaction start, read before the upsert waits on the row lock. A
 * take that waited can see a window that starts after its clock, and it counts into that window.
 */
function anchoredSql(s: Step, key: string): SQL {
  const L = sql`${s.limit}::float8`;
  const C = sql`${s.cost}::float8`;
  const W = sql`${s.windowMs}::int8`;
  const live = sql`(${DB_NOW} < b.start + ${W})`;
  const fresh = sql`to_timestamp((${DB_NOW} + ${W}) / 1000.0)`;
  return sql`insert into ${buckets} as b (key, count, prev, start, allowed, expires_at)
    values (${key}, case when ${C} <= ${L} then ${C} else 0 end, 0, ${DB_NOW}, ${C} <= ${L}, ${fresh})
    on conflict (key) do update set
      count = case when ${live} then (case when b.count + ${C} <= ${L} then b.count + ${C} else b.count end)
                   else (case when ${C} <= ${L} then ${C} else 0 end) end,
      allowed = case when ${live} then b.count + ${C} <= ${L} else ${C} <= ${L} end,
      start = case when ${live} then b.start else ${DB_NOW} end,
      prev = 0,
      expires_at = case when ${live} then b.expires_at else ${fresh} end
    returning count, prev, start, allowed`;
}

/**
 * The give-back of a passed take. A window loses `cost` only while the row is still in the window
 * that starts at `start`. A token bucket gets its refill and `cost` tokens, up to its capacity.
 */
export function refundSql(s: Step, key: string, start: number, now: number): SQL {
  if (s.algorithm === 'token-bucket') {
    const tok = sql`least(${s.capacity}::float8, b.count + greatest(0, ${now}::int8 - b.start) * ${refillPerMs(s)}::float8 + ${s.cost}::float8)`;
    return sql`update ${buckets} as b set count = ${tok}, start = ${now}::int8 where b.key = ${key} returning b.key`;
  }
  return sql`update ${buckets} as b set count = greatest(b.count - ${s.cost}::float8, 0) where b.key = ${key} and b.start = ${start}::int8 returning b.key`;
}

/**
 * Buckets in table `ratelimit_buckets` (key `ratelimit.buckets`). It needs the `db` provider. Each
 * take is one atomic upsert. Expired rows stay until the sweeper (`ratelimit.sweep`) deletes them.
 */
export class DatabaseRateStoreDriver extends BaseDriver implements RateStoreDriver {
  constructor(private readonly db: Db) {
    super('database', RATE_STORE_SPEC_VERSION, ['fixed-window', 'sliding-window', 'token-bucket', 'list', 'shared', 'anchored', 'refund', 'transaction']);
  }

  /** The store on the transaction `tx`. A take then holds its row lock until `tx` ends. */
  inTransaction(tx: Db): DatabaseRateStoreDriver {
    return new DatabaseRateStoreDriver(tx);
  }

  async refund(key: string, s: Step, start: number, now: number): Promise<boolean> {
    return (await this.rows('refund', refundSql(s, key, start, now))).length > 0;
  }

  async take(key: string, s: Step, now: number): Promise<StepResult> {
    const rows = await this.rows<Row>('take', takeSql(s, key, now));
    const row = rows[0];
    if (row === undefined) throw new LaunchwrightError('ratelimit.store.database', 'The rate store upsert returned no row.', { context: { op: 'take' } });
    return { ok: row.allowed === true, state: stateOf(row) };
  }

  async peek(key: string, _s: Step, now: number): Promise<BucketState | undefined> {
    const rows = await this.rows<Row>('peek', sql`select count, prev, start from ${buckets} where key = ${key} and expires_at > ${new Date(now).toISOString()}::timestamptz`);
    return rows[0] === undefined ? undefined : stateOf(rows[0]);
  }

  async reset(key: string): Promise<void> {
    await this.rows('reset', sql`delete from ${buckets} where key = ${key}`);
  }

  async list(prefix: string, limit: number, now: number): Promise<StoredBucket[]> {
    const rows = await this.rows<Row>(
      'list',
      sql`select key, count, prev, start from ${buckets}
        where key like ${likePrefix(prefix)} escape '\\' and expires_at > ${new Date(now).toISOString()}::timestamptz
        order by key limit ${limit}`,
    );
    return rows.map((r) => ({ key: String(r.key), state: stateOf(r) }));
  }

  /**
   * Deletes the expired rows, at most `batch` per statement, until a statement deletes fewer.
   * Stops between batches when `signal` aborts. Returns the number of deleted rows.
   */
  async sweep(now: number, opts: { batch?: number; signal?: AbortSignal } = {}): Promise<number> {
    const batch = opts.batch ?? 1_000;
    const at = new Date(now).toISOString();
    let total = 0;
    for (;;) {
      if (opts.signal?.aborted === true) return total;
      const rows = await this.rows<{ key: string }>(
        'sweep',
        sql`delete from ${buckets} where key in (select key from ${buckets} where expires_at <= ${at}::timestamptz limit ${batch}) returning key`,
      );
      total += rows.length;
      if (rows.length < batch) return total;
    }
  }

  private async rows<T>(op: string, query: SQL): Promise<T[]> {
    try {
      const res = (await this.db.execute(query)) as unknown as { rows: T[] };
      return res.rows;
    } catch (cause) {
      throw new LaunchwrightError('ratelimit.store.database', `Database rate store ${op} failed (${factsText(cause)}).`, {
        cause,
        context: { op },
      });
    }
  }
}
