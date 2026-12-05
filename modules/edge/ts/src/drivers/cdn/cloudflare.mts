import { CloudflareApi } from '../../services/cloudflare-api.mts';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { CDN_SPEC_VERSION, type CdnDriver, type CdnSettings, publicUrl } from './contract.mts';

interface DnsRecordWire {
  id: string;
  type: string;
  name: string;
  content: string;
  proxied?: boolean;
}

/**
 * Cloudflare CDN: a proxied CNAME record from the public host to the origin in the zone
 * (`zoneId`). An unproxied record reads as `proxied: false`, so the plan turns the proxy on.
 */
export class CloudflareCdnDriver extends EdgeBaseDriver<CdnSettings> implements CdnDriver {
  private readonly api: CloudflareApi;
  private readonly ids = new Map<string, string>();

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('cloudflare', 'cdn', CDN_SPEC_VERSION);
    this.api = new CloudflareApi(cfg, deps.fetch, 'cdn');
    this.api.zone();
  }

  async read(s: CdnSettings): Promise<EdgeState> {
    const q = new URLSearchParams({ type: 'CNAME', name: s.host });
    const [rec] = await this.api.call<DnsRecordWire[]>('GET', `/zones/${this.api.zone()}/dns_records?${q}`);
    if (rec === undefined) return {};
    this.ids.set(s.host, rec.id);
    return { [`host ${s.host}`]: rec.proxied === true ? { origin: rec.content } : { origin: rec.content, proxied: false } };
  }

  async apply(s: CdnSettings, changes: readonly EdgeChange[]): Promise<void> {
    for (const c of changes) {
      const host = keyName(c.key, 'host');
      const body = { type: 'CNAME', name: host, content: s.origin, proxied: true, ttl: 1, comment: 'managed by lw edge' };
      const id = this.ids.get(host);
      if (c.action === 'update' && id !== undefined) await this.api.call('PUT', `/zones/${this.api.zone()}/dns_records/${encodeURIComponent(id)}`, body);
      else await this.api.call('POST', `/zones/${this.api.zone()}/dns_records`, body);
    }
  }

  publicUrl(settings: CdnSettings, key: string): string {
    return publicUrl(settings.host, key);
  }
}
