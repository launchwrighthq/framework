import { BaseDriver, LaunchwrightError } from '@launchwrighthq/kernel';
import { CACHE_SPEC_VERSION, type CacheDriver } from './contract.mts';
import { MemoryCacheDriver } from './memory.mts';

/** One call that the fake driver received. */
export interface FakeCacheCall {
  op: 'get' | 'set' | 'del' | 'delPrefix' | 'incr';
  key: string;
}

/**
 * A cache for tests. It keeps values in memory, records each call in `calls`,
 * and throws `cache.unavailable` on every call while `down` is true, as a cache outage does.
 */
export class FakeCacheDriver extends BaseDriver implements CacheDriver {
  readonly calls: FakeCacheCall[] = [];
  /** While true, every call throws LaunchwrightError('cache.unavailable'). */
  down = false;
  private readonly store: MemoryCacheDriver;

  constructor(opts: { now?: () => number; maxEntries?: number } = {}) {
    super('fake', CACHE_SPEC_VERSION, ['store']);
    this.store = new MemoryCacheDriver(opts.maxEntries === undefined ? {} : { maxEntries: opts.maxEntries }, opts.now);
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    this.record('get', key);
    return this.store.get<T>(key);
  }

  async set(key: string, value: unknown, ttlMs?: number): Promise<void> {
    this.record('set', key);
    await this.store.set(key, value, ttlMs);
  }

  async del(key: string): Promise<void> {
    this.record('del', key);
    await this.store.del(key);
  }

  async delPrefix(prefix: string): Promise<void> {
    this.record('delPrefix', prefix);
    await this.store.delPrefix(prefix);
  }

  async incr(key: string, by?: number, ttlMs?: number): Promise<number | null> {
    this.record('incr', key);
    return this.store.incr(key, by, ttlMs);
  }

  private record(op: FakeCacheCall['op'], key: string): void {
    this.calls.push({ op, key });
    if (this.down) {
      throw new LaunchwrightError('cache.unavailable', `The fake cache is down (${op}).`, { context: { driver: 'fake', op } });
    }
  }
}
