// The facts of each page of `referrals`: its path, permission, title and sidebar entry. This file holds no
// component, so the sidebar and the route table read it before a page loads.
import { consolePage } from '@launchwrighthq/console/react';

export const referralsNetworkFacts = consolePage({
  path: '/referrals/network',
  permission: 'referrals.read',
  title: 'Referrals',
  section: 'Referrals',
  tab: { label: 'Network', order: 30 },
});

export const referralsRatesFacts = consolePage({
  path: '/referrals/rates',
  permission: 'referrals.read',
  title: 'Referrals',
  section: 'Referrals',
  tab: { label: 'Rates', order: 20 },
});

export const referralsFacts = consolePage({
  path: '/referrals',
  permission: 'referrals.read',
  nav: { group: 'engage', parent: 'growth', label: 'console.nav.referrals', icon: 'trending-up', order: 10 },
  section: 'Referrals',
  tab: { label: 'Claims', order: 10 },
});
