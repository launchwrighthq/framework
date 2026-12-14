// The driver kind `partners.domains`: the edge provider behind a domain of a partner link. A `zone`
// domain is a zone of ours with a proxied record and a Worker route. A `cname` domain is the
// hostname of a partner that points a CNAME at our zone and gets a certificate there. The domain
// service keeps the row; a driver moves one domain one step and gives back the ids it made.
import { type Driver, LaunchwrightError } from '@launchwrighthq/kernel';

/** The version of the `partners.domains` driver interface. A breaking change bumps it. */
export const DOMAINS_SPEC_VERSION = '1';

/** `zone`: the driver can hold a zone of ours. Without it, `advance` of a zone domain rejects. */
export const DOMAINS_CAPABILITIES = ['zone'] as const;

export const DOMAIN_KINDS = ['zone', 'cname'] as const;
export type DomainKind = (typeof DOMAIN_KINDS)[number];

/**
 * The states of a domain. A zone walks `pending_zone` to `live`; a CNAME walks `pending_cname`,
 * then `pending_cert` once the provider sees the record, then `live`. A provider failure is
 * `failed` until a later step succeeds.
 */
export const DOMAIN_STATES = ['pending_zone', 'pending_cname', 'pending_cert', 'live', 'failed'] as const;
export type DomainState = (typeof DOMAIN_STATES)[number];

/** Whether the provider sees the domain as ours: the zone is active, or the CNAME resolves to us. */
export const DOMAIN_VERIFICATIONS = ['pending', 'active', 'failed'] as const;
export type DomainVerification = (typeof DOMAIN_VERIFICATIONS)[number];

export const DOMAIN_TLS_STATES = ['none', 'pending', 'active', 'failed'] as const;
export type DomainTls = (typeof DOMAIN_TLS_STATES)[number];

/** The provider ids that a driver made or adopted for one domain. The service stores them and gives them back. */
export type DomainRefs = Readonly<Record<string, string>>;

/** One domain as a driver sees it. */
export interface DomainSubject {
  hostname: string;
  kind: DomainKind;
  refs: DomainRefs;
}

/** What one step found. `error` is the provider's reason that the domain still waits, or null. */
export interface DomainReading {
  state: Exclude<DomainState, 'failed'>;
  verification: DomainVerification;
  tls: DomainTls;
  /** The name servers of a pending zone, for the registrar. Empty for a CNAME. */
  nameServers: string[];
  refs: DomainRefs;
  error: string | null;
}

/** Whether partners may add their own hostnames, and the name that their CNAME points at. */
export interface DomainSetup {
  enabled: boolean;
  cnameTarget: string | null;
  /** Why `enabled` is false, such as `fallback_pending`. Null when enabled. */
  reason: string | null;
}

export interface DomainsDriver extends Driver {
  setup(): Promise<DomainSetup>;
  /**
   * Moves one domain one step: makes what is missing, adopting what the provider holds already,
   * then reads the provider. Safe to run twice. Rejects with a `partners.domains.` code when the
   * provider refuses or does not answer; the message never holds a credential.
   */
  advance(domain: DomainSubject): Promise<DomainReading>;
  /** Removes what the driver made for the domain. A thing already gone is no error. */
  release(domain: DomainSubject): Promise<void>;
}

/** The refusal of a provider. `driver` names the driver, `reason` says what failed. */
export function domainsError(driver: string, reason: string, context: Record<string, unknown> = {}, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('partners.domains.provider', `${driver}: ${reason}`, { context: { driver, ...context }, ...(cause !== undefined ? { cause } : {}) });
}

/** The error of a zone domain on a driver without the `zone` capability. */
export function noZones(driver: string): LaunchwrightError {
  return new LaunchwrightError('partners.domains.unsupported', `domains driver "${driver}" holds no zones of ours.`, { context: { driver } });
}
