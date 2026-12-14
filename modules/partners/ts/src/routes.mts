// The app routes of `partners`. Mount `partnersRoutes` with `buildHonoApp(app, [..., partnersRoutes])`.
// The partner console routes come from `partnerConsoleRoutes(app)` of `@launchwrighthq/partners/partner`.
import { moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { getGoalPrompt } from './http/app.mts';
import { getPartnerMe, postConsoleLink } from './http/console-link.mts';
import { getPendingPixels } from './http/pixels.mts';

/** The app routes under `/v1/partners`, each with a session of the app audience. */
export const partnersRoutes: ModuleRouteTable = moduleRoutes('partners', (r) => {
  r.group({ name: 'partners', prefix: '/v1/partners', locales: 'none', auth: 'session' }, (g) => {
    g.post('/console-link', postConsoleLink, { id: 'partners.console-link' });
    g.get('/me', getPartnerMe, { id: 'partners.me' });
    g.get('/pixels', getPendingPixels, { id: 'partners.pixels' });
    g.get('/prompt', getGoalPrompt, { id: 'partners.prompt' });
  });
});

export default partnersRoutes;
