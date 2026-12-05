// The routes of `qa`: `POST /__qa/session` (`qa.session`), `GET /__qa/persona/:id`
// (`qa.persona`) and `POST /__qa/clock` (`qa.clock`). They mount only with config `qa.routes` on, and boot refuses that in production.
// Mount them with `buildHonoApp(app, [..., qaRoutes(app)])`.
import { moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { type App, CONFIG } from '@launchwrighthq/kernel';
import type { QaConfig } from './config.mts';
import { moveClock } from './http/clock.mts';
import { showPersona } from './http/persona.mts';
import { startSession } from './http/session.mts';

/** The route table of `qa`, before config `qa.routes`. The runner calls it, never a browser, so CSRF is off. */
export const qaRouteTable: ModuleRouteTable = moduleRoutes('qa', (r) => {
  r.group({ name: 'qa', prefix: '/__qa', locales: 'none', csrf: false }, (g) => {
    g.post('/session', startSession, { id: 'qa.session' });
    g.get('/persona/:id', showPersona, { id: 'qa.persona' });
    g.post('/clock', moveClock, { id: 'qa.clock' });
  });
});

/** The table of `qa` for this app: every route with `qa.routes` on, none with it off. */
export function qaRoutes(app: App): ModuleRouteTable {
  return app.get(CONFIG).section<QaConfig>('qa').routes ? qaRouteTable : moduleRoutes('qa', () => undefined);
}

export default qaRouteTable;
