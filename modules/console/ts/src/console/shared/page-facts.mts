// The facts of each page of both consoles: its path, permission, title and sidebar entry. This file holds no
// component, so the sidebar and the route table read it before a page loads.
import { consolePage } from '../../react/services/page.mts';
import type { ApprovalCountView } from '../../services/wire.mts';

export const adminsFacts = consolePage({
  path: '/admins',
  permission: 'roles.read',
  nav: { group: 'setup', parent: 'admins', label: 'console.nav.operators', icon: 'shield-check', order: 10 },
});

export const apiKeysFacts = consolePage({
  path: '/api-keys',
  permission: 'console.keys.read',
  nav: { group: 'platform', parent: 'integrations', label: 'console.nav.apiKeys', icon: 'key-round', order: 10 },
});

export const approvalFacts = consolePage({ path: '/approvals/:id', permission: 'approvals.read', title: 'console.nav.approvals' });

export const approvalsFacts = consolePage({
  path: '/approvals',
  permission: 'approvals.read',
  nav: { group: 'platform', parent: 'operations', label: 'console.nav.approvals', icon: 'circle-check', order: 20 },
  navCount: async (client, signal) => (await client.get<ApprovalCountView>('/approvals/count', undefined, signal)).pending,
});

export const auditFacts = consolePage({
  path: '/audit',
  permission: 'audit.read',
  nav: { group: 'platform', parent: 'operations', label: 'console.nav.audit', icon: 'scroll-text', order: 30 },
});

export const botsFacts = consolePage({
  path: '/bots',
  permission: 'telegram.bots.read',
  nav: { group: 'platform', parent: 'integrations', label: 'console.nav.bots', icon: 'bot', order: 30 },
});

export const dashboardFacts = consolePage({
  path: '/',
  permission: null,
  nav: { group: 'overview', parent: 'dashboard', label: 'console.nav.dashboard', icon: 'gauge', order: 10 },
});

export const domainsFacts = consolePage({
  path: '/domains',
  permission: 'tenancy.domains',
  nav: { group: 'setup', parent: 'settings', label: 'console.nav.domains', icon: 'globe', order: 30 },
});

export const notificationsFacts = consolePage({
  path: '/notifications',
  permission: 'notify.read',
  nav: { group: 'engage', parent: 'notifications', label: 'console.nav.notifications', icon: 'bell', order: 10 },
});

export const queueFacts = consolePage({
  path: '/queue',
  permission: 'console.queue.read',
  nav: { group: 'platform', parent: 'operations', label: 'console.nav.queue', icon: 'list-checks', order: 10 },
});

export const rolesFacts = consolePage({
  path: '/roles',
  permission: 'roles.read',
  nav: { group: 'setup', parent: 'admins', label: 'console.nav.roles', icon: 'key', order: 20 },
});

export const sessionsFacts = consolePage({
  path: '/sessions',
  permission: null,
  nav: { group: 'setup', parent: 'settings', label: 'console.nav.sessions', icon: 'monitor', order: 20 },
});

export const userFacts = consolePage({ path: '/users/:id', permission: 'users.read', title: 'User' });

export const usersFacts = consolePage({
  path: '/users',
  permission: 'users.read',
  nav: { group: 'overview', parent: 'users', label: 'console.nav.users', icon: 'users', order: 10 },
});

export const webhooksFacts = consolePage({
  path: '/webhooks',
  permission: 'webhooks.read',
  nav: { group: 'platform', parent: 'integrations', label: 'console.nav.webhooks', icon: 'webhook', order: 20 },
});
