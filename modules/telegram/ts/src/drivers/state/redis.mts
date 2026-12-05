// State in the `cache` module, under the key prefix `telegram:st:`. With the Redis cache driver
// every process shares the state, and the key carries a native expiry, so the module adds no Redis
// dependency. `consume` spends a use atomically with the cache `incr` on a separate counter key. A
// `take` is a read then a delete; for a strict single-use take under a concurrent race, the db
// driver deletes and returns in one statement.
import type { CacheManager } from '@launchwrighthq/cache';
import { BaseDriver, z } from '@launchwrighthq/kernel';
import { checkStateWrite, STATE_SPEC_VERSION, type StateOptions, type StateStore } from './contract.mts';

export const redisStateConfig = z.strictObject({
  /** The cache driver. Default: the cache module's default. */
  store: z.string().min(1).optional(),
  prefix: z.string().default('telegram:st:'),
});

interface Entry {
  value: unknown;
  expiresAt?: number;
  /** A use counter lives under the `uses:` key. */
  limited?: boolean;
}

export class RedisStateStore extends BaseDriver implements StateStore {
  private readonly cfg: z.infer<typeof redisStateConfig>;
  private readonly now: () => number;

  constructor(
    cfg: Record<string, unknown>,
    private readonly cache: () => CacheManager,
    deps: { now?: () => number } = {},
  ) {
    const parsed = redisStateConfig.parse(cfg);
    super('redis', STATE_SPEC_VERSION, ['shared']);
    this.cfg = parsed;
    this.now = deps.now ?? Date.now;
  }

  private driver() {
    return this.cache().driver(this.cfg.store);
  }

  private k(key: string): string {
    return this.cfg.prefix + key;
  }

  private u(key: string): string {
    return `${this.cfg.prefix}uses:${key}`;
  }

  private ttlOf(expiresAt: number | undefined): number | undefined {
    return expiresAt === undefined ? undefined : Math.max(1, expiresAt - this.now());
  }

  private async read(key: string): Promise<Entry | undefined> {
    const entry = (await this.driver().get(this.k(key))) as Entry | undefined;
    if (!entry) return undefined;
    if (entry.expiresAt !== undefined && entry.expiresAt <= this.now()) {
      await this.delete(key);
      return undefined;
    }
    return entry;
  }

  async set(key: string, value: unknown, opts: StateOptions = {}): Promise<void> {
    checkStateWrite(key, value, opts);
    const expiresAt = opts.ttlMs !== undefined ? this.now() + opts.ttlMs : undefined;
    const ttl = this.ttlOf(expiresAt);
    const entry: Entry = { value, ...(expiresAt !== undefined ? { expiresAt } : {}), ...(opts.uses !== undefined ? { limited: true } : {}) };
    await this.driver().set(this.k(key), entry, ttl);
    if (opts.uses !== undefined) await this.driver().set(this.u(key), opts.uses, ttl);
    else await this.driver().del(this.u(key));
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const entry = await this.read(key);
    return entry ? (entry.value as T) : undefined;
  }

  async take<T = unknown>(key: string): Promise<T | undefined> {
    const entry = await this.read(key);
    if (!entry) return undefined;
    await this.delete(key);
    return entry.value as T;
  }

  async consume(key: string): Promise<boolean> {
    const entry = await this.read(key);
    if (!entry) return false;
    if (!entry.limited) return true;
    const left = await this.driver().incr(this.u(key), -1);
    if (left === null || left < 0) {
      await this.delete(key);
      return false;
    }
    if (left === 0) await this.delete(key);
    return true;
  }

  async delete(key: string): Promise<void> {
    await this.driver().del(this.k(key));
    await this.driver().del(this.u(key));
  }

  async prune(): Promise<number> {
    return 0;
  }
}
