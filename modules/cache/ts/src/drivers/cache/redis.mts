import { BaseDriver, LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import { Redis, ReplyError } from 'ioredis';
import { checkBy, checkTtl, decode, encode } from '../../services/codec.mts';
import { CACHE_SPEC_VERSION, type CacheDriver } from './contract.mts';

/** Config of the `redis` driver: `cache.drivers.redis`. */
export const redisConfig = z.strictObject({
  /** The connection URL, for example `redis://127.0.0.1:6379/0`. Required. */
  url: z.string().min(1),
  /** A prefix for every key, so that apps can share one Redis. */
  prefix: z.string().default(''),
  /** A command that takes longer fails, and the cache serves a miss. */
  commandTimeoutMs: z.number().int().positive().default(500),
  connectTimeoutMs: z.number().int().positive().default(2_000),
});

const SCAN_COUNT = 500;

/**
 * A SCAN MATCH pattern for the keys that start with `prefix`: the text before the first glob
 * character, then `*`. It matches a superset, so the caller keeps only the keys that start with `prefix`.
 * This needs no backslash escapes, which some Redis-compatible servers and mocks parse differently.
 */
function prefixPattern(prefix: string): string {
  return `${prefix.split(/[\\*?[\]]/, 1)[0] ?? ''}*`;
}

/**
 * A cache in Redis through ioredis 5. Values are JSON strings, so Python reads the same keys.
 * The client connects at the first command, fails a command after `commandTimeoutMs`,
 * and reconnects in the background after an outage.
 */
export class RedisCacheDriver extends BaseDriver implements CacheDriver {
  readonly client: Redis;
  private readonly prefix: string;
  /** The last connection error that the client reported, for health checks. */
  lastError: Error | undefined;

  /** `client` replaces the client that the driver builds from `url`, for example in tests. */
  constructor(cfg: Record<string, unknown>, client?: Redis) {
    super('redis', CACHE_SPEC_VERSION, ['store', 'shared']);
    const c = redisConfig.parse(cfg);
    this.prefix = c.prefix;
    this.client =
      client ??
      new Redis(c.url, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        commandTimeout: c.commandTimeoutMs,
        connectTimeout: c.connectTimeoutMs,
        retryStrategy: (times) => Math.min(times * 200, 2_000),
      });
    this.client.on('error', (err: Error) => {
      this.lastError = err;
    });
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const text = await this.run('get', () => this.client.get(this.prefix + key));
    return text === null ? undefined : decode<T>(text);
  }

  async set(key: string, value: unknown, ttlMs?: number): Promise<void> {
    checkTtl(ttlMs);
    const text = encode(value);
    const k = this.prefix + key;
    await this.run('set', () => (ttlMs === undefined ? this.client.set(k, text) : this.client.set(k, text, 'PX', ttlMs)));
  }

  async del(key: string): Promise<void> {
    await this.run('del', () => this.client.del(this.prefix + key));
  }

  async delPrefix(prefix: string): Promise<void> {
    const full = this.prefix + prefix;
    const pattern = prefixPattern(full);
    await this.run('delPrefix', async () => {
      let cursor = '0';
      do {
        const [next, found] = await this.client.scan(cursor, 'MATCH', pattern, 'COUNT', SCAN_COUNT);
        const keys = found.filter((k) => k.startsWith(full));
        if (keys.length > 0) await this.client.del(...keys);
        cursor = next;
      } while (cursor !== '0');
    });
  }

  async incr(key: string, by = 1, ttlMs?: number): Promise<number | null> {
    checkBy(by);
    checkTtl(ttlMs);
    const k = this.prefix + key;
    return this.run('incr', async () => {
      // `PEXPIRE NX` runs in the same MULTI, so a counter never exists without its window. NX sets
      // the expiry only when the key has none, so a later call does not move the window.
      const tx = this.client.multi().incrby(k, by);
      const replies = await (ttlMs === undefined ? tx : tx.pexpire(k, ttlMs, 'NX')).exec();
      if (!replies) throw new LaunchwrightError('cache.command', 'The redis transaction was aborted.');
      for (const [err] of replies) if (err) throw err;
      return Number(replies[0]?.[1]);
    });
  }

  /** Closes the connection at once. A cache needs no graceful QUIT. */
  async close(): Promise<void> {
    this.client.disconnect();
  }

  /** Runs one command. A Redis reply error becomes `cache.command`; any other error is `cache.unavailable`. */
  private async run<T>(op: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof LaunchwrightError) throw err;
      const code = err instanceof ReplyError ? 'cache.command' : 'cache.unavailable';
      throw new LaunchwrightError(code, `redis ${op} failed: ${messageOf(err)}`, { cause: err, context: { driver: 'redis', op } });
    }
  }
}
