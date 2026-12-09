import type { MonitoringConfig } from '../config.mts';

/** A config section that runs as one or more compose services. */
export type Component = 'victoriametrics' | 'vmalert' | 'alertmanager' | 'victorialogs' | 'glitchtip' | 'grafana' | 'blackbox' | 'proxy';

/** One compose service of the stack. */
export interface Unit {
  /** The compose service name. It is also the host name on the compose network. */
  service: string;
  component: Component;
  /** The port the service listens on inside the compose network. */
  port: number;
  /** The HTTP health route, or null for a service without one (Postgres, Valkey). */
  health: string | null;
  /** The route VictoriaMetrics scrapes, or null for a service it does not scrape. */
  metrics: string | null;
  /** The public name the proxy serves for this service. */
  hostname?: string | undefined;
  /** The origin of the service on a private network (`glitchtip.url`). No proxy serves it. */
  url?: string | undefined;
  /** True when compose publishes the port on `bind`. */
  published: boolean;
}

/** The Caddy listener on the compose network that serves Caddy's own `/metrics`. */
export const CADDY_METRICS_PORT = 9180;

/** The services the config runs, in a fixed order. */
export function unitsOf(cfg: MonitoringConfig): Unit[] {
  const out: Unit[] = [];
  const add = (u: Omit<Unit, 'published' | 'metrics'> & { metrics?: string | null; published?: boolean }) => {
    const unit: Unit = { metrics: '/metrics', published: true, ...u };
    if (unit.hostname === undefined) delete unit.hostname;
    if (unit.url === undefined) delete unit.url;
    out.push(unit);
  };
  const vm = cfg.victoriametrics;
  if (vm.enabled) add({ service: 'victoriametrics', component: 'victoriametrics', port: 8428, health: '/health', hostname: vm.hostname });
  if (cfg.vmalert.enabled) {
    add({ service: 'vmalert', component: 'vmalert', port: 8880, health: '/health', hostname: cfg.vmalert.hostname });
    if (cfg.victorialogs.enabled) add({ service: 'vmalert-logs', component: 'vmalert', port: 8881, health: '/health' });
  }
  if (cfg.alertmanager.enabled) add({ service: 'alertmanager', component: 'alertmanager', port: 9093, health: '/-/healthy', hostname: cfg.alertmanager.hostname });
  if (cfg.victorialogs.enabled) add({ service: 'victorialogs', component: 'victorialogs', port: 9428, health: '/health', hostname: cfg.victorialogs.hostname });
  const gt = cfg.glitchtip;
  if (gt.enabled) {
    add({ service: 'glitchtip', component: 'glitchtip', port: 8000, health: '/_health/', metrics: null, hostname: gt.hostname, url: gt.url === undefined ? undefined : new URL(gt.url).origin });
    if (gt.postgres?.mode === 'bundled') add({ service: 'glitchtip-postgres', component: 'glitchtip', port: 5432, health: null, metrics: null, published: false });
    if (gt.redis.mode === 'bundled') add({ service: 'glitchtip-valkey', component: 'glitchtip', port: 6379, health: null, metrics: null, published: false });
  }
  if (cfg.grafana.enabled) add({ service: 'grafana', component: 'grafana', port: 3000, health: '/api/health', hostname: cfg.grafana.hostname });
  if (cfg.blackbox.enabled) add({ service: 'blackbox', component: 'blackbox', port: 9115, health: '/-/healthy' });
  if (cfg.proxy.mode === 'bundled') add({ service: 'caddy', component: 'proxy', port: CADDY_METRICS_PORT, health: null, published: false });
  return out;
}

/** The services with a public hostname, which the proxy serves. */
export function sitesOf(cfg: MonitoringConfig): Array<Unit & { hostname: string }> {
  return unitsOf(cfg).filter((u): u is Unit & { hostname: string } => u.hostname !== undefined);
}

/** The URL a person opens for a service: `https://<hostname>`, its private `url`, or `http://<bind>:<port>`. */
export function publicUrl(cfg: MonitoringConfig, service: string): string {
  const u = unitsOf(cfg).find((x) => x.service === service);
  if (u?.hostname !== undefined) return `https://${u.hostname}`;
  if (u?.url !== undefined) return u.url;
  return `http://${hostPart(cfg.bind)}:${u?.port ?? 0}`;
}

/** An address as a URL host: an IPv6 address gets brackets. */
export function hostPart(host: string): string {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}
