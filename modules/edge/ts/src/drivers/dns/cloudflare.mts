import { CloudflareApi } from '../../services/cloudflare-api.mts';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { DNS_SPEC_VERSION, type DnsDriver, type DnsSettings, dnsValue } from './contract.mts';

interface DnsRecordWire {
  id: string;
  type: string;
  name: string;
  content: string;
  ttl: number;
  priority?: number;
}

/** Cloudflare DNS records of the zone (`zoneId`). Every record that this driver writes is DNS only. */
export class CloudflareDnsDriver extends EdgeBaseDriver<DnsSettings> implements DnsDriver {
  private readonly api: CloudflareApi;
  private readonly ids = new Map<string, string>();

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('cloudflare', 'dns', DNS_SPEC_VERSION);
    this.api = new CloudflareApi(cfg, deps.fetch, 'dns');
    this.api.zone();
  }

  async read(s: DnsSettings): Promise<EdgeState> {
    const out: EdgeState = {};
    for (const r of s.records) {
      const q = new URLSearchParams({ type: r.type, name: r.name });
      const [rec] = await this.api.call<DnsRecordWire[]>('GET', `/zones/${this.api.zone()}/dns_records?${q}`);
      if (rec === undefined) continue;
      this.ids.set(`${r.type} ${r.name}`, rec.id);
      out[`record ${r.type} ${r.name}`] = dnsValue({ content: rec.content, ttl: rec.ttl, ...(r.type === 'MX' ? { priority: rec.priority } : {}) });
    }
    return out;
  }

  async apply(s: DnsSettings, changes: readonly EdgeChange[]): Promise<void> {
    for (const c of changes) {
      const name = keyName(c.key, 'record');
      const r = s.records.find((x) => `${x.type} ${x.name}` === name);
      if (r === undefined) continue;
      const body = { type: r.type, name: r.name, content: r.content, ttl: r.ttl, proxied: false, ...(r.priority !== undefined ? { priority: r.priority } : {}) };
      const id = this.ids.get(name);
      if (c.action === 'update' && id !== undefined) await this.api.call('PUT', `/zones/${this.api.zone()}/dns_records/${encodeURIComponent(id)}`, body);
      else await this.api.call('POST', `/zones/${this.api.zone()}/dns_records`, body);
    }
  }
}
