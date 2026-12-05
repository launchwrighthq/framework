// The routes of `abtests`. Mount `abtestsRoutes` with
// `buildHonoApp(app, [..., abtestsRoutes])`. The project moves or turns off a route by id.
import { moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { launch, postEvent } from './http/abtests.mts';

/**
 * `GET /v1/abtests/launch` (id `launch`) and `POST /v1/abtests/events` (id `events`, 30 a minute
 * per client). Both serve guests: the subject is the session user or the visitor.
 */
export const abtestsRoutes: ModuleRouteTable = moduleRoutes('abtests', (r) => {
  r.group({ name: 'abtests', prefix: '/v1/abtests', locales: 'none' }, (g) => {
    g.get('/launch', launch, { id: 'launch' });
    g.post('/events', postEvent, { id: 'events', rateLimit: '30/min', bodyLimit: '4kb' });
  });
});

export default abtestsRoutes;
