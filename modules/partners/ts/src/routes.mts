// The app routes of `partners`. Mount `partnersRoutes` with `buildHonoApp(app, [..., partnersRoutes])`.
// The partner console routes come from `partnerConsoleRoutes(app)` of `@launchwrighthq/partners/partner`.
import { moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { getGoalPrompt } from './http/app.mts';
import { getPartnerMe, postConsoleLink } from './http/console-link.mts';
import { getPendingPixels, postPixelIds } from './http/pixels.mts';

/** The app routes under `/v1/partners`. A guest may send its browser ids; every other route needs a session of the app audience. */
export const partnersRoutes: ModuleRouteTable = moduleRoutes('partners', (r) => {
  r.group({ name: 'partners', prefix: '/v1/partners', locales: 'none' }, (g) => {
    g.post('/pixels/ids', postPixelIds, { id: 'partners.pixels.ids', rateLimit: '30/min', bodyLimit: '4kb' });
    g.group({ auth: 'session' }, (s) => {
      s.post('/console-link', postConsoleLink, { id: 'partners.console-link' });
      s.get('/me', getPartnerMe, { id: 'partners.me' });
      s.get('/pixels', getPendingPixels, { id: 'partners.pixels' });
      s.get('/prompt', getGoalPrompt, { id: 'partners.prompt' });
    });
  });
});

export default partnersRoutes;
