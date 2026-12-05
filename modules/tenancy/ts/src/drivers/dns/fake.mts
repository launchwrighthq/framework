import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { DNS_RECORD_TYPES, DNS_SPEC_VERSION, type DnsLookup, type DnsRecordType, dnsName, recordText } from './contract.mts';

export const fakeConfig = z.strictObject({
  /** TXT values by name. A name that is not here and not in `typed` does not exist. */
  records: z.record(z.string(), z.array(z.string())).default({}),
  /** Records of any type by name, then by type: `{ 'example.test': { MX: ['10 mail.example.test'] } }`. */
  typed: z.record(z.string(), z.partialRecord(z.enum(DNS_RECORD_TYPES), z.array(z.string()))).default({}),
  /** Names whose lookup fails with `tenancy.dns.lookup`. */
  failing: z.array(z.string()).default([]),
});

/** A DNS driver for tests. It reads the records from its config and from `set()`. */
export class FakeDnsLookup extends BaseDriver implements DnsLookup {
  private readonly store = new Map<string, Map<DnsRecordType, string[]>>();
  private readonly failing = new Set<string>();
  /** The names that `txt()` and `records()` were called with, in call order. */
  readonly lookups: string[] = [];

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', DNS_SPEC_VERSION, []);
    const parsed = fakeConfig.parse(cfg);
    for (const [name, values] of Object.entries(parsed.records)) this.set(name, values);
    for (const [name, byType] of Object.entries(parsed.typed)) {
      for (const [type, values] of Object.entries(byType)) this.set(name, values ?? [], type as DnsRecordType);
    }
    for (const name of parsed.failing) this.failing.add(dnsName(name));
  }

  /** Sets the records of one type of a name (TXT by default). An empty list removes them. */
  set(name: string, values: string[], type: DnsRecordType = 'TXT'): void {
    const n = dnsName(name);
    const byType = this.store.get(n) ?? new Map<DnsRecordType, string[]>();
    if (values.length === 0) byType.delete(type);
    else byType.set(type, values.map((v) => (type === 'TXT' ? v : recordText(type, v))));
    if (byType.size === 0) this.store.delete(n);
    else this.store.set(n, byType);
  }

  /** Makes each lookup of `name` fail, or succeed again with `fail = false`. */
  fail(name: string, fail = true): void {
    if (fail) this.failing.add(dnsName(name));
    else this.failing.delete(dnsName(name));
  }

  txt(name: string): Promise<string[]> {
    return this.records(name, 'TXT');
  }

  async records(name: string, type: DnsRecordType): Promise<string[]> {
    const n = dnsName(name);
    this.lookups.push(n);
    if (this.failing.has(n)) {
      throw new LaunchwrightError('tenancy.dns.lookup', `The ${type} lookup of ${n} failed (fake failure).`, { context: { name: n, type, driver: this.name } });
    }
    return [...(this.store.get(n)?.get(type) ?? [])];
  }
}
