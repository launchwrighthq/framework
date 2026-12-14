// Cloudflare: a partner hostname is a custom hostname of our zone (Cloudflare for SaaS) with a DV
// certificate over HTTP; a zone of ours is a zone of the account with a proxied AAAA record. Each
// domain gets a zone-level Workers route to the Worker of the links. A route, never a Workers
// Custom Domain, because a Worker deploy replaces the Custom Domain set of the Worker. Every call
// reads the API envelope `{ success, errors, result }`; an error names the path and the
// Cloudflare codes, never the token.
import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type ProviderFetch, providerRequest } from '@launchwrighthq/kernel/fetch';
import {
  DOMAINS_SPEC_VERSION,
  type DomainReading,
  type DomainRefs,
  type DomainsDriver,
  type DomainSetup,
  type DomainSubject,
  type DomainTls,
  type DomainVerification,
  domainsError,
  noZones,
} from './contract.mts';

export const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';

/** The address of a proxied record when a Worker answers every request (RFC 6666 discard prefix). */
export const WORKER_ONLY_AAAA = '100::';

/** The certificate authority reads its HTTP token under this path, so no Worker may answer it. */
export const CHALLENGE_PATH = '/.well-known/acme-challenge/*';

export const cloudflareDomainsConfig = z.strictObject({
  /** A token with Zone Edit, DNS Edit, SSL and Certificates Edit and Workers Routes Edit. */
  apiToken: z.string().min(1),
  /** The zone of Cloudflare for SaaS: each partner hostname becomes a custom hostname of it. */
  zoneId: z.string().min(1),
  /** The account of the zones of ours. Unset: the driver holds no zone domains. */
  accountId: z.string().min(1).optional(),
  /** The Worker that answers every domain. */
  workerScript: z.string().min(1),
  apiBase: z.url().default(CLOUDFLARE_API),
  timeoutMs: z.number().int().positive().default(15_000),
});
export type CloudflareDomainsConfig = z.infer<typeof cloudflareDomainsConfig>;

const hostnameWire = z.looseObject({
  id: z.string(),
  hostname: z.string(),
  status: z.string(),
  ssl: z.looseObject({ status: z.string().optional(), validation_errors: z.array(z.looseObject({ message: z.string() })).optional() }).optional(),
  verification_errors: z.array(z.string()).optional(),
});
type HostnameWire = z.infer<typeof hostnameWire>;
const zoneWire = z.looseObject({ id: z.string(), status: z.string(), name_servers: z.array(z.string()).optional() });
type ZoneWire = z.infer<typeof zoneWire>;
const routeWire = z.looseObject({ id: z.string(), pattern: z.string(), script: z.string().nullish() });
const recordWire = z.looseObject({ id: z.string(), type: z.string(), content: z.string() });
const idWire = z.looseObject({ id: z.string() });
const fallbackWire = z.looseObject({ origin: z.string().optional(), status: z.string().optional() });

/** The statuses from 400 to 599: the driver reads the Cloudflare error envelope itself. */
const ERROR_STATUSES: readonly number[] = Array.from({ length: 200 }, (_, i) => 400 + i);

const enc = encodeURIComponent;

/** The TLS state of a Cloudflare `ssl.status`. */
function tlsOf(status: string | undefined): DomainTls {
  if (status === undefined) return 'none';
  if (status === 'active') return 'active';
  return /fail|timed_out|expired|deleted/.test(status) ? 'failed' : 'pending';
}

/** The verification of a custom hostname `status`. */
function verificationOf(status: string): DomainVerification {
  if (status === 'active') return 'active';
  return /blocked|moved|deleted/.test(status) ? 'failed' : 'pending';
}

/** The reading of a custom hostname: live when both statuses are active. */
function hostnameReading(h: HostnameWire, refs: DomainRefs): DomainReading {
  const verification = verificationOf(h.status);
  const tls = tlsOf(h.ssl?.status);
  const state = verification === 'active' ? (tls === 'active' ? 'live' : 'pending_cert') : 'pending_cname';
  const errors = [...(h.verification_errors ?? []), ...(h.ssl?.validation_errors ?? []).map((e) => e.message)];
  return { state, verification, tls, nameServers: [], refs, error: state === 'live' ? null : (errors[0] ?? null) };
}

export class CloudflareDomainsDriver extends BaseDriver implements DomainsDriver {
  private readonly cfg: CloudflareDomainsConfig;
  private readonly fetchFn: ProviderFetch<string>;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: ProviderFetch<string> } = {}) {
    const parsed = cloudflareDomainsConfig.parse(cfg);
    super('cloudflare', DOMAINS_SPEC_VERSION, parsed.accountId !== undefined ? ['zone'] : []);
    this.cfg = parsed;
    this.fetchFn = deps.fetch ?? (globalThis.fetch as ProviderFetch<string>);
  }

  async setup(): Promise<DomainSetup> {
    const found = await this.call('GET', `/zones/${enc(this.cfg.zoneId)}/custom_hostnames/fallback_origin`, fallbackWire, undefined, true);
    if (found?.origin === undefined) return { enabled: false, cnameTarget: null, reason: 'no_fallback_origin' };
    const active = found.status === 'active';
    return { enabled: active, cnameTarget: found.origin, reason: active ? null : 'fallback_pending' };
  }

  advance(domain: DomainSubject): Promise<DomainReading> {
    return domain.kind === 'zone' ? this.advanceZone(domain) : this.advanceHostname(domain);
  }

  async release(domain: DomainSubject): Promise<void> {
    const { refs } = domain;
    const zone = domain.kind === 'zone' ? refs.zoneId : this.cfg.zoneId;
    if (zone === undefined) return;
    if (refs.hostnameId !== undefined) await this.call('DELETE', `/zones/${enc(zone)}/custom_hostnames/${enc(refs.hostnameId)}`, idWire, undefined, true);
    for (const id of [refs.routeId, refs.challengeRouteId]) {
      if (id !== undefined) await this.call('DELETE', `/zones/${enc(zone)}/workers/routes/${enc(id)}`, idWire, undefined, true);
    }
    if (refs.recordId !== undefined) await this.releaseRecord(zone, refs.recordId);
  }

  /** The custom hostname, made once or adopted by its name, and its two routes. */
  private async advanceHostname(domain: DomainSubject): Promise<DomainReading> {
    const zone = enc(this.cfg.zoneId);
    let seen: HostnameWire;
    if (domain.refs.hostnameId !== undefined) {
      const got = await this.call('GET', `/zones/${zone}/custom_hostnames/${enc(domain.refs.hostnameId)}`, hostnameWire, undefined, true);
      if (got === undefined) throw domainsError('cloudflare', `the zone no longer holds the custom hostname ${domain.hostname}`, { hostname: domain.hostname });
      seen = got;
    } else {
      const listed = await this.call('GET', `/zones/${zone}/custom_hostnames?${new URLSearchParams({ hostname: domain.hostname })}`, z.array(hostnameWire));
      seen =
        listed?.find((h) => h.hostname === domain.hostname) ??
        (await this.need('POST', `/zones/${zone}/custom_hostnames`, hostnameWire, { hostname: domain.hostname, ssl: { method: 'http', type: 'dv' } }));
    }
    const refs = await this.routes(this.cfg.zoneId, domain, { hostnameId: seen.id }, true);
    return hostnameReading(seen, refs);
  }

  /** The zone, made once or adopted by its name; once active, its AAAA record and its route. */
  private async advanceZone(domain: DomainSubject): Promise<DomainReading> {
    const account = this.cfg.accountId;
    if (account === undefined) throw noZones('cloudflare');
    let zone: ZoneWire;
    if (domain.refs.zoneId !== undefined) {
      zone = await this.need('GET', `/zones/${enc(domain.refs.zoneId)}`, zoneWire);
    } else {
      const listed = await this.call('GET', `/zones?${new URLSearchParams({ name: domain.hostname, 'account.id': account })}`, z.array(zoneWire));
      zone = listed?.[0] ?? (await this.need('POST', '/zones', zoneWire, { name: domain.hostname, account: { id: account }, type: 'full' }));
    }
    if (zone.status !== 'active') {
      return { state: 'pending_zone', verification: 'pending', tls: 'none', nameServers: zone.name_servers ?? [], refs: { ...domain.refs, zoneId: zone.id }, error: null };
    }
    const recordId = domain.refs.recordId ?? (await this.record(zone.id, domain.hostname));
    const refs = await this.routes(zone.id, domain, { zoneId: zone.id, recordId }, false);
    return { state: 'live', verification: 'active', tls: 'active', nameServers: [], refs, error: null };
  }

  /** The id of the AAAA record of `hostname`, found or made. */
  private async record(zoneId: string, hostname: string): Promise<string> {
    const q = new URLSearchParams({ name: hostname, type: 'AAAA' });
    const found = await this.call('GET', `/zones/${enc(zoneId)}/dns_records?${q}`, z.array(recordWire));
    if (found?.[0] !== undefined) return found[0].id;
    const body = { type: 'AAAA', name: hostname, content: WORKER_ONLY_AAAA, proxied: true, ttl: 1 };
    return (await this.need('POST', `/zones/${enc(zoneId)}/dns_records`, idWire, body)).id;
  }

  /** Only the record of the driver goes: a zone may hold a record that it adopted from its owner. */
  private async releaseRecord(zoneId: string, recordId: string): Promise<void> {
    const record = await this.call('GET', `/zones/${enc(zoneId)}/dns_records/${enc(recordId)}`, recordWire, undefined, true);
    if (record?.type === 'AAAA' && record.content === WORKER_ONLY_AAAA) {
      await this.call('DELETE', `/zones/${enc(zoneId)}/dns_records/${enc(recordId)}`, idWire, undefined, true);
    }
  }

  /** The route of the Worker and, for a custom hostname, the free challenge route: found by pattern or made. */
  private async routes(zoneId: string, domain: DomainSubject, made: Record<string, string>, challenge: boolean): Promise<DomainRefs> {
    const refs = { ...domain.refs, ...made };
    if (refs.routeId !== undefined && (!challenge || refs.challengeRouteId !== undefined)) return refs;
    const path = `/zones/${enc(zoneId)}/workers/routes`;
    const listed = (await this.call('GET', path, z.array(routeWire))) ?? [];
    const bind = async (pattern: string, script: string | null): Promise<string> => {
      const found = listed.find((r) => r.pattern === pattern);
      if (found === undefined) return (await this.need('POST', path, idWire, script === null ? { pattern } : { pattern, script })).id;
      if ((found.script ?? null) !== script) throw domainsError('cloudflare', `the route ${pattern} runs ${found.script ?? 'no Worker'}`, { pattern });
      return found.id;
    };
    const routeId = refs.routeId ?? (await bind(`${domain.hostname}/*`, this.cfg.workerScript));
    if (!challenge) return { ...refs, routeId };
    return { ...refs, routeId, challengeRouteId: refs.challengeRouteId ?? (await bind(`${domain.hostname}${CHALLENGE_PATH}`, null)) };
  }

  private async need<T>(method: string, path: string, schema: z.ZodType<T>, json?: unknown): Promise<T> {
    const out = await this.call(method, path, schema, json);
    if (out === undefined) throw domainsError('cloudflare', `${method} ${path.split('?')[0]} answered no result`);
    return out;
  }

  /** One call. `missingOk`: a 404 gives undefined. */
  private async call<T>(method: string, path: string, schema: z.ZodType<T>, json?: unknown, missingOk = false): Promise<T | undefined> {
    const shown = path.split('?')[0] as string;
    const res = await providerRequest(this.fetchFn, {
      area: 'partners.domains.cloudflare',
      supplier: 'Cloudflare',
      req: { method, url: `${this.cfg.apiBase}${path}`, headers: { authorization: `Bearer ${this.cfg.apiToken}` }, ...(json !== undefined ? { json } : {}) },
      what: `${method} ${shown}`,
      allow: ERROR_STATUSES,
      timeoutMs: this.cfg.timeoutMs,
    });
    if (missingOk && res.status === 404) return undefined;
    const env = (typeof res.body === 'object' && res.body !== null ? res.body : {}) as { success?: boolean; errors?: Array<{ code?: number; message?: string }>; result?: unknown };
    if (res.status >= 400 || env.success === false) {
      const errors = Array.isArray(env.errors) ? env.errors : [];
      const detail = errors.map((e) => `${e.code ?? '?'} ${e.message ?? ''}`.trim()).join('; ') || 'no error detail';
      throw domainsError('cloudflare', `${method} ${shown} answered ${res.status}: ${detail}`, { status: res.status, codes: errors.map((e) => e.code ?? 0) });
    }
    const parsed = schema.safeParse(env.result);
    if (!parsed.success) throw domainsError('cloudflare', `${method} ${shown} answered a result that is not readable`, {}, parsed.error);
    return parsed.data;
  }
}
