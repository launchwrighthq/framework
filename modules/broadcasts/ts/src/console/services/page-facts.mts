// The facts of each page of `broadcasts`: its path, permission, title and sidebar entry. This file holds no
// component, so the sidebar and the route table read it before a page loads.
import { consolePage } from '@launchwrighthq/console/react';

export const broadcastFacts = consolePage({
  path: '/broadcasts/:id',
  permission: 'broadcasts.read',
  title: 'Broadcast',
});

export const broadcastsFacts = consolePage({
  path: '/broadcasts',
  permission: 'broadcasts.read',
  nav: { group: 'engage', parent: 'notifications', label: 'console.nav.broadcasts', icon: 'bell', order: 20 },
});
