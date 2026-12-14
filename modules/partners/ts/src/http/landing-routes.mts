// The app routes of the landing pages under `/v1/landing`. Mount `landingRoutes` with
// `buildHonoApp(app, [..., partnersRoutes, landingRoutes])`. The page, the preview, the steps and
// the offer serve guests, 120 page reads and 60 writes a minute per address; the goal prompt step
// needs a session.
import { moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { getLandingPage, getLandingPreview, postGoalPromptStep, postLandingEvent, postOfferClaim, postOfferHold } from './landing.mts';

export const landingRoutes: ModuleRouteTable = moduleRoutes('partners', (r) => {
  r.group({ name: 'partners.landing', prefix: '/v1/landing', locales: 'none' }, (g) => {
    g.get('/preview', getLandingPreview, { id: 'partners.landing.preview', rateLimit: '120/min' });
    g.post('/offer/claim', postOfferClaim, { id: 'partners.landing.offer.claim', rateLimit: '60/min', bodyLimit: '4kb' });
    g.post('/goal-prompt', postGoalPromptStep, { id: 'partners.landing.goal-prompt', auth: 'session', bodyLimit: '4kb' });
    g.get('/:slug', getLandingPage, { id: 'partners.landing.page', rateLimit: '120/min' });
    g.post('/:slug/event', postLandingEvent, { id: 'partners.landing.event', rateLimit: '60/min', bodyLimit: '4kb' });
    g.post('/:slug/offer/hold', postOfferHold, { id: 'partners.landing.offer.hold', rateLimit: '60/min', bodyLimit: '4kb' });
  });
});
