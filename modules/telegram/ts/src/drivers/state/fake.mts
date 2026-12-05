// The test state store: memory, with the calls recorded and no sweeper, so a test clock drives
// expiry.
import type { StateOptions } from './contract.mts';
import { MemoryStateStore } from './memory.mts';

export class FakeStateStore extends MemoryStateStore {
  readonly calls: Array<{ op: 'set' | 'get' | 'take' | 'consume' | 'delete' | 'prune'; key: string }> = [];

  constructor(cfg: Record<string, unknown> = {}, deps: { now?: () => number } = {}) {
    super({ sweepMs: 0, ...cfg }, deps, 'fake');
  }

  override async set(key: string, value: unknown, opts?: StateOptions): Promise<void> {
    this.calls.push({ op: 'set', key });
    return super.set(key, value, opts);
  }

  override async get<T = unknown>(key: string): Promise<T | undefined> {
    this.calls.push({ op: 'get', key });
    return super.get<T>(key);
  }

  override async take<T = unknown>(key: string): Promise<T | undefined> {
    this.calls.push({ op: 'take', key });
    return super.take<T>(key);
  }

  override async consume(key: string): Promise<boolean> {
    this.calls.push({ op: 'consume', key });
    return super.consume(key);
  }

  override async delete(key: string): Promise<void> {
    this.calls.push({ op: 'delete', key });
    return super.delete(key);
  }

  override async prune(): Promise<number> {
    this.calls.push({ op: 'prune', key: '' });
    return super.prune();
  }

  /** The keys that hold a value now. */
  keys(): string[] {
    return [...this.values.keys()];
  }
}
