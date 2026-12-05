import { type App, CONFIG, optionalPeer, provider } from '@launchwrighthq/kernel';
import { type StorageConfig, storageConfig } from './config.mts';
import { StorageManager } from './services/manager.mts';
import { STORAGE } from './tokens.mts';

/**
 * When the `http` package is installed and its provider is bound, adds the `/_lw/storage` routes of
 * the submodule `http` to `HTTP_MODULE_ROUTES`. `http` is an optional peer.
 */
async function mountRoutes(app: App): Promise<void> {
  const http = await optionalPeer('@launchwrighthq/http', () => import('@launchwrighthq/http'));
  if (http === undefined || !app.has(http.HTTP_MODULE_ROUTES)) return;
  const { storageRoutes } = await import('./http/routes.mts');
  const table = storageRoutes(app);
  if (table !== undefined) app.instance(http.HTTP_MODULE_ROUTES, [...app.get(http.HTTP_MODULE_ROUTES), table]);
}

/**
 * Binds STORAGE. Boot builds every configured driver, so a bad driver key fails boot, and mounts
 * the `/_lw/storage` routes when the `http` module is bound.
 */
export const storageProvider = provider({
  name: 'storage',
  requires: ['kernel'],
  config: { section: 'storage', schema: storageConfig },
  register(app) {
    app.singleton(STORAGE, (c) => new StorageManager(c.get(CONFIG).section<StorageConfig>('storage'), c));
  },
  async boot(app) {
    app.get(STORAGE).checkDrivers();
    await mountRoutes(app);
  },
});
