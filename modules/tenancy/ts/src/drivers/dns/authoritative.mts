// The records as the zone's own name servers answer them, so a record saved a minute ago is seen
// and no resolver cache holds an old "no such record". The name servers and their addresses come
// from DoH; the question then goes to them over plain DNS. When that fails, the DoH answer counts.
import { BaseDriver, LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import { DNS_SPEC_VERSION, type DnsLookup, type DnsRecordType, dnsName, recordText } from './contract.mts';
import { DOH_URL, DohDnsLookup } from './doh.mts';

/** Asks `servers` (IP addresses) one question over plain DNS. Gives `[]` for a missing name or record. */
export type DirectQuery = (servers: readonly string[], name: string, type: DnsRecordType, timeoutMs: number) => Promise<string[]>;

export const authoritativeConfig = z.strictObject({
  /** The DoH JSON endpoint that finds the name servers and answers when they cannot. */
  url: z.url().default(DOH_URL),
  /** The time limit of one DoH lookup and of one direct question. */
  timeoutMs: z.number().int().positive().default(3000),
  /** At most this many name servers get the question. */
  maxServers: z.number().int().positive().max(8).default(3),
});

/** node:dns codes that mean "no such record", not a failed question. */
const NO_RECORD = new Set(['ENODATA', 'ENOTFOUND']);

/** The direct question through a `node:dns` resolver that asks only `servers`. */
export const nodeDirectQuery: DirectQuery = async (servers, name, type, timeoutMs) => {
  const { promises } = await import('node:dns');
  const resolver = new promises.Resolver({ timeout: timeoutMs, tries: 1 });
  resolver.setServers([...servers]);
  try {
    switch (type) {
      case 'TXT':
        return (await resolver.resolveTxt(name)).map((parts) => parts.join(''));
      case 'A':
        return await resolver.resolve4(name);
      case 'AAAA':
        return await resolver.resolve6(name);
      case 'CNAME':
        return (await resolver.resolveCname(name)).map((n) => recordText('CNAME', n));
      case 'NS':
        return (await resolver.resolveNs(name)).map((n) => recordText('NS', n));
      case 'MX':
        return (await resolver.resolveMx(name)).map((r) => recordText('MX', `${r.priority} ${r.exchange}`));
      case 'SRV':
        return (await resolver.resolveSrv(name)).map((r) => recordText('SRV', `${r.priority} ${r.weight} ${r.port} ${r.name}`));
      case 'CAA':
        return (await resolver.resolveCaa(name)).map((r) => {
          const [tag, value] = Object.entries(r).find(([k]) => k !== 'critical') ?? ['', ''];
          return `${r.critical} ${tag} "${String(value)}"`;
        });
    }
  } catch (err) {
    if (err instanceof Error && NO_RECORD.has(String((err as { code?: unknown }).code))) return [];
    throw err;
  }
};

/** Why the last read of this driver took the DoH answer. */
export interface DnsFallback {
  name: string;
  type: DnsRecordType;
  reason: string;
}

/**
 * Driver `authoritative`: reads each record from the name servers of its zone. It finds the NS
 * of the name, else of each parent, over DoH, and their IPv4 addresses. It asks at most
 * `maxServers` of them over plain DNS. When no name server is found or the question fails, it
 * gives the DoH answer and keeps the reason in `lastFallback`. It rejects with
 * `tenancy.dns.lookup` only when the DoH answer fails too.
 */
export class AuthoritativeDnsLookup extends BaseDriver implements DnsLookup {
  private readonly cfg: z.infer<typeof authoritativeConfig>;
  private readonly doh: DohDnsLookup;
  private readonly direct: DirectQuery;
  /** Why the last read fell back to DoH, or undefined when it reached the name servers. */
  lastFallback: DnsFallback | undefined;

  constructor(cfg: Record<string, unknown> = {}, deps: { fetch?: typeof fetch; direct?: DirectQuery } = {}) {
    super('authoritative', DNS_SPEC_VERSION, []);
    this.cfg = authoritativeConfig.parse(cfg);
    this.doh = new DohDnsLookup({ url: this.cfg.url, timeoutMs: this.cfg.timeoutMs }, deps.fetch === undefined ? {} : { fetch: deps.fetch });
    this.direct = deps.direct ?? nodeDirectQuery;
  }

  txt(name: string): Promise<string[]> {
    return this.records(name, 'TXT');
  }

  async records(name: string, type: DnsRecordType): Promise<string[]> {
    const n = dnsName(name);
    let reason: string;
    try {
      const servers = await this.serverAddresses(n);
      if (servers.length > 0) {
        const answer = await this.direct(servers, n, type, this.cfg.timeoutMs);
        this.lastFallback = undefined;
        return answer;
      }
      reason = 'no name server address';
    } catch (err) {
      reason = err instanceof LaunchwrightError ? err.code : messageOf(err);
    }
    this.lastFallback = { name: n, type, reason };
    return this.doh.records(n, type);
  }

  /** The name servers of the zone that holds `name`: the NS of the name, else of each parent. */
  async nameServers(name: string): Promise<string[]> {
    const labels = dnsName(name).split('.');
    for (let i = 0; i < labels.length - 1; i++) {
      const servers = await this.doh.records(labels.slice(i).join('.'), 'NS');
      if (servers.length > 0) return [...new Set(servers)].sort();
    }
    return [];
  }

  private async serverAddresses(name: string): Promise<string[]> {
    const servers = (await this.nameServers(name)).slice(0, this.cfg.maxServers);
    const addresses = await Promise.all(servers.map((s) => this.doh.records(s, 'A')));
    return [...new Set(addresses.flat())];
  }
}
