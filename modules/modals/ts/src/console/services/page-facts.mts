// The facts of each page of `modals`: its path, permission, title and sidebar entry. This file holds no
// component, so the sidebar and the route table read it before a page loads.
import { consolePage } from '@launchwrighthq/console/react';

export const modalsFacts = consolePage({
  path: '/modals',
  permission: 'modals.read',
  nav: { group: 'engage', parent: 'content', label: 'console.nav.modals', icon: 'layers', order: 20 },
});

export const userModalsFacts = consolePage({
  path: '/users/:id/modals',
  permission: 'modals.read',
  title: 'Modals of a user',
});
