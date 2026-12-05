import { FakeStateDriver } from '../../services/fake.mts';
import type { KvDriver, KvPutOptions, KvSettings } from './contract.mts';

/** The `kv` fake: values in a map. The TTL is kept but never ends a value. */
export class FakeKvDriver extends FakeStateDriver<KvSettings> implements KvDriver {
  readonly values = new Map<string, { value: string; ttl?: number }>();

  constructor(_cfg: Record<string, unknown> = {}) {
    super('kv');
  }

  async get(key: string): Promise<string | null> {
    return this.values.get(key)?.value ?? null;
  }

  async put(key: string, value: string, opts: KvPutOptions = {}): Promise<void> {
    this.values.set(key, { value, ...(opts.ttl !== undefined ? { ttl: opts.ttl } : {}) });
  }

  async delete(key: string): Promise<void> {
    this.values.delete(key);
  }
}
