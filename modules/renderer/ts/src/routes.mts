import { moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { serveOg } from './http/og.mts';

/**
 * The route of the `renderer` module: `GET /og/:template/:file` (id `renderer.og`), where `file`
 * is `<hash>.<png|jpg|jpeg|webp>`. Pass the table to `buildHonoApp`. When `prefix` changes, set
 * config `renderer.routePrefix` to the same value, so `url()` gives the same path.
 */
export function rendererRoutes(opts: { prefix?: string } = {}): ModuleRouteTable {
  return moduleRoutes('renderer', (r) => {
    r.group({ name: 'renderer', prefix: opts.prefix ?? '/og', csrf: false }, (g) => {
      g.get('/:template/:file', serveOg, { id: 'renderer.og' });
    });
  });
}
