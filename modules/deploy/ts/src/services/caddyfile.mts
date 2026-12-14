// The Caddy part of a compose target: its settings and the Caddyfile that the settings render.
import { isIP } from 'node:net';
import { z } from '@launchwrighthq/kernel';
import { cloudflareRanges } from './cloudflare-ips.mts';

const NAME = /^[a-z0-9][a-z0-9_-]*$/;

/** One `extra_hosts` entry of a Compose service: `<host name>:<address>`. */
export const extraHostEntry = z.string().regex(/^[^:\s]+:[^\s]+$/, 'must be <host name>:<address>');

/** A certificate that Caddy gets and renews for a host name, and the upstream that the host proxies to, if any. */
export const certificateEntry = z.union([z.string().min(1), z.object({ host: z.string().min(1), proxy: z.string().min(1).optional() })]);

export const caddySettings = z.object({
  image: z.string().min(1).default('caddy:2.10-alpine'),
  /** The ACME account email. */
  email: z.string().min(3).optional(),
  /**
   * Answer only Cloudflare: a peer outside its ranges gets its connection closed, and the
   * client address comes from `Cf-Connecting-Ip` of a Cloudflare peer only.
   */
  cloudflareOnly: z.boolean().default(false),
  /** The ranges of Cloudflare. The deploy service reads them from `cloudflare-ips.json` beside the targets file. */
  cloudflareRanges: cloudflareRanges.optional(),
  /**
   * On-demand TLS: before Caddy gets a certificate for a host that no site names, it asks `ask`
   * (a URL that answers 200 for a host it allows). A catch-all `https://` site then serves those
   * hosts, and proxies to `proxy` (`<service>:<port>`) or answers 404.
   */
  onDemandTls: z.object({ ask: z.url(), proxy: z.string().min(1).optional() }).optional(),
  /** Extra certificate names. Each one is a site that Caddy gets a certificate for, and that proxies to `proxy` or answers 404. */
  certificates: z.array(certificateEntry).default([]),
  /** The networks of the `networks` table that the Caddy container joins. Empty: the default network. */
  networks: z.array(z.string().regex(NAME)).default([]),
  /** `extra_hosts` of the Caddy container, for an upstream that is no Compose service. */
  extraHosts: z.array(extraHostEntry).default([]),
});

/** The part of a service that routing reads. */
export interface RoutedService {
  port?: number | undefined;
  domain?: string | undefined;
  domains: string[];
  paths: string[];
}

/** The settings that `renderCaddyfile` reads. */
export interface CaddySettings {
  services: Record<string, RoutedService>;
  caddy: z.infer<typeof caddySettings>;
}

/** The host names that Caddy serves for a service: `domain`, then `domains`. */
export function hostsOf(svc: Pick<RoutedService, 'domain' | 'domains'>): string[] {
  return [...(svc.domain === undefined ? [] : [svc.domain]), ...svc.domains];
}

/** One service that answers a host. `paths` empty: it answers every path that no other service takes. */
interface Route {
  service: string;
  port: number;
  paths: string[];
}

/** The routes of each host name, in the order of the services. */
function routesByHost(services: Record<string, RoutedService>): Map<string, Route[]> {
  const out = new Map<string, Route[]>();
  for (const [service, svc] of Object.entries(services)) {
    for (const host of hostsOf(svc)) out.set(host, [...(out.get(host) ?? []), { service, port: svc.port as number, paths: svc.paths }]);
  }
  return out;
}

/** The hosts that answer with the same routes share one site: `a.example, b.example { ... }`. */
function sites(services: Record<string, RoutedService>): Array<{ hosts: string[]; routes: Route[] }> {
  const groups = new Map<string, { hosts: string[]; routes: Route[] }>();
  for (const [host, routes] of routesByHost(services)) {
    const key = JSON.stringify(routes);
    const group = groups.get(key) ?? { hosts: [], routes };
    group.hosts.push(host);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** The handlers of a site: a lone service proxies as it is, several split by path (paths first, the catch-all last). */
function handlers(routes: Route[]): string[] {
  const only = routes.length === 1 ? routes[0] : undefined;
  if (only !== undefined && only.paths.length === 0) return [`reverse_proxy ${only.service}:${only.port}`];
  const lines: string[] = [];
  for (const r of routes.filter((x) => x.paths.length > 0)) {
    lines.push(`@${r.service} path ${r.paths.join(' ')}`, `handle @${r.service} {`, `\treverse_proxy ${r.service}:${r.port}`, '}');
  }
  for (const r of routes.filter((x) => x.paths.length === 0)) lines.push('handle {', `\treverse_proxy ${r.service}:${r.port}`, '}');
  return lines;
}

const certificateHost = (e: z.infer<typeof certificateEntry>): { host: string; proxy?: string | undefined } => (typeof e === 'string' ? { host: e } : e);

function upstream(proxy: string | undefined): string {
  return proxy === undefined ? 'respond 404' : `reverse_proxy ${proxy}`;
}

/**
 * The Caddyfile: one site per group of host names with the same routes, proxied over the Compose
 * network. A host with several services splits by path. With `caddy.cloudflareOnly`, each site
 * closes the connection of a peer outside the ranges of Cloudflare before any handler runs, and
 * the client address comes from `Cf-Connecting-Ip` of a Cloudflare peer only. `caddy.onDemandTls`
 * and `caddy.certificates` add the sites of on-demand and named certificates.
 */
export function renderCaddyfile(s: CaddySettings): string {
  const lines: string[] = [];
  const cf = s.caddy.cloudflareOnly && s.caddy.cloudflareRanges ? [...s.caddy.cloudflareRanges.v4, ...s.caddy.cloudflareRanges.v6].join(' ') : null;
  const global: string[] = [];
  if (s.caddy.email) global.push(`\temail ${s.caddy.email}`);
  if (s.caddy.onDemandTls) global.push('\ton_demand_tls {', `\t\task ${s.caddy.onDemandTls.ask}`, '\t}');
  if (cf) global.push('\tservers {', `\t\ttrusted_proxies static ${cf}`, '\t\tclient_ip_headers Cf-Connecting-Ip', '\t}');
  if (global.length > 0) lines.push('{', ...global, '}', '');
  for (const site of sites(s.services)) {
    const body = handlers(site.routes);
    // A route keeps the written order, so the abort runs before the proxy.
    const inner = cf ? ['route {', `\t@not_cloudflare not remote_ip ${cf}`, '\tabort @not_cloudflare', ...body.map((l) => `\t${l}`), '}'] : body;
    lines.push(`${site.hosts.join(', ')} {`, ...inner.map((l) => `\t${l}`), '}', '');
  }
  for (const c of s.caddy.certificates.map(certificateHost)) lines.push(`${c.host} {`, `\t${upstream(c.proxy)}`, '}', '');
  if (s.caddy.onDemandTls) lines.push('https:// {', '\ttls {', '\t\ton_demand', '\t}', `\t${upstream(s.caddy.onDemandTls.proxy)}`, '}', '');
  return lines.join('\n');
}

/** True when a service answers a host name. */
export function servesHost(svc: Pick<RoutedService, 'domain' | 'domains'>): boolean {
  return hostsOf(svc).length > 0;
}

/** The Caddy container has a site to serve: a service with a host, a certificate or on-demand TLS. */
export function hasCaddy(s: CaddySettings): boolean {
  return Object.values(s.services).some(servesHost) || s.caddy.certificates.length > 0 || s.caddy.onDemandTls !== undefined;
}

/** True for an IPv4 address. */
export const isIpv4 = (ip: string): boolean => isIP(ip) === 4;
