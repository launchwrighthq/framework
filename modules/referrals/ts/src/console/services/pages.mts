// @launchwrighthq/referrals/console/react: the Referrals page of the console, in the Growth group,
// with the tabs Claims, Rates and Network. Add it to the pages of `ConsoleApp`:
// `[...(await genericPages()), ...REFERRALS_PAGES]`. It shows when the server lists `referrals`
// in `me.modules`.
import type { PageEntry } from '@launchwrighthq/console/react';
import * as claims from './referrals.page.tsx';
import * as network from './referrals-network.page.tsx';
import * as rates from './referrals-rates.page.tsx';

export const REFERRALS_PAGES: readonly PageEntry[] = [
  { module: 'referrals', page: claims },
  { module: 'referrals', page: rates },
  { module: 'referrals', page: network },
];
