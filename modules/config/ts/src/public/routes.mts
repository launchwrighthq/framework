import { moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { publicConfig } from './http/public.mts';

/**
 * The routes of the `config` module: `GET /v1/config/public` serves the public keys
 * with an ETag, with no session and no CSRF check. Pass the table to `buildHonoApp`. The handler
 * reads `DYNAMIC_CONFIG` from the request scope, so the app needs `configProvider`.
 */
export const configRoutes: ModuleRouteTable = moduleRoutes('config', (r) => {
  r.group({ name: 'config', prefix: '/v1/config', locales: 'none', csrf: false }, (g) => {
    g.get('/public', publicConfig, { id: 'config.public' });
  });
});

export default configRoutes;
