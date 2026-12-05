import type { Db } from '@launchwrighthq/db';
import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { sql } from 'drizzle-orm';
import { cacheEntries } from '../../schema.mts';
import { checkBy, checkTtl, decode, encode } from '../../services/codec.mts';
import { CACHE_SPEC_VERSION, type CacheDriver } from './contract.mts';

/** Config of the `database` driver: `cache.drivers.database`. */
export const databaseConfig = z.strictObject({
  /** The tenant column of every row this driver writes. The empty string is the shared space. */
  tenant: z.string().default(''),
  /** The most rows that one delete statement of the sweeper removes. */
  sweepBatch: z.number().int().positive().default(1_000),
  /** The cron (UTC) of job `cache.sweep`. The default is every 5 minutes. */
  sweepCron: z.string().min(1).default('*/5 * * * *'),
  /** Python only: the Postgres URL and the table name. TS reads `DB` and the table map. */
  url: z.string().min(1).optional(),
  table: z.string().min(1).optional(),
});
export type DatabaseCacheConfig = z.infer<typeof databaseConfig>;

/** Postgres error codes of a value that incr cannot read as an integer: bad text, out of range. */
const NOT_AN_INTEGER = new Set(['22P02', '22003']);

/** The SQLSTATE of a database error, also when Drizzle wraps it. */
function sqlStateOf(err: unknown): string | undefined {
  for (let e: unknown = err, depth = 0; e && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}

/** Escapes the LIKE wildcards `%` and `_` and the escape character `\`. */
function likePrefix(prefix: string): string {
  return `${prefix.replace(/[\\%_]/g, '\\$&')}%`;
}

type Rows<T> = { rows: T[] };

/**
 * A cache in table `cache_entries` of the project database. Every process on
 * the database shares the values. The database clock decides expiry. An expired row is a miss
 * until the sweeper (job `cache.sweep`) deletes it. `incr` is one atomic upsert.
 */
export class DatabaseCacheDriver extends BaseDriver implements CacheDriver {
  readonly config: DatabaseCacheConfig;

  constructor(
    cfg: Record<string, unknown>,
    private readonly db: Db,
  ) {
    super('database', CACHE_SPEC_VERSION, ['store', 'shared']);
    this.config = databaseConfig.parse(cfg);
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const res = (await this.db.execute(sql`
      select value::text as value from ${cacheEntries}
      where tenant = ${this.config.tenant} and key = ${key} and (expires_at is null or expires_at > now())`)) as unknown as Rows<{ value: string }>;
    const row = res.rows[0];
    return row === undefined ? undefined : decode<T>(row.value);
  }

  async set(key: string, value: unknown, ttlMs?: number): Promise<void> {
    checkTtl(ttlMs);
    const text = encode(value);
    await this.db.execute(sql`
      insert into ${cacheEntries} (tenant, key, value, expires_at)
      values (${this.config.tenant}, ${key}, ${text}::jsonb, now() + ${ttlMs ?? null}::bigint * interval '1 millisecond')
      on conflict (tenant, key) do update set value = excluded.value, expires_at = excluded.expires_at`);
  }

  async del(key: string): Promise<void> {
    await this.db.execute(sql`delete from ${cacheEntries} where tenant = ${this.config.tenant} and key = ${key}`);
  }

  async delPrefix(prefix: string): Promise<void> {
    await this.db.execute(sql`delete from ${cacheEntries} where tenant = ${this.config.tenant} and key like ${likePrefix(prefix)} escape '\\'`);
  }

  /**
   * One `INSERT ... ON CONFLICT DO UPDATE`, so parallel calls never lose a step. An expired row counts
   * as missing: it starts again at `by` with the new TTL. A live row keeps its expiry, or takes the
   * TTL when it has none.
   */
  async incr(key: string, by = 1, ttlMs?: number): Promise<number | null> {
    checkBy(by);
    checkTtl(ttlMs);
    const expired = sql`${cacheEntries}.expires_at is not null and ${cacheEntries}.expires_at <= now()`;
    let res: Rows<{ value: string }>;
    try {
      res = (await this.db.execute(sql`
        insert into ${cacheEntries} (tenant, key, value, expires_at)
        values (${this.config.tenant}, ${key}, to_jsonb(${by}::bigint), now() + ${ttlMs ?? null}::bigint * interval '1 millisecond')
        on conflict (tenant, key) do update set
          value = case when ${expired} then excluded.value
                  else to_jsonb((${cacheEntries}.value #>> '{}')::bigint + ${by}::bigint) end,
          expires_at = case when ${expired} then excluded.expires_at
                  else coalesce(${cacheEntries}.expires_at, excluded.expires_at) end
        returning value #>> '{}' as value`)) as unknown as Rows<{ value: string }>;
    } catch (cause) {
      const state = sqlStateOf(cause);
      if (state !== undefined && NOT_AN_INTEGER.has(state)) {
        throw new LaunchwrightError('cache.command', `incr found a value that is not an integer (SQLSTATE ${state}).`, { cause });
      }
      throw cause;
    }
    const text = res.rows[0]?.value;
    if (text === undefined) throw new LaunchwrightError('cache.command', 'incr returned no row.');
    return Number(text);
  }
}
