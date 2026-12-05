// Sessions in the `cache` module, under the key prefix `telegram:s:`. With the redis cache driver,
// every process shares them. A cache outage reads as a miss (the cache module's outage rule).
import type { CacheManager } from '@launchwrighthq/cache';
import { BaseDriver, z } from '@launchwrighthq/kernel';
import { checkSessionWrite, SESSION_SPEC_VERSION, type SessionStore } from './contract.mts';

export const cacheSessionConfig = z.strictObject({
  /** The cache driver. Default: the cache module's default. */
  store: z.string().min(1).optional(),
  prefix: z.string().default('telegram:s:'),
});

export class CacheSessionStore extends BaseDriver implements SessionStore {
  private readonly cfg: z.infer<typeof cacheSessionConfig>;

  constructor(
    cfg: Record<string, unknown>,
    private readonly cache: () => CacheManager,
  ) {
    const parsed = cacheSessionConfig.parse(cfg);
    super('cache', SESSION_SPEC_VERSION, ['shared']);
    this.cfg = parsed;
  }

  private driver() {
    return this.cache().driver(this.cfg.store);
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    return (await this.driver().get(this.cfg.prefix + key)) as T | undefined;
  }

  async set(key: string, value: unknown, ttlMs: number): Promise<void> {
    checkSessionWrite(key, value, ttlMs);
    await this.driver().set(this.cfg.prefix + key, value, ttlMs);
  }

  async delete(key: string): Promise<void> {
    await this.driver().del(this.cfg.prefix + key);
  }
}
