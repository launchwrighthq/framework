import type { MonitoringConfig } from '../config.mts';
import type { SecretBook } from './secrets.mts';
import { CADDY_METRICS_PORT, hostPart, sitesOf, type Unit } from './units.mts';

/** The Caddyfile of the bundled Caddy service, relative to the stack folder. */
export const CADDYFILE = 'caddy/Caddyfile';
/** The snippet for the deploy target's own Caddy, when `proxy.mode` is `external`. */
export const CADDY_SNIPPET = 'caddy/monitoring.caddy';

/**
 * The root certificate of the CA of the bundled Caddy, inside its container (volume `caddy-data`).
 * Caddy writes it at its first start. A browser trusts a `tls internal` site after it is installed.
 */
export const CADDY_ROOT_CERT = '/data/caddy/pki/authorities/local/root.crt';

/** True when the bundled Caddy serves the GlitchTip hostname with a certificate of its own CA. */
export function internalTls(cfg: MonitoringConfig): boolean {
  return cfg.glitchtip.enabled && cfg.glitchtip.tls === 'internal' && cfg.proxy.mode === 'bundled';
}

/** The root certificate path that an operator installs, or undefined when no site uses the CA of Caddy. */
export function rootCertificate(cfg: MonitoringConfig): string | undefined {
  return internalTls(cfg) ? CADDY_ROOT_CERT : undefined;
}

/** Ingest routes. A user with `write` or `all` access reaches them. */
const WRITE_PATHS: Partial<Record<string, string>> = {
  victoriametrics: '/api/v1/write /api/v1/import /api/v1/import/* /opentelemetry/*',
  victorialogs: '/insert/*',
};
/** Routes that change or delete stored data. The proxy answers 404. */
const BLOCKED_PATHS: Partial<Record<string, string>> = {
  victoriametrics: '/api/v1/admin/* /snapshot/* /internal/* /debug/*',
  victorialogs: '/delete/* /internal/* /debug/*',
};
/** Services with their own login. The proxy adds no basic auth in front of them. */
const OWN_LOGIN = new Set(['glitchtip', 'grafana']);

/** One Caddy env placeholder per user: the bcrypt hash of the password, from the secrets store. */
type ProxyUser = MonitoringConfig['proxy']['users'][number];
const hashUse = (u: ProxyUser): string => `proxy user ${u.name}: bcrypt password hash`;

/** The compose `environment` of the bundled Caddy: each hash env variable, interpolated from the `.env` file. */
export function caddyEnvironment(cfg: MonitoringConfig, book: SecretBook): Record<string, string> {
  const env: Record<string, string> = {};
  for (const u of cfg.proxy.users) env[book.name(u.passwordHash, hashUse(u))] = book.env(u.passwordHash, hashUse(u));
  return env;
}

function authSnippet(cfg: MonitoringConfig, book: SecretBook, access: 'read' | 'write'): string[] {
  const users = cfg.proxy.users.filter((u) => u.access === access || u.access === 'all');
  if (users.length === 0) return [];
  return [
    `(lw_monitoring_${access}) {`,
    '\tbasic_auth {',
    ...users.map((u) => `\t\t${u.name} {$${book.name(u.passwordHash, hashUse(u))}}`),
    '\t}',
    '}',
    '',
  ];
}

function guarded(cfg: MonitoringConfig, access: 'read' | 'write', upstream: string, indent: string): string[] {
  const has = cfg.proxy.users.some((u) => u.access === access || u.access === 'all');
  if (!has) return [`${indent}respond "no proxy user has ${access} access" 403`];
  return [`${indent}import lw_monitoring_${access}`, `${indent}reverse_proxy ${upstream}`];
}

function site(cfg: MonitoringConfig, u: Unit & { hostname: string }, upstream: string): string[] {
  const lines = [`${u.hostname} {`, '\timport lw_monitoring_hardened', ''];
  if (u.service === 'glitchtip' && internalTls(cfg)) {
    lines.push(`\t# No public issuer reaches this name. Install ${CADDY_ROOT_CERT} of this container in each client.`);
    lines.push('\ttls internal', '');
  }
  if (u.health !== null) {
    lines.push('\t# The health route needs no password and shows no data. lw monitoring status calls it.');
    lines.push('\thandle /health {', `\t\trewrite * ${u.health}`, `\t\treverse_proxy ${upstream}`, '\t}', '');
  }
  if (OWN_LOGIN.has(u.service)) {
    lines.push('\thandle {', `\t\treverse_proxy ${upstream}`, '\t}', '}');
    return lines;
  }
  const blocked = BLOCKED_PATHS[u.service];
  if (blocked) lines.push(`\t@blocked path ${blocked}`, '\thandle @blocked {', '\t\trespond 404', '\t}', '');
  const write = WRITE_PATHS[u.service];
  if (write) lines.push(`\t@write path ${write}`, '\thandle @write {', ...guarded(cfg, 'write', upstream, '\t\t'), '\t}', '');
  lines.push('\thandle {', ...guarded(cfg, 'read', upstream, '\t\t'), '\t}', '}');
  return lines;
}

function sites(cfg: MonitoringConfig, book: SecretBook, upstream: (u: Unit) => string): string[] {
  const lines = [
    '(lw_monitoring_hardened) {',
    '\theader {',
    '\t\tStrict-Transport-Security "max-age=31536000"',
    '\t\tX-Content-Type-Options "nosniff"',
    '\t\tReferrer-Policy "no-referrer"',
    '\t\t-Server',
    '\t}',
    '}',
    '',
    ...authSnippet(cfg, book, 'read'),
    ...authSnippet(cfg, book, 'write'),
  ];
  for (const u of sitesOf(cfg)) lines.push(...site(cfg, u, upstream(u)), '');
  return lines;
}

/**
 * The proxy config, by path. `bundled`: a full Caddyfile with the compose service names as
 * upstreams, plus Caddy's own `/metrics` on the compose network. `external`: a snippet with
 * `bind:port` upstreams, for the deploy target's Caddy to `import`. That Caddy must have each
 * hash env variable set. `none`: no file.
 */
export function renderCaddy(cfg: MonitoringConfig, book: SecretBook): Record<string, string> {
  if (cfg.proxy.mode === 'none') return {};
  const header = [
    '# Generated by lw monitoring render. Do not edit: change the monitoring config.',
    '# Each {$MON_*} placeholder is the bcrypt hash of a proxy user, read from the secrets store at lw monitoring up.',
  ];
  if (cfg.proxy.mode === 'external') {
    const body = sites(cfg, book, (u) => `${hostPart(cfg.bind)}:${u.port}`);
    return { [CADDY_SNIPPET]: [...header, '# Import this file from the Caddyfile of the deploy target.', '', ...body].join('\n').trimEnd() + '\n' };
  }
  const global = cfg.proxy.email !== undefined ? ['{', `\temail ${cfg.proxy.email}`, '}', ''] : [];
  const body = sites(cfg, book, (u) => `${u.service}:${u.port}`);
  const metrics = ['# Caddy metrics for the scrape of VictoriaMetrics, on the compose network only.', `http://:${CADDY_METRICS_PORT} {`, '\tmetrics', '}'];
  return { [CADDYFILE]: [...header, '', ...global, ...body, ...metrics].join('\n') + '\n' };
}
