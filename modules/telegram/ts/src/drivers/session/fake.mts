// The test session store: memory, with the calls recorded.
import { MemorySessionStore } from './memory.mts';

export class FakeSessionStore extends MemorySessionStore {
  readonly calls: Array<{ op: 'get' | 'set' | 'delete'; key: string }> = [];

  constructor(cfg: Record<string, unknown> = {}, deps: { now?: () => number } = {}) {
    super(cfg, deps, 'fake');
  }

  override async get<T = unknown>(key: string): Promise<T | undefined> {
    this.calls.push({ op: 'get', key });
    return super.get<T>(key);
  }

  override async set(key: string, value: unknown, ttlMs: number): Promise<void> {
    this.calls.push({ op: 'set', key });
    return super.set(key, value, ttlMs);
  }

  override async delete(key: string): Promise<void> {
    this.calls.push({ op: 'delete', key });
    return super.delete(key);
  }

  /** The keys that hold a value now. */
  keys(): string[] {
    return [...this.values.keys()];
  }
}
