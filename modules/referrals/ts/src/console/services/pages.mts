// @launchwrighthq/referrals/console/react: the Referrals page of the console, in the Growth group,
// with the tabs Claims, Rates and Network. Add it to the pages of `ConsoleApp`:
// `[...(await genericPages()), ...REFERRALS_PAGES]`. It shows when the server lists `referrals`
// in `me.modules`.
import { modulePage, type PageEntry } from '@launchwrighthq/console/react';
import { referralsFacts, referralsNetworkFacts, referralsRatesFacts } from './page-facts.mts';

export const REFERRALS_PAGES: readonly PageEntry[] = [
  modulePage('referrals', referralsFacts, () => import('./referrals.page.tsx')),
  modulePage('referrals', referralsRatesFacts, () => import('./referrals-rates.page.tsx')),
  modulePage('referrals', referralsNetworkFacts, () => import('./referrals-network.page.tsx')),
];
