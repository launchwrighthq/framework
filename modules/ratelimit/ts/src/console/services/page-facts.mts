// The facts of each page of `ratelimit`: its path, permission, title and sidebar entry. This file holds no
// component, so the sidebar and the route table read it before a page loads.
import { consolePage } from '@launchwrighthq/console/react';

export const ratelimitFacts = consolePage({
  path: '/ratelimit',
  permission: 'ratelimit.read',
  scope: 'platform',
  nav: { group: 'platform', parent: 'operations', label: 'console.nav.ratelimit', icon: 'list-checks', order: 40 },
});
