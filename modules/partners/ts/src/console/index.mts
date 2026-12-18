// @launchwrighthq/partners/console: the operator endpoints of `partners`. The pages are in
// `@launchwrighthq/partners/console/react`. The twin routes of the partner pages come from
// `partnerConsoleRoutes(app)` of `@launchwrighthq/partners/partner`.
import type { ConsoleExtension } from '@launchwrighthq/console';
import { botConsoleEndpoints } from '../http/bots-pool.mts';
import { campaignsAcross } from '../http/campaigns-across.mts';
import { moneyConsoleEndpoints } from '../http/payouts.mts';
import { partnersFigures } from './http/figures.mts';
import { getLandingTerms, putLandingTerms } from './http/landing-terms.mts';
import { createPartner, getPartner, listPartners, partnerOfUser, removePartner, setPartnerActive, setPartnerOwner, updatePartner } from './http/partners.mts';
import { mintLoginAs, mintSignInLink } from './http/sign-in.mts';
import { partnerSummary } from './http/summary.mts';
import { partnersTotals } from './http/totals.mts';

export { figuresSchema, type PartnerFiguresView } from './http/figures.mts';
export { landingTermsSchema, type LandingTermsView } from './http/landing-terms.mts';
export { partnerSchema, type PartnerView, partnerView } from './http/partners.mts';
export { signInLinkSchema, type SignInLinkView } from './http/sign-in.mts';
export { type PartnerSummaryView, summarySchema } from './http/summary.mts';
export { partnersTotals, type PartnerTotalsView, totalsSchema } from './http/totals.mts';

/**
 * The console endpoints under `/v1/console`:
 * - `GET /partners` (`partners.read`, query `state`, `q`, `page`, `pageSize`), `POST /partners`
 *   (`partners.write`, body `{ owner, slug, name, house? }`);
 * - `GET /partners/:slug` (`partners.read`); `PATCH /partners/:slug` `{ name }`,
 *   `PUT /partners/:slug/owner` `{ account }`, `POST /partners/:slug/active` `{ active }` and
 *   `DELETE /partners/:slug` (`partners.write`);
 * - `POST /partners/:slug/sign-in-link` and `POST /partners/:slug/login-as` (`partners.login_as`);
 * - `GET /partner-of/:userId` (`partners.read`): the partner of a user, for the users page.
 * - `GET /partners-summary` (`partners.read`, query `range`): the partner summary widget.
 * - `GET /partners-totals` (`partners.read`, query `range`): every partner with its claims, earned,
 *   owed and paid sums, and their totals. The admin MCP tool `partners_totals` gives the same.
 * - `GET /partners-figures` (`partners.read`): the new partners, claims, confirmed claims and
 *   earnings of the last 30 days and of the 30 days before, and the active partners now.
 * - `GET /partners-campaigns` (`campaigns.read`, query `range`, `archived`): the campaigns of every
 *   partner and of the program, also the MCP tool `partners_campaigns`.
 * - `GET /partners/:slug/landing-terms` (`partners.read`) and `PUT` (`partners.write`, body
 *   `{ builder?, generationsPerDay?, reason? }`): the landing builder switch and its daily cap.
 * - The terms, the wallet and the partner request queue of `moneyConsoleEndpoints`.
 * - The partner bots and the pool of managed bots under `/partner-bots` (`partners.read`, and
 *   `partners.bots` for a write) of `botConsoleEndpoints`.
 * Pass it to `consoleRoutes(app, { extensions: [partnersConsole] })`.
 */
export const partnersConsole: ConsoleExtension = {
  module: 'partners',
  endpoints(a) {
    a.get('/partners', listPartners, { id: 'console.partners.list' });
    a.post('/partners', createPartner, { id: 'console.partners.create' });
    a.get('/partners/:slug', getPartner, { id: 'console.partners.get' });
    a.patch('/partners/:slug', updatePartner, { id: 'console.partners.update' });
    a.put('/partners/:slug/owner', setPartnerOwner, { id: 'console.partners.owner' });
    a.post('/partners/:slug/active', setPartnerActive, { id: 'console.partners.active' });
    a.delete('/partners/:slug', removePartner, { id: 'console.partners.remove' });
    a.post('/partners/:slug/sign-in-link', mintSignInLink, { id: 'console.partners.sign-in-link' });
    a.post('/partners/:slug/login-as', mintLoginAs, { id: 'console.partners.login-as' });
    a.get('/partner-of/:userId', partnerOfUser, { id: 'console.partners.of-user' });
    a.get('/partners-summary', partnerSummary, { id: 'console.partners.summary' });
    a.get('/partners-totals', partnersTotals, { id: 'console.partners.totals' });
    a.get('/partners-figures', partnersFigures, { id: 'console.partners.figures' });
    a.get('/partners-campaigns', campaignsAcross, { id: 'console.partners.campaigns' });
    a.get('/partners/:slug/landing-terms', getLandingTerms, { id: 'console.partners.landing-terms.get' });
    a.put('/partners/:slug/landing-terms', putLandingTerms, { id: 'console.partners.landing-terms.put' });
    moneyConsoleEndpoints(a);
    botConsoleEndpoints(a);
  },
};
