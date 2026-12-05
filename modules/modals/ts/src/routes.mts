// The routes of `modals`. The project moves the prefix, turns off
// routes or replaces handlers by id through config `modals.routes`, and mounts `modalsRoutes(app)`.
import { applyRouteConfig, moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { type App, CONFIG } from '@launchwrighthq/kernel';
import type { ModalsConfig } from './config.mts';
import { recordEvent } from './http/events.mts';

/** `POST /v1/modals/events`, route id `modals.events`. The handler reads the session and the visitor itself. */
export const modalsRouteTable: ModuleRouteTable = moduleRoutes('modals', (r) => {
  r.api({ version: 'v1', name: 'modals', locales: 'none' }, (a) => {
    a.post('/modals/events', recordEvent, { id: 'modals.events' });
  });
});

/** The route table with config `modals.routes` applied. Mount it with `buildHonoApp(app, [..., modalsRoutes(app)])`. */
export function modalsRoutes(app: App): ModuleRouteTable {
  const { routes } = app.get(CONFIG).section<ModalsConfig>('modals');
  return applyRouteConfig(modalsRouteTable, {
    ...(routes.prefix !== undefined ? { prefix: routes.prefix } : {}),
    disable: routes.disable,
    replace: routes.replace,
  });
}

export default modalsRouteTable;
