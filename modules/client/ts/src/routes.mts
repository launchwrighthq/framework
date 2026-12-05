import { moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { reportHydration } from './http/hydration.mts';
import { HYDRATION_REPORT_PATH } from './services/hydration.mts';

/**
 * The routes of the `client` module: `POST /_lw/client/hydration` (id `client.hydration.report`).
 * The client provider adds the table to `HTTP_MODULE_ROUTES`. The CSRF check is the origin check,
 * so a `sendBeacon` call of the page passes.
 */
export const clientRoutes: ModuleRouteTable = moduleRoutes('client', (r) => {
  r.group({ name: 'client', locales: 'none', csrf: 'origin', bodyLimit: '4kb' }, (g) => {
    g.post(HYDRATION_REPORT_PATH, reportHydration, { id: 'client.hydration.report' });
  });
});

export default clientRoutes;
