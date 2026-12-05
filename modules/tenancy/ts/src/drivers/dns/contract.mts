import type { Driver } from '@launchwrighthq/kernel';

/** The version of the `dns` driver kind's interface. A breaking change bumps it. Version 2 adds `records`. */
export const DNS_SPEC_VERSION = '2';

/** The record types that `records` reads. */
export const DNS_RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT', 'SRV', 'CAA'] as const;
export type DnsRecordType = (typeof DNS_RECORD_TYPES)[number];

/** The numeric code of each record type on the wire. */
export const DNS_TYPE_CODES: Readonly<Record<DnsRecordType, number>> = { A: 1, NS: 2, CNAME: 5, MX: 15, TXT: 16, AAAA: 28, SRV: 33, CAA: 257 };

/**
 * Reads public DNS records for the custom domain check. A driver asks the public internet, not
 * the local resolver, so a cache on the host never hides a new or a removed record.
 */
export interface DnsLookup extends Driver {
  /**
   * The TXT values of `name`. A value that DNS splits into strings comes back joined.
   * Gives `[]` when the name or its TXT record does not exist (NXDOMAIN, or NOERROR with no TXT).
   * Rejects with LaunchwrightError `tenancy.dns.lookup` when the lookup fails (SERVFAIL, a
   * refusal, a network error, a bad answer). A failure is not the same as a missing record.
   */
  txt(name: string): Promise<string[]>;
  /**
   * The records of `type` at `name`, in the text form of `recordText`. `records(name, 'TXT')`
   * equals `txt(name)`. Gives `[]` for a missing name or record, and rejects with
   * `tenancy.dns.lookup` when the lookup fails.
   */
  records(name: string, type: DnsRecordType): Promise<string[]>;
}

/** Lower case, without a trailing dot. Every driver looks up the name in this form. */
export function dnsName(name: string): string {
  return name.trim().toLowerCase().replace(/\.$/, '');
}

/**
 * The text form of one record that every driver gives: a TXT value as it is, a host name in
 * lower case without the trailing dot (`CNAME`, `NS`), and the host name at the end of `MX`
 * (`10 mail.example.com`) and `SRV` (`10 5 443 sip.example.com`) the same way. `A`, `AAAA` and
 * `CAA` keep the text of the answer.
 */
export function recordText(type: DnsRecordType, data: string): string {
  const text = data.trim();
  switch (type) {
    case 'CNAME':
    case 'NS':
      return dnsName(text);
    case 'MX':
    case 'SRV': {
      const parts = text.split(/\s+/);
      const host = parts.pop() ?? '';
      return [...parts, dnsName(host)].join(' ');
    }
    default:
      return text;
  }
}
