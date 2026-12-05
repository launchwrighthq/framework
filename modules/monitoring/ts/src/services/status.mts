import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import type { SafeFetch } from '@launchwrighthq/http';
import type { MonitoringConfig } from '../config.mts';
import { hostPart, unitsOf } from './units.mts';

/** The health of one service. */
export interface ServiceStatus {
  service: string;
  url: string;
  ok: boolean;
  /** The HTTP status, when the service answered. */
  status?: number;
  ms: number;
  detail: string;
}

/**
 * The health URL of each service with a health route. Through the proxy when the service has a
 * hostname (`https://<hostname>/health`, which needs no password), on its private `url` when it has
 * one (`<url><route>`), else `http://<status.host or bind>:<port><route>`.
 */
export function healthUrls(cfg: MonitoringConfig): Array<{ service: string; url: string }> {
  const direct = cfg.status.host ?? cfg.bind;
  return unitsOf(cfg)
    .filter((u) => u.health !== null && (u.published || u.hostname !== undefined))
    .map((u) => ({
      service: u.service,
      url:
        u.hostname !== undefined && cfg.proxy.mode !== 'none'
          ? `https://${u.hostname}/health`
          : u.url !== undefined
            ? `${u.url}${u.health}`
            : `http://${hostPart(direct)}:${u.port}${u.health}`,
    }));
}

/** The hosts that `status` may call with `allowPrivate`: the configured hostnames, private urls and the direct host. */
export function statusHosts(cfg: MonitoringConfig): Set<string> {
  const hosts = new Set<string>([hostPart(cfg.status.host ?? cfg.bind)]);
  for (const u of unitsOf(cfg)) {
    if (u.hostname !== undefined) hosts.add(u.hostname);
    if (u.url !== undefined) hosts.add(new URL(u.url).hostname);
  }
  return hosts;
}

/**
 * Calls each health URL once, in parallel, through `safeFetch`. The address check is off
 * (`allowPrivate`) only for a host in `statusHosts`, so a loopback or tailnet box works and no
 * other host is reached: redirects are not followed.
 */
export async function checkHealth(cfg: MonitoringConfig, fetch: SafeFetch, now: () => number = Date.now): Promise<ServiceStatus[]> {
  const allowed = statusHosts(cfg);
  return Promise.all(
    healthUrls(cfg).map(async ({ service, url }) => {
      const start = now();
      const host = new URL(url).host.replace(/:\d+$/, '');
      if (!allowed.has(host)) {
        throw new LaunchwrightError('monitoring.status.host', `The health URL host ${host} is not a configured host`, { context: { host } });
      }
      try {
        const res = await fetch(url, { allowPrivate: true, redirect: 'manual', maxRedirects: 0, signal: AbortSignal.timeout(cfg.status.timeoutMs) });
        await res.body?.cancel();
        const ok = res.status >= 200 && res.status < 300;
        return { service, url, ok, status: res.status, ms: now() - start, detail: `HTTP ${res.status}` };
      } catch (e) {
        return { service, url, ok: false, ms: now() - start, detail: messageOf(e) };
      }
    }),
  );
}
