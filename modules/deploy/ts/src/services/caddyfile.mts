// The Caddy part of a compose target: its settings and the Caddyfile that the settings render.
import { isIP } from 'node:net';
import { z } from '@launchwrighthq/kernel';
import { accessLogLines, effectiveSite, hasDirectives, ON_DEMAND_SITE, proxyLines, type SiteDirectives, siteBodyLines, siteSettings } from './caddy-site.mts';
import { cloudflareRanges } from './cloudflare-ips.mts';
import { networkJoin, runtimeShape } from './compose-runtime.mts';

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
  /**
   * The networks of the `networks` table that the Caddy container joins: a list of names, or a table
   * from a name to `{ gwPriority }`. Empty: the default network.
   */
  networks: z.union([z.array(z.string().regex(NAME)), z.record(z.string().regex(NAME), networkJoin)]).default([]),
  /** `extra_hosts` of the Caddy container, for an upstream that is no Compose service. */
  extraHosts: z.array(extraHostEntry).default([]),
  /** `false`: Caddy speaks HTTP/1.1 and HTTP/2 only (`protocols h1 h2`) and publishes no `443/udp`. */
  http3: z.boolean().default(true),
  ...runtimeShape,
  ...siteSettings.shape,
});

/** The names of the networks that the Caddy container joins. */
export function caddyNetworkNames(c: Pick<z.infer<typeof caddySettings>, 'networks'>): string[] {
  return Array.isArray(c.networks) ? c.networks : Object.keys(c.networks);
}

/** The part of a service that routing reads. */
export interface RoutedService {
  port?: number | undefined;
  domain?: string | undefined;
  domains: string[];
  paths: string[];
  /** Paths of a host that differ from `paths`, by host name. An empty list: every path. */
  hostPaths: Record<string, string[]>;
}

/** The paths that a service answers on `host`: its entry in `hostPaths`, else `paths`. */
export function pathsOn(svc: Pick<RoutedService, 'paths' | 'hostPaths'>, host: string): string[] {
  return svc.hostPaths[host] ?? svc.paths;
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
    for (const host of hostsOf(svc)) out.set(host, [...(out.get(host) ?? []), { service, port: svc.port as number, paths: pathsOn(svc, host) }]);
  }
  return out;
}

/** The hosts that answer with the same routes and directives share one site: `a.example, b.example { ... }`. */
function sites(s: CaddySettings): Array<{ hosts: string[]; routes: Route[]; directives: SiteDirectives }> {
  const groups = new Map<string, { hosts: string[]; routes: Route[]; directives: SiteDirectives }>();
  for (const [host, routes] of routesByHost(s.services)) {
    const directives = effectiveSite(s.caddy, host);
    const key = JSON.stringify([routes, directives]);
    const group = groups.get(key) ?? { hosts: [], routes, directives };
    group.hosts.push(host);
    groups.set(key, group);
  }
  return [...groups.values()];
}

const tab = (lines: string[]): string[] => lines.map((l) => `\t${l}`);

/** The handlers of a site: a lone service proxies as it is, several split by path (paths first, the catch-all last). */
function handlers(routes: Route[], d: SiteDirectives): string[] {
  const only = routes.length === 1 ? routes[0] : undefined;
  if (only !== undefined && only.paths.length === 0) return proxyLines(`${only.service}:${only.port}`, d);
  const lines: string[] = [];
  for (const r of routes.filter((x) => x.paths.length > 0)) {
    lines.push(`@${r.service} path ${r.paths.join(' ')}`, `handle @${r.service} {`, ...tab(proxyLines(`${r.service}:${r.port}`, d)), '}');
  }
  for (const r of routes.filter((x) => x.paths.length === 0)) lines.push('handle {', ...tab(proxyLines(`${r.service}:${r.port}`, d)), '}');
  return lines;
}

const certificateHost = (e: z.infer<typeof certificateEntry>): { host: string; proxy?: string | undefined } => (typeof e === 'string' ? { host: e } : e);

function upstream(proxy: string | undefined, d: SiteDirectives): string[] {
  return proxy === undefined ? ['respond 404'] : proxyLines(proxy, d);
}

/**
 * One site block. `before` holds the directives that stay outside the `route` (`tls`). With `lock`
 * lines or site directives, the body goes in a `route`, which keeps the written order: the lock
 * and the answers run before the handlers, and Caddy does not sort them.
 */
function siteBlock(hosts: string, before: string[], lock: string[], d: SiteDirectives, body: string[]): string[] {
  const ordered = [...lock, ...siteBodyLines(d), ...body];
  const inner = lock.length > 0 || hasDirectives(d) ? ['route {', ...tab(ordered), '}'] : body;
  return [`${hosts} {`, ...tab([...before, ...accessLogLines(d), ...inner]), '}', ''];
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
  const servers = [...(s.caddy.http3 ? [] : ['protocols h1 h2']), ...(cf ? [`trusted_proxies static ${cf}`, 'client_ip_headers Cf-Connecting-Ip'] : [])];
  if (servers.length > 0) global.push('\tservers {', ...servers.map((l) => `\t\t${l}`), '\t}');
  if (global.length > 0) lines.push('{', ...global, '}', '');
  // A route keeps the written order, so the abort runs before the proxy.
  const lock = cf ? [`@not_cloudflare not remote_ip ${cf}`, 'abort @not_cloudflare'] : [];
  for (const site of sites(s)) lines.push(...siteBlock(site.hosts.join(', '), [], lock, site.directives, handlers(site.routes, site.directives)));
  for (const c of s.caddy.certificates.map(certificateHost)) {
    const d = effectiveSite(s.caddy, c.host);
    lines.push(...siteBlock(c.host, [], [], d, upstream(c.proxy, d)));
  }
  if (s.caddy.onDemandTls) {
    const d = effectiveSite(s.caddy, ON_DEMAND_SITE);
    lines.push(...siteBlock(ON_DEMAND_SITE, ['tls {', '\ton_demand', '}'], [], d, upstream(s.caddy.onDemandTls.proxy, d)));
  }
  return lines.join('\n');
}

/** The site keys that `caddy.sites` may name: each service host, each certificate host and the on-demand site. */
export function siteKeys(s: CaddySettings): string[] {
  return [...new Set([...Object.values(s.services).flatMap(hostsOf), ...s.caddy.certificates.map((c) => certificateHost(c).host), ...(s.caddy.onDemandTls ? [ON_DEMAND_SITE] : [])])];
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
