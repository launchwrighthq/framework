import { LaunchwrightError } from '@launchwrighthq/kernel';
import { CloudflareApi } from '../../services/cloudflare-api.mts';
import { EdgeBaseDriver, type EdgeDeps, keyName, missingKey } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { KV_SPEC_VERSION, type KvDriver, type KvPutOptions, type KvSettings } from './contract.mts';

interface NamespaceWire {
  id: string;
  title: string;
}

/**
 * Workers KV. The desired state is the namespace by title. The value calls use the namespace of the
 * config key `namespaceId`.
 */
export class CloudflareKvDriver extends EdgeBaseDriver<KvSettings> implements KvDriver {
  private readonly api: CloudflareApi;
  private readonly namespaceId: string | undefined;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('cloudflare', 'kv', KV_SPEC_VERSION);
    this.api = new CloudflareApi(cfg, deps.fetch, 'kv');
    this.api.account();
    this.namespaceId = typeof cfg.namespaceId === 'string' && cfg.namespaceId !== '' ? cfg.namespaceId : undefined;
  }

  private base(): string {
    return `/accounts/${this.api.account()}/storage/kv/namespaces`;
  }

  private values(key: string): string {
    if (this.namespaceId === undefined) throw missingKey('cloudflare', 'kv', 'namespaceId');
    return `${this.base()}/${encodeURIComponent(this.namespaceId)}/values/${encodeURIComponent(key)}`;
  }

  async read(s: KvSettings): Promise<EdgeState> {
    const list = await this.api.call<NamespaceWire[]>('GET', `${this.base()}?per_page=100`);
    return list.some((n) => n.title === s.namespace) ? { [`namespace ${s.namespace}`]: 'present' } : {};
  }

  async apply(_s: KvSettings, changes: readonly EdgeChange[]): Promise<void> {
    for (const c of changes) await this.api.call('POST', this.base(), { title: keyName(c.key, 'namespace') });
  }

  async get(key: string): Promise<string | null> {
    const path = this.values(key);
    const res = await this.api.send('GET', path);
    if (res.status === 404) {
      await res.body?.cancel();
      return null;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new LaunchwrightError('edge.cloudflare.request', `Cloudflare GET ${path} returned ${res.status}`, {
        context: { method: 'GET', path, status: res.status },
      });
    }
    return res.text();
  }

  async put(key: string, value: string, opts: KvPutOptions = {}): Promise<void> {
    const q = opts.ttl !== undefined ? `?expiration_ttl=${Math.max(60, Math.floor(opts.ttl))}` : '';
    await this.api.call('PUT', `${this.values(key)}${q}`, undefined, { raw: value, contentType: 'text/plain' });
  }

  async delete(key: string): Promise<void> {
    await this.api.call('DELETE', this.values(key));
  }
}
