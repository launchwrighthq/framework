import { BunnyApi } from '../../services/bunny-api.mts';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { DNS_SPEC_VERSION, type DnsDriver, type DnsSettings, type DnsType, dnsValue } from './contract.mts';

/** The record type numbers of the Bunny DNS API (`DnsRecordTypes`). */
const TYPE_NUMBER: Record<DnsType, number> = { A: 0, AAAA: 1, CNAME: 2, TXT: 3, MX: 4 };

interface DnsZone {
  Id: number;
  Domain: string;
  Records?: Array<{ Id: number; Type: number; Name: string; Value: string; Ttl: number; Priority?: number }> | null;
}

/**
 * Bunny DNS records of the zone `dnsZoneId`. Bunny names a record relative to the zone (`www`, and
 * an empty name for the apex); the desired state uses full names.
 */
export class BunnyDnsDriver extends EdgeBaseDriver<DnsSettings> implements DnsDriver {
  private readonly api: BunnyApi;
  private zone: DnsZone | undefined;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('bunny', 'dns', DNS_SPEC_VERSION);
    this.api = new BunnyApi(cfg, deps.fetch, 'dns');
    this.api.apiKey();
    this.api.need('dnsZoneId');
  }

  private zonePath(): string {
    return `/dnszone/${encodeURIComponent(this.api.need('dnsZoneId'))}`;
  }

  /** The name of a record relative to the zone domain. */
  private relative(name: string, domain: string): string {
    const n = name.toLowerCase().replace(/\.$/, '');
    const d = domain.toLowerCase();
    if (n === d) return '';
    return n.endsWith(`.${d}`) ? n.slice(0, -(d.length + 1)) : n;
  }

  async read(s: DnsSettings): Promise<EdgeState> {
    const zone = await this.api.call<DnsZone>('GET', this.zonePath());
    this.zone = zone;
    const out: EdgeState = {};
    for (const r of s.records) {
      const rec = (zone.Records ?? []).find((x) => x.Type === TYPE_NUMBER[r.type] && x.Name.toLowerCase() === this.relative(r.name, zone.Domain));
      if (rec === undefined) continue;
      out[`record ${r.type} ${r.name}`] = dnsValue({ content: rec.Value, ttl: rec.Ttl, ...(r.type === 'MX' ? { priority: rec.Priority } : {}) });
    }
    return out;
  }

  async apply(s: DnsSettings, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    const zone = this.zone ?? (await this.api.call<DnsZone>('GET', this.zonePath()));
    for (const c of changes) {
      const r = s.records.find((x) => `${x.type} ${x.name}` === keyName(c.key, 'record'));
      if (r === undefined) continue;
      const name = this.relative(r.name, zone.Domain);
      const body = { Type: TYPE_NUMBER[r.type], Name: name, Value: r.content, Ttl: r.ttl, ...(r.priority !== undefined ? { Priority: r.priority } : {}) };
      const rec = (zone.Records ?? []).find((x) => x.Type === TYPE_NUMBER[r.type] && x.Name.toLowerCase() === name);
      if (c.action === 'update' && rec !== undefined) await this.api.call('POST', `${this.zonePath()}/records/${rec.Id}`, { Id: rec.Id, ...body });
      else await this.api.call('PUT', `${this.zonePath()}/records`, body);
    }
    this.zone = undefined;
  }
}
