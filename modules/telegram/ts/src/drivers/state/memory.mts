// State in one process: a Map with lazy expiry on read, a `maxSize` FIFO eviction on set, and a
// `prune` that sweeps on demand. A `consume` and a `take` are atomic under the single process. NOT
// instance-agnostic: a tap on another replica misses the state, so a multi-replica deployment uses
// the db or redis driver.
import { BaseDriver, z } from '@launchwrighthq/kernel';
import { checkStateWrite, STATE_SPEC_VERSION, type StateOptions, type StateStore } from './contract.mts';

export const memoryStateConfig = z.strictObject({
  maxSize: z.number().int().positive().default(10_000),
});

interface Entry {
  json: string;
  expiresAt?: number;
  uses?: number;
}

export class MemoryStateStore extends BaseDriver implements StateStore {
  protected readonly values = new Map<string, Entry>();
  protected readonly now: () => number;
  private readonly maxSize: number;

  constructor(cfg: Record<string, unknown> = {}, deps: { now?: () => number } = {}, name = 'memory') {
    super(name, STATE_SPEC_VERSION, []);
    const parsed = memoryStateConfig.parse(cfg);
    this.now = deps.now ?? Date.now;
    this.maxSize = parsed.maxSize;
  }

  private live(key: string): Entry | undefined {
    const entry = this.values.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt !== undefined && entry.expiresAt <= this.now()) {
      this.values.delete(key);
      return undefined;
    }
    return entry;
  }

  private sweepExpired(): number {
    let removed = 0;
    const now = this.now();
    for (const [key, entry] of this.values) {
      if (entry.expiresAt !== undefined && entry.expiresAt <= now) {
        this.values.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  private evict(): void {
    while (this.values.size > this.maxSize) {
      const oldest = this.values.keys().next();
      if (oldest.done) break;
      this.values.delete(oldest.value);
    }
  }

  async set(key: string, value: unknown, opts: StateOptions = {}): Promise<void> {
    checkStateWrite(key, value, opts);
    const entry: Entry = { json: JSON.stringify(value) };
    if (opts.ttlMs !== undefined) entry.expiresAt = this.now() + opts.ttlMs;
    if (opts.uses !== undefined) entry.uses = opts.uses;
    this.values.set(key, entry);
    this.evict();
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const entry = this.live(key);
    return entry ? (JSON.parse(entry.json) as T) : undefined;
  }

  async take<T = unknown>(key: string): Promise<T | undefined> {
    const entry = this.live(key);
    if (!entry) return undefined;
    this.values.delete(key);
    return JSON.parse(entry.json) as T;
  }

  async consume(key: string): Promise<boolean> {
    const entry = this.live(key);
    if (!entry) return false;
    if (entry.uses === undefined) return true;
    if (entry.uses <= 0) {
      this.values.delete(key);
      return false;
    }
    entry.uses -= 1;
    if (entry.uses === 0) this.values.delete(key);
    return true;
  }

  async delete(key: string): Promise<void> {
    this.values.delete(key);
  }

  async prune(): Promise<number> {
    return this.sweepExpired();
  }
}
