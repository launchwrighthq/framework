import { BaseDriver, z } from '@launchwrighthq/kernel';
import { checkBy, checkTtl, decode, encode, integerOf } from '../../services/codec.mts';
import { CACHE_SPEC_VERSION, type CacheDriver } from './contract.mts';

/** Config of the `memory` driver: `cache.drivers.memory`. */
export const memoryConfig = z.strictObject({
  /** The most entries the driver keeps. A set beyond it removes the least recently used entry. */
  maxEntries: z.number().int().positive().default(10_000),
});

interface Entry {
  text: string;
  expiresAt: number | undefined;
}

/** A cache in process memory, with expiry and a least-recently-used cap. One process only. */
export class MemoryCacheDriver extends BaseDriver implements CacheDriver {
  private readonly entries = new Map<string, Entry>();
  private readonly maxEntries: number;

  constructor(
    cfg: Record<string, unknown> = {},
    private readonly now: () => number = Date.now,
  ) {
    super('memory', CACHE_SPEC_VERSION, ['store']);
    this.maxEntries = memoryConfig.parse(cfg).maxEntries;
  }

  /** The number of live and expired entries that the driver holds. */
  get size(): number {
    return this.entries.size;
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const e = this.live(key);
    if (!e) return undefined;
    this.put(key, e);
    return decode<T>(e.text);
  }

  async set(key: string, value: unknown, ttlMs?: number): Promise<void> {
    checkTtl(ttlMs);
    const text = encode(value);
    this.put(key, { text, expiresAt: ttlMs === undefined ? undefined : this.now() + ttlMs });
  }

  async del(key: string): Promise<void> {
    this.entries.delete(key);
  }

  async delPrefix(prefix: string): Promise<void> {
    for (const key of [...this.entries.keys()]) {
      if (key.startsWith(prefix)) this.entries.delete(key);
    }
  }

  async incr(key: string, by = 1, ttlMs?: number): Promise<number | null> {
    checkBy(by);
    checkTtl(ttlMs);
    const e = this.live(key);
    const next = (e ? integerOf(e.text) : 0) + by;
    const expiresAt = e?.expiresAt ?? (ttlMs === undefined ? undefined : this.now() + ttlMs);
    this.put(key, { text: String(next), expiresAt });
    return next;
  }

  /** The entry of `key`, or undefined when it is missing or expired. An expired entry is removed. */
  private live(key: string): Entry | undefined {
    const e = this.entries.get(key);
    if (e?.expiresAt !== undefined && e.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return e;
  }

  /** Stores `e` as the most recently used entry and removes the oldest entries over the cap. */
  private put(key: string, e: Entry): void {
    this.entries.delete(key);
    this.entries.set(key, e);
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries) break;
      this.entries.delete(oldest);
    }
  }
}
