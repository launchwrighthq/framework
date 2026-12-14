// The rules of a domain write: the shape of a hostname, the hosts that no partner may claim, the
// cap, and the view of a row that the Domains page and the partner API answer.
import type { DomainKind, DomainSetup, DomainState, DomainTls, DomainVerification } from '../drivers/domains/contract.mts';
import type { DomainRow, PartnerRow } from '../schema.mts';
import { partnerError } from './errors.mts';

/** The most domains of one partner when its terms set none. Every row counts, a failed one too. */
export const DOMAINS_MAX = 5;

/** How long a replica keeps the setup of the provider before it asks again. */
export const DOMAIN_SETUP_TTL_MS = 5 * 60_000;

/** The longest last error that a row keeps. */
export const DOMAIN_ERROR_MAX = 500;

/** The states that the sync job still has work in. */
export const SYNCING_STATES: readonly DomainState[] = ['pending_zone', 'pending_cname', 'pending_cert', 'failed'];

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TOP = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/** The hostname in lower case with no trailing dot: two labels or more, each well formed, and a real top level. Else null. */
export function cleanHostname(input: string): string | null {
  const h = input.trim().toLowerCase().replace(/\.$/, '');
  if (h.length === 0 || h.length > 253 || !/^[a-z0-9.-]+$/.test(h)) return null;
  const labels = h.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l))) return null;
  return TOP.test(labels[labels.length - 1] as string) ? h : null;
}

/** True when `host` is `parent` or a name under it. */
export const atOrUnder = (host: string, parent: string): boolean => parent !== '' && (host === parent || host.endsWith(`.${parent}`));

/** The hostname of a write, or 400 `partners.domain.hostname`. */
export function checkHostname(input: string): string {
  const h = cleanHostname(input);
  if (h === null) throw partnerError(400, 'partners.domain.hostname', 'Give a hostname such as go.example.com.', { hostname: input.slice(0, 253) });
  return h;
}

/** Refuses a hostname at or under a reserved host or a zone of ours: 409 `partners.domain.reserved`. */
export function refuseReserved(hostname: string, reserved: readonly string[]): void {
  const hit = reserved.find((r) => atOrUnder(hostname, r));
  if (hit !== undefined) throw partnerError(409, 'partners.domain.reserved', `${hostname} is a host of the product.`, { hostname });
}

/** The cap of the partner: its terms, else `DOMAINS_MAX`. */
export const domainCap = (partner: Pick<PartnerRow, 'maxDomains'>): number => partner.maxDomains ?? DOMAINS_MAX;

/** One domain as the Domains page and the partner API show it. */
export interface DomainView {
  id: string;
  hostname: string;
  kind: DomainKind;
  state: DomainState;
  verification: DomainVerification;
  tls: DomainTls;
  /** The name that the CNAME of a partner hostname points at. Null for a zone. */
  cnameTarget: string | null;
  /** The name servers of a pending zone. */
  nameServers: string[];
  lastError: string | null;
  /** The links that use the domain, deleted links left out. */
  liveLinks: number;
  /** False while a link uses the domain. */
  removable: boolean;
  addedAt: string;
  checkedAt: string | null;
  liveAt: string | null;
}

/** The Domains page: the rows of the partner, the cap and the provider setup. */
export interface DomainsPage extends DomainSetup {
  rows: DomainView[];
  used: number;
  max: number;
}

export function domainView(row: DomainRow, liveLinks: number, setup: DomainSetup | null): DomainView {
  const kind = row.kind as DomainKind;
  return {
    id: row.id,
    hostname: row.hostname,
    kind,
    state: row.state as DomainState,
    verification: row.verification as DomainVerification,
    tls: row.tls as DomainTls,
    cnameTarget: kind === 'cname' ? (setup?.cnameTarget ?? null) : null,
    nameServers: row.nameServers,
    lastError: row.lastError,
    liveLinks,
    removable: liveLinks === 0,
    addedAt: row.createdAt.toISOString(),
    checkedAt: row.checkedAt?.toISOString() ?? null,
    liveAt: row.liveAt?.toISOString() ?? null,
  };
}
