// The facts of each page of `abtests`: its path, permission, title and sidebar entry. This file holds no
// component, so the sidebar and the route table read it before a page loads.
import { consolePage } from '@launchwrighthq/console/react';

export const abtestsFacts = consolePage({
  path: '/abtests',
  permission: 'abtests.read',
  scope: 'platform',
  nav: { group: 'engage', parent: 'content', label: 'console.nav.abtests', icon: 'layers', order: 30 },
});
