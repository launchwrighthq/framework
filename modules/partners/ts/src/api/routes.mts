// The route tables of the partner API. Call `partnerApiRoutes(app)` after `app.boot()`, beside
// `partnerConsoleRoutes(app)`, and mount `mountApiTwins` in the twin routes of the partner console.
import { moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import type { Container } from '@launchwrighthq/kernel';
import { PARTNER_PREFIX } from '../partner/services/kind.mts';
import { PARTNER_KIND } from '../services/partners.mts';
import { decideConsent, getConsent, partnerRegisterHandler, partnerRevokeHandler, partnerTokenHandler } from './http/oauth.mts';
import { PARTNER_API } from './tokens.mts';

export { mountApiTwins } from './http/keys.mts';

/**
 * The route tables: the partner API under `/v1/partner` (auth `partner-api`), the proxy tools of
 * the operator under `/v1/console/partner-api/:slug`, and the OAuth routes of the partner issuer
 * under `/v1/partner-console/oauth` (register, token and revoke public, the consent with a partner session).
 */
export function partnerApiRoutes(app: Container): ModuleRouteTable[] {
  const api = app.get(PARTNER_API);
  const own = moduleRoutes('partners', (r) => {
    r.api({ version: 'v1', name: 'partners.oauth' }, (v) => {
      v.group({ prefix: `${PARTNER_PREFIX}/oauth`, csrf: false, cors: { origins: '*', credentials: false } }, (g) => {
        g.post('/register', partnerRegisterHandler, { id: 'partners.oauth.register' });
        g.post('/token', partnerTokenHandler, { id: 'partners.oauth.token' });
        g.post('/revoke', partnerRevokeHandler, { id: 'partners.oauth.revoke' });
      });
      v.group({ prefix: `${PARTNER_PREFIX}/oauth`, auth: ['session'], audience: PARTNER_KIND }, (g) => {
        g.get('/consent', getConsent, { id: 'partners.oauth.consent.get' });
        g.post('/consent/:id', decideConsent, { id: 'partners.oauth.consent.decide' });
      });
    });
  });
  return [api.table, api.admin, own];
}
