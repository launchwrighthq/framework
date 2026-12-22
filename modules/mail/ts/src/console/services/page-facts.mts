// The facts of each page of `mail`: its path, permission, title and sidebar entry. This file holds no
// component, so the sidebar and the route table read it before a page loads.
import { consolePage } from '@launchwrighthq/console/react';

export const mailFacts = consolePage({
  path: '/mail',
  permission: 'mail.read',
  nav: { group: 'engage', parent: 'notifications', label: 'console.nav.mail', icon: 'bell', order: 30 },
});
