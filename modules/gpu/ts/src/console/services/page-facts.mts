// The facts of the page of `gpu`: its path, permission, title and sidebar entry. This file holds no
// component, so the sidebar and the route table read it before the page loads.
import { consolePage } from '@launchwrighthq/console/react';

export const gpuFacts = consolePage({
  path: '/gpu',
  permission: 'gpu.read',
  scope: 'platform',
  nav: { group: 'platform', parent: 'operations', label: 'console.nav.gpu', icon: 'server-cog', order: 50 },
});
