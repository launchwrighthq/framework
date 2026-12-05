import { applyRouteConfig, type Handler, moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { type App, CONFIG } from '@launchwrighthq/kernel';
import type { StorageConfig } from '../config.mts';
import { LocalStorageDriver } from '../drivers/storage/local.mts';
import { STORAGE } from '../tokens.mts';
import { receiveObject, serveObject } from './http/objects.mts';

/**
 * The routes of the `storage` submodule `http`: `GET` and `PUT /_lw/storage/*` serve
 * presigned URLs of the `local` driver. The signature is the only check, so the CSRF check is off.
 */
export function storageRouteTable(cfg: StorageConfig['http']): ModuleRouteTable {
  return moduleRoutes('storage', (r) => {
    r.group({ name: 'storage', prefix: '/_lw/storage', csrf: false, bodyLimit: cfg.bodyLimit, timeout: cfg.timeoutMs }, (g) => {
      g.get('/*', serveObject, { id: 'storage.get' });
      g.put('/*', receiveObject, { id: 'storage.put' });
    });
  });
}

/**
 * The storage routes with config `storage.http` applied, or undefined when the
 * `local` driver is not configured or has no `signingKey`. The storage provider adds them to
 * `HTTP_MODULE_ROUTES` of `http` at boot.
 */
export function storageRoutes(app: App): ModuleRouteTable | undefined {
  const cfg = app.get(CONFIG).section<StorageConfig>('storage');
  if (cfg.default !== 'local' && !Object.hasOwn(cfg.drivers, 'local')) return undefined;
  const driver = app.get(STORAGE).driver('local');
  if (!(driver instanceof LocalStorageDriver) || driver.config.signingKey === undefined) return undefined;
  return applyRouteConfig(storageRouteTable(cfg.http), {
    ...(cfg.http.prefix !== undefined ? { prefix: cfg.http.prefix } : {}),
    disable: cfg.http.disable,
    replace: cfg.http.replace as Record<string, Handler>,
  });
}
