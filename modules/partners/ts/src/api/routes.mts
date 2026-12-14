// The route tables of the partner API. Call `partnerApiRoutes(app)` after `app.boot()`, beside
// `partnerConsoleRoutes(app)`, and mount `mountApiTwins` in the twin routes of the partner console.
import { consoleSettings } from '@launchwrighthq/console';
import { moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import type { Container } from '@launchwrighthq/kernel';
import { PARTNER_PREFIX } from '../partner/services/kind.mts';
import { PARTNER_KIND } from '../services/partners.mts';
import { putApiAccess } from './http/access.mts';
import { decideConsent, getConsent, partnerRegisterHandler, partnerTokenHandler } from './http/oauth.mts';
import { PARTNER_API } from './tokens.mts';

export { mountApiTwins } from './http/keys.mts';

/**
 * The route tables: the partner API under `/v1/partner` (auth `partner-api`), the proxy tools of
 * the operator under `/v1/console/partner-api/:slug`, the API switch of the operator, and the OAuth
 * routes of the partner issuer under `/v1/partner-console/oauth` (register and token public, the
 * consent with a partner session).
 */
export function partnerApiRoutes(app: Container): ModuleRouteTable[] {
  const api = app.get(PARTNER_API);
  const operatorAuth = consoleSettings(app).routes.auth;
  const own = moduleRoutes('partners', (r) => {
    r.api({ version: 'v1', name: 'partners.oauth' }, (v) => {
      v.group({ prefix: `${PARTNER_PREFIX}/oauth`, csrf: false, cors: { origins: '*', credentials: false } }, (g) => {
        g.post('/register', partnerRegisterHandler, { id: 'partners.oauth.register' });
        g.post('/token', partnerTokenHandler, { id: 'partners.oauth.token' });
      });
      v.group({ prefix: `${PARTNER_PREFIX}/oauth`, auth: ['session'], audience: PARTNER_KIND }, (g) => {
        g.get('/consent', getConsent, { id: 'partners.oauth.consent.get' });
        g.post('/consent/:id', decideConsent, { id: 'partners.oauth.consent.decide' });
      });
      v.group({ prefix: '/console/partners', ...(operatorAuth !== undefined ? { auth: operatorAuth } : {}) }, (g) => {
        g.put('/:slug/api-access', putApiAccess, { id: 'console.partners.api-access.put' });
      });
    });
  });
  return [api.table, api.admin, own];
}
