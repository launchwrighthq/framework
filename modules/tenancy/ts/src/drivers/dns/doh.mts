// DNS over HTTPS, JSON form (application/dns-json).
import { BaseDriver, LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import { DNS_SPEC_VERSION, DNS_TYPE_CODES, type DnsLookup, type DnsRecordType, dnsName, recordText } from './contract.mts';

/** The default DoH endpoint. */
export const DOH_URL = 'https://cloudflare-dns.com/dns-query';

const NOERROR = 0;
const NXDOMAIN = 3;

export const dohConfig = z.strictObject({
  /** The DoH JSON endpoint. */
  url: z.url().default(DOH_URL),
  /** The time limit of one lookup. */
  timeoutMs: z.number().int().positive().default(5000),
});

const wire = z.object({
  Status: z.number().int(),
  Answer: z.array(z.object({ name: z.string(), type: z.number().int(), data: z.string() })).optional(),
});

/** A TXT answer comes as quoted strings, maybe split: `"v=a; " "b=c"`. Joins them. */
export function unquoteTxt(data: string): string {
  const parts = data.match(/"((?:[^"\\]|\\.)*)"/g);
  if (!parts) return data;
  return parts.map((p) => p.slice(1, -1).replace(/\\(.)/g, '$1')).join('');
}

/** Reads records through a DoH JSON endpoint with `fetch`. `DnsManager` passes `TENANCY_FETCH`; tests pass their own `fetch`. */
export class DohDnsLookup extends BaseDriver implements DnsLookup {
  private readonly cfg: z.infer<typeof dohConfig>;
  private readonly fetch: typeof fetch;

  constructor(cfg: Record<string, unknown> = {}, deps: { fetch?: typeof fetch } = {}) {
    super('doh', DNS_SPEC_VERSION, []);
    this.cfg = dohConfig.parse(cfg);
    this.fetch = deps.fetch ?? ((input, init) => globalThis.fetch(input, init));
  }

  txt(name: string): Promise<string[]> {
    return this.records(name, 'TXT');
  }

  async records(name: string, type: DnsRecordType): Promise<string[]> {
    const n = dnsName(name);
    const fail = (reason: string, cause?: unknown): LaunchwrightError =>
      new LaunchwrightError('tenancy.dns.lookup', `The ${type} lookup of ${n} through ${new URL(this.cfg.url).origin} failed: ${reason}.`, {
        ...(cause === undefined ? {} : { cause }),
        context: { name: n, type, driver: this.name },
      });
    const url = `${this.cfg.url}?${new URLSearchParams({ name: n, type })}`;
    let body: unknown;
    try {
      const res = await this.fetch(url, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(this.cfg.timeoutMs) });
      if (!res.ok) throw fail(`HTTP ${res.status}`);
      body = await res.json();
    } catch (err) {
      if (err instanceof LaunchwrightError) throw err;
      throw fail(messageOf(err), err);
    }
    const parsed = wire.safeParse(body);
    if (!parsed.success) throw fail('the answer is not DNS JSON', parsed.error);
    if (parsed.data.Status === NXDOMAIN) return [];
    if (parsed.data.Status !== NOERROR) throw fail(`DNS status ${parsed.data.Status}`);
    const code = DNS_TYPE_CODES[type];
    return (parsed.data.Answer ?? []).filter((a) => a.type === code).map((a) => (type === 'TXT' ? unquoteTxt(a.data) : recordText(type, a.data)));
  }
}
