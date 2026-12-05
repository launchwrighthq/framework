import { EdgeBaseDriver, type EdgeDeps, keyName, missingKey } from '../../services/driver.mts';
import { FastlyApi } from '../../services/fastly-api.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { KV_SPEC_VERSION, type KvDriver, type KvPutOptions, type KvSettings } from './contract.mts';

interface StoreList {
  data: Array<{ id: string; name: string }>;
}

/**
 * Fastly KV Store. `read` and `apply` find and create the store by name; the value calls use the
 * store of the config key `storeId`.
 */
export class FastlyKvDriver extends EdgeBaseDriver<KvSettings> implements KvDriver {
  private readonly api: FastlyApi;
  private readonly storeId: string | undefined;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('fastly', 'kv', KV_SPEC_VERSION);
    this.api = new FastlyApi(cfg, deps.fetch, 'kv');
    this.storeId = typeof cfg.storeId === 'string' && cfg.storeId !== '' ? cfg.storeId : undefined;
  }

  private keyPath(key: string): string {
    if (this.storeId === undefined) throw missingKey('fastly', 'kv', 'storeId');
    return `/resources/stores/kv/${encodeURIComponent(this.storeId)}/keys/${encodeURIComponent(key)}`;
  }

  async read(s: KvSettings): Promise<EdgeState> {
    const q = new URLSearchParams({ name: s.namespace });
    const list = await this.api.call<StoreList>('GET', `/resources/stores/kv?${q}`);
    return list.data.some((store) => store.name === s.namespace) ? { [`namespace ${s.namespace}`]: 'present' } : {};
  }

  async apply(_s: KvSettings, changes: readonly EdgeChange[]): Promise<void> {
    for (const c of changes) await this.api.call('POST', '/resources/stores/kv', { json: { name: keyName(c.key, 'namespace') } });
  }

  async get(key: string): Promise<string | null> {
    const value = await this.api.call<string | undefined>('GET', this.keyPath(key), { text: true, allow: [404] });
    return value ?? null;
  }

  async put(key: string, value: string, opts: KvPutOptions = {}): Promise<void> {
    await this.api.call('PUT', this.keyPath(key), {
      raw: value,
      contentType: 'application/octet-stream',
      ...(opts.ttl !== undefined ? { headers: { time_to_live_sec: String(opts.ttl) } } : {}),
    });
  }

  async delete(key: string): Promise<void> {
    await this.api.call('DELETE', `${this.keyPath(key)}?force=true`);
  }
}
