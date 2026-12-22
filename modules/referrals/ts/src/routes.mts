// The routes of `referrals`. Mount `referralsRoutes` with `buildHonoApp(app, [..., referralsRoutes])`.
// The project moves or turns off a route by id. The handlers of each route live in `http/`, one
// file per resource.
import { moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import { postCapture } from './http/capture.mts';
import { getInvite, inviteOpened, inviteShared } from './http/invite.mts';
import { listReferrals, referralPerson, referralRates, referralTree } from './http/network.mts';
import { claimRewards, listRewards } from './http/rewards.mts';
import { userRate } from './http/shared.mts';

/**
 * The app routes under `/v1/referrals`. Two routes serve guests, with a rate per address: capture 30
 * a minute, the rates 60 a minute. Every other route needs a session. Per user: `referrals.invite` 100 an hour on each counter step,
 * `referrals.tree` 600 an hour, `referrals.claim` 10 a minute. A `ratelimit` policy of that name
 * replaces the rate.
 */
export const referralsRoutes: ModuleRouteTable = moduleRoutes('referrals', (r) => {
  r.group({ name: 'referrals', prefix: '/v1/referrals', locales: 'none' }, (g) => {
    g.post('/capture', postCapture, { id: 'referrals.capture', rateLimit: '30/min', bodyLimit: '4kb' });
    g.get('/rates', referralRates, { id: 'referrals.rates', rateLimit: '60/min' });
    g.group({ auth: 'session' }, (s) => {
      s.get('/invite', getInvite, { id: 'referrals.invite' });
      s.post('/invite/opened', inviteOpened, { id: 'referrals.invite.opened', middleware: [userRate('referrals.invite', '100/hour')] });
      s.post('/invite/shared', inviteShared, { id: 'referrals.invite.shared', middleware: [userRate('referrals.invite', '100/hour')] });
      s.get('/', listReferrals, { id: 'referrals.list' });
      s.get('/tree', referralTree, { id: 'referrals.tree', middleware: [userRate('referrals.tree', '600/hour')] });
      s.get('/people/:id', referralPerson, { id: 'referrals.person' });
      s.get('/rewards', listRewards, { id: 'referrals.rewards' });
      s.post('/rewards/claim', claimRewards, { id: 'referrals.rewards.claim', middleware: [userRate('referrals.claim', '10/min')] });
    });
  });
});

export default referralsRoutes;
