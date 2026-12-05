import { z } from '@launchwrighthq/kernel';
import type { EdgeDriver } from '../../services/driver.mts';
import type { EdgeState } from '../../services/state.mts';

/** The version of the `dns` driver interface. A breaking change bumps it. */
export const DNS_SPEC_VERSION = '1';

export const DNS_TYPES = ['A', 'AAAA', 'CNAME', 'TXT', 'MX'] as const;
export type DnsType = (typeof DNS_TYPES)[number];

export const dnsRecord = z.strictObject({
  type: z.enum(DNS_TYPES),
  /** The full record name, for example `www.example.com`. */
  name: z.string().min(1),
  content: z.string().min(1),
  /** Seconds. Default 300. */
  ttl: z.number().int().min(60).max(86_400).default(300),
  /** MX only. */
  priority: z.number().int().min(0).max(65_535).optional(),
});
export type DnsRecord = z.infer<typeof dnsRecord>;

/**
 * `[dns]` settings: the records that must exist. One record per type and name: a second value of
 * the same type and name (a second MX) is not supported in this version.
 */
export const dnsSettings = z
  .strictObject({ records: z.array(dnsRecord).min(1) })
  .refine((s) => new Set(s.records.map((r) => `${r.type} ${r.name}`)).size === s.records.length, {
    message: 'two records have the same type and name',
    path: ['records'],
  });
export type DnsSettings = z.infer<typeof dnsSettings>;

/** The neutral value of a record. */
export function dnsValue(r: Pick<DnsRecord, 'content' | 'ttl' | 'priority'>): { content: string; ttl: number; priority?: number } {
  return { content: r.content, ttl: r.ttl, ...(r.priority !== undefined ? { priority: r.priority } : {}) };
}

/** One key per record: `record <TYPE> <name>`. */
export function dnsState(s: DnsSettings): EdgeState {
  return Object.fromEntries(s.records.map((r) => [`record ${r.type} ${r.name}`, dnsValue(r)]));
}

/** Primary DNS records of a zone. The zone is the `zoneId` of the driver config. */
export type DnsDriver = EdgeDriver<DnsSettings>;
