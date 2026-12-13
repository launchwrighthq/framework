// @launchwrighthq/referrals/console: the console endpoints of `referrals`. The pages are in
// `@launchwrighthq/referrals/console/react`.
import type { ConsoleExtension } from '@launchwrighthq/console';
import { listClaims, rejectClaim, releaseClaim } from './http/claims.mts';
import { readNetwork } from './http/network.mts';
import { listRateChanges, readRates, writeRates } from './http/rates.mts';

export { claimSchema, type ClaimView } from './http/claims.mts';
export { networkSchema, type UserNetworkView } from './http/network.mts';
export { rateChangeSchema, type RateChangeView, ratesSchema, type RatesView } from './http/rates.mts';

/**
 * The console endpoints under `/v1/console/referrals`:
 * - `GET /claims` (`referrals.read`, query `state`, `q`, `page`, `pageSize`);
 * - `POST /claims/:id/release` and `POST /claims/:id/reject` (`referrals.write`, reject body `{ reason }`);
 * - `GET /rates`, `GET /rates/history` (`referrals.read`) and `PUT /rates` (`referrals.write`, body `{ rates, reason }`);
 * - `GET /network/:userId` (`referrals.read`).
 * Pass it to `consoleRoutes(app, { extensions: [referralsConsole] })`.
 */
export const referralsConsole: ConsoleExtension = {
  module: 'referrals',
  endpoints(a) {
    a.get('/referrals/claims', listClaims, { id: 'console.referrals.claims.list' });
    a.post('/referrals/claims/:id/release', releaseClaim, { id: 'console.referrals.claims.release' });
    a.post('/referrals/claims/:id/reject', rejectClaim, { id: 'console.referrals.claims.reject' });
    a.get('/referrals/rates', readRates, { id: 'console.referrals.rates.get' });
    a.get('/referrals/rates/history', listRateChanges, { id: 'console.referrals.rates.history' });
    a.put('/referrals/rates', writeRates, { id: 'console.referrals.rates.set' });
    a.get('/referrals/network/:userId', readNetwork, { id: 'console.referrals.network.get' });
  },
};
