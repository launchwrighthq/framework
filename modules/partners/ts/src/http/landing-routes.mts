// The public routes of partner links: the landing pages under `/v1/landing` and the hop of a link
// domain under `/go`. Mount `landingRoutes` with `buildHonoApp(app, [..., partnersRoutes,
// landingRoutes])`. The page, the preview, the steps and the offer serve guests, 120 page reads and
// 60 writes a minute per address; the goal prompt step needs a session. The page sets the CSRF
// cookie itself, so its route runs without the cookie step of `http`. The hop serves 120 a minute.
import { moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { HOP_PATH } from '../services/links-addresses.mts';
import { getLandingPage, getLandingPreview, postGoalPromptStep, postLandingEvent, postOfferClaim, postOfferHold } from './landing.mts';
import { getLinkHop } from './links-hop.mts';

export const landingRoutes: ModuleRouteTable = moduleRoutes('partners', (r) => {
  r.group({ name: 'partners.landing', prefix: '/v1/landing', locales: 'none' }, (g) => {
    g.get('/preview', getLandingPreview, { id: 'partners.landing.preview', rateLimit: '120/min' });
    g.post('/offer/claim', postOfferClaim, { id: 'partners.landing.offer.claim', rateLimit: '60/min', bodyLimit: '4kb' });
    g.post('/goal-prompt', postGoalPromptStep, { id: 'partners.landing.goal-prompt', auth: 'session', bodyLimit: '4kb' });
    g.get('/:slug', getLandingPage, { id: 'partners.landing.page', rateLimit: '120/min', csrf: false });
    g.post('/:slug/event', postLandingEvent, { id: 'partners.landing.event', rateLimit: '60/min', bodyLimit: '4kb' });
    g.post('/:slug/offer/hold', postOfferHold, { id: 'partners.landing.offer.hold', rateLimit: '60/min', bodyLimit: '4kb' });
  });
  r.group({ name: 'partners.hop', prefix: HOP_PATH, locales: 'none' }, (g) => {
    g.get('/:token', getLinkHop, { id: 'partners.link.hop', rateLimit: '120/min', csrf: false });
    g.get('/:token/:face', getLinkHop, { id: 'partners.link.hop.face', rateLimit: '120/min', csrf: false });
  });
});
