// The facts of each page of `partners`: its path, permission, title and sidebar entry. This file holds no
// component, so the sidebar and the route table read it before a page loads.
import { type ConsoleClient, consolePage } from '@launchwrighthq/console/react';

/** The count of the open requests, for the badge of the sidebar entry. */
async function openRequests(client: ConsoleClient, signal: AbortSignal): Promise<number | null> {
  const page = await client.get<{ total: number }>('/partner-requests', { state: 'pending', page: 1, pageSize: 1 }, signal);
  return page.total > 0 ? page.total : null;
}

export const botsFacts = consolePage({
  path: '/partner-bots',
  permission: 'partners.bots',
  title: 'Partner bots',
  description: 'The manager bot sends each new Telegram bot here. A lease ties it to a partner.',
  nav: { group: 'growth', label: 'console.nav.partnerBots', icon: 'bot', order: 46, parent: 'growth' },
});

export const partnerFacts = consolePage({
  path: '/partners/:slug/:tab?',
  permission: 'partners.read',
  title: 'Partners',
});

export const partnersFacts = consolePage({
  path: '/partners',
  permission: 'partners.read',
  title: 'Partners',
  nav: { group: 'growth', label: 'console.nav.partners', icon: 'handshake', order: 40, parent: 'growth' },
});

export const requestsFacts = consolePage({
  path: '/partner-requests',
  permission: 'approvals.read',
  title: 'Partner requests',
  nav: { group: 'growth', label: 'console.nav.partnerRequests', icon: 'inbox', order: 45, parent: 'growth' },
  navCount: openRequests,
});
