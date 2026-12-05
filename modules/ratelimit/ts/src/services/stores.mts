import { CACHE } from '@launchwrighthq/cache';
import { DB } from '@launchwrighthq/db';
import { type DriverFactory, LaunchwrightError, Manager, z } from '@launchwrighthq/kernel';
import { CacheRateStoreDriver } from '../drivers/store/cache.mts';
import type { RateStoreDriver } from '../drivers/store/contract.mts';
import { DatabaseRateStoreDriver } from '../drivers/store/database.mts';
import { FakeRateStoreDriver } from '../drivers/store/fake.mts';
import { MemoryRateStoreDriver } from '../drivers/store/memory.mts';
import { RedisRateStoreDriver } from '../drivers/store/redis.mts';

/** Config of the `cache` store: `ratelimit.drivers.cache`. `driver` names a cache driver; default: the default one. */
export const cacheStoreConfig = z.object({ driver: z.string().min(1).optional() });

/** A module binding that the store needs, or a clear error. */
function need<T>(has: boolean, get: () => T, what: string): T {
  if (!has) throw new LaunchwrightError('ratelimit.store.dependency', `The ${what} store needs the ${what === 'database' ? 'db' : 'cache'} provider.`, { context: { store: what } });
  return get();
}

/** The rate stores (driver kind `store`). `ratelimit.store` names the default; a policy can name another. */
export class RateStoreManager extends Manager<RateStoreDriver> {
  protected readonly kind = 'ratelimit';
  protected readonly drivers: Record<string, DriverFactory<RateStoreDriver>> = {
    memory: () => new MemoryRateStoreDriver(),
    fake: () => new FakeRateStoreDriver(),
    redis: (cfg) => new RedisRateStoreDriver(cfg),
    database: (_cfg, c) => new DatabaseRateStoreDriver(need(c.has(DB), () => c.get(DB), 'database')),
    cache: (cfg, c) => {
      const { driver } = cacheStoreConfig.parse(cfg);
      return new CacheRateStoreDriver(need(c.has(CACHE), () => c.get(CACHE).driver(driver), 'cache'));
    },
  };

  private readonly opened = new Map<string, RateStoreDriver>();

  /** The name of the default store. */
  get defaultName(): string {
    return this.config.default;
  }

  override driver(name?: string): RateStoreDriver {
    const d = super.driver(name);
    this.opened.set(name ?? this.config.default, d);
    return d;
  }

  /** The stores of `names` that have `sweep`, each one once. */
  swept(names: readonly string[]): RateStoreDriver[] {
    return [...new Set(names)].map((n) => this.driver(n)).filter((d) => d.sweep !== undefined);
  }

  /** Closes every store that this manager built. */
  async close(): Promise<void> {
    const errors: unknown[] = [];
    for (const d of this.opened.values()) {
      try {
        await d.close?.();
      } catch (err) {
        errors.push(err);
      }
    }
    this.opened.clear();
    if (errors.length > 0) {
      throw new LaunchwrightError('ratelimit.close', 'Cannot close the rate stores.', { cause: errors.length === 1 ? errors[0] : new AggregateError(errors) });
    }
  }
}
