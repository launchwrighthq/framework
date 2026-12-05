import type { HttpConfig } from './config.mts';
import { healthCheck } from './http/health.mts';
import { versionInfo } from './http/version.mts';
import { moduleRoutes, type ModuleRouteTable } from './services/routes.mts';

/** The path of the version route. `lw deploy status` reads it on each node. */
export const VERSION_PATH = '/version';

/**
 * The health route of the `http` module: `GET <path>` (default `/health`), its own admission class
 * `health`, no CSRF check and no rate limit. The check results are kept for `cacheMs`.
 * `buildHonoApp` mounts it unless `http.health.enabled` is false.
 */
export function healthRoutes(cfg: HttpConfig['health']): ModuleRouteTable {
  return moduleRoutes('http', (r) => {
    r.get(cfg.path, healthCheck(cfg.cacheMs), { id: 'health', admission: 'health', csrf: false });
  });
}

/**
 * The version route of the `http` module: `GET /version` in the admission class `health`, with no
 * CSRF check and no rate limit. `buildHonoApp` mounts it unless `http.version.enabled` is false.
 */
export function versionRoutes(): ModuleRouteTable {
  return moduleRoutes('http', (r) => {
    r.get(VERSION_PATH, versionInfo, { id: 'version', admission: 'health', csrf: false });
  });
}
