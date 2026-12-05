import {
  type Container,
  type DriverFactory,
  jsonLogger,
  LaunchwrightError,
  LOGGER,
  Manager,
  type ManagerConfig,
  messageOf,
} from '@launchwrighthq/kernel';
import { DB } from '@launchwrighthq/db';
import type { CacheDriver } from '../drivers/cache/contract.mts';
import { DatabaseCacheDriver } from '../drivers/cache/database.mts';
import { FakeCacheDriver } from '../drivers/cache/fake.mts';
import { MemoryCacheDriver } from '../drivers/cache/memory.mts';
import { NoneCacheDriver } from '../drivers/cache/none.mts';
import { RedisCacheDriver } from '../drivers/cache/redis.mts';
import { GuardedCacheDriver } from './guard.mts';

export interface CacheManagerConfig extends ManagerConfig {
  /** The shortest time between two outage warnings of one driver. Default 60,000 ms. */
  warnIntervalMs?: number;
}

/**
 * The cache manager. `driver()` returns a guarded driver: an outage gives a miss and a throttled
 * warning, never an error. The get, set, del, delPrefix, incr and wrap methods use the default driver.
 */
export class CacheManager extends Manager<CacheDriver> {
  protected readonly kind = 'cache';
  protected readonly drivers: Record<string, DriverFactory<CacheDriver>> = {
    redis: (cfg) => new RedisCacheDriver(cfg),
    memory: (cfg) => new MemoryCacheDriver(cfg),
    none: () => new NoneCacheDriver(),
    fake: () => new FakeCacheDriver(),
    database: (cfg, c) => {
      if (!c.has(DB)) {
        throw new LaunchwrightError('cache.database.db', 'The database cache driver needs the db module: add dbProvider to the app.', {
          context: { key: 'db' },
        });
      }
      return new DatabaseCacheDriver(cfg, c.get(DB));
    },
  };

  private readonly guards = new Map<string, GuardedCacheDriver>();
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(
    config: CacheManagerConfig,
    container: Container,
    private readonly opts: { now?: () => number } = {},
  ) {
    super(config, container);
  }

  /** The guarded driver of `name`, or of the default driver. */
  override driver(name?: string): CacheDriver {
    const n = name ?? this.config.default;
    const raw = super.driver(n);
    const known = this.guards.get(n);
    if (known?.inner === raw) return known;
    const log = this.container.has(LOGGER) ? this.container.get(LOGGER) : jsonLogger();
    const warnIntervalMs = (this.config as CacheManagerConfig).warnIntervalMs;
    const guarded = new GuardedCacheDriver(raw, {
      log,
      ...(warnIntervalMs === undefined ? {} : { warnIntervalMs }),
      ...(this.opts.now ? { now: this.opts.now } : {}),
    });
    this.guards.set(n, guarded);
    return guarded;
  }

  get<T = unknown>(key: string): Promise<T | undefined> {
    return this.driver().get<T>(key);
  }

  set(key: string, value: unknown, ttlMs?: number): Promise<void> {
    return this.driver().set(key, value, ttlMs);
  }

  del(key: string): Promise<void> {
    return this.driver().del(key);
  }

  delPrefix(prefix: string): Promise<void> {
    return this.driver().delPrefix(prefix);
  }

  incr(key: string, by?: number, ttlMs?: number): Promise<number | null> {
    return this.driver().incr(key, by, ttlMs);
  }

  /**
   * The cached value of `key`. On a miss, runs `fn`, stores its result for `ttlMs` and returns it.
   * Concurrent calls for one key in this process share one run of `fn` (single flight).
   * An error of `fn` reaches every waiting caller and is not cached. An undefined result is not cached.
   * On an outage, `fn` runs and its result comes back without an error.
   */
  wrap<T>(key: string, ttlMs: number, fn: () => T | Promise<T>): Promise<T> {
    const d = this.driver();
    const id = `${this.config.default}\u0000${key}`;
    const running = this.inflight.get(id);
    if (running) return running as Promise<T>;
    const p = (async () => {
      const hit = await d.get<T>(key);
      if (hit !== undefined) return hit;
      const value = await fn();
      if (value !== undefined) await d.set(key, value, ttlMs);
      return value;
    })();
    this.inflight.set(id, p);
    const clear = (): void => {
      if (this.inflight.get(id) === p) this.inflight.delete(id);
    };
    p.then(clear, clear);
    return p;
  }

  /** Closes every driver that this manager built. */
  async close(): Promise<void> {
    const errors: unknown[] = [];
    for (const g of this.guards.values()) {
      try {
        await g.close();
      } catch (err) {
        errors.push(err);
      }
    }
    this.guards.clear();
    if (errors.length > 0) {
      throw new LaunchwrightError('cache.close', `Cannot close the cache drivers: ${errors.map(messageOf).join('; ')}`, {
        cause: errors.length === 1 ? errors[0] : new AggregateError(errors),
      });
    }
  }
}
