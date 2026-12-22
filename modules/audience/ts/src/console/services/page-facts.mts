// The facts of each page of `audience`: its path, permission, title and sidebar entry. This file holds no
// component, so the sidebar and the route table read it before a page loads.
import { consolePage } from '@launchwrighthq/console/react';

export const audienceFacts = consolePage({
  path: '/audience',
  permission: 'audience.read',
  nav: { group: 'overview', parent: 'users', label: 'console.nav.audience', icon: 'users', order: 20 },
  description: 'Where users come from, on which devices, and how to reach them.',
});
