// The facts of each page of the platform console: its path, permission, title and sidebar entry. This file holds no
// component, so the sidebar and the route table read it before a page loads.
import { consolePage } from '../../react/services/page.mts';

export const entitlementsFacts = consolePage({
  path: '/entitlements',
  permission: 'payments.read',
  scope: 'platform',
  nav: { group: 'overview', parent: 'payments', label: 'console.nav.entitlements', icon: 'ticket', order: 30 },
});

export const llmCallsFacts = consolePage({
  path: '/llm/calls',
  permission: 'llm.calls.read',
  scope: 'platform',
  nav: { group: 'platform', parent: 'llm', label: 'console.nav.llmCalls', icon: 'sparkles', order: 10 },
});

export const llmPricesFacts = consolePage({
  path: '/llm/prices',
  permission: 'llm.prices.read',
  scope: 'platform',
  nav: { group: 'platform', parent: 'llm', label: 'console.nav.llmPrices', icon: 'badge-percent', order: 20 },
});

export const llmPromptsFacts = consolePage({
  path: '/llm/prompts',
  permission: 'llm.prompts.read',
  scope: 'platform',
  nav: { group: 'platform', parent: 'llm', label: 'console.nav.llmPrompts', icon: 'file-text', order: 30 },
});

export const onlineFacts = consolePage({
  path: '/online',
  permission: 'console.analytics.read',
  scope: 'platform',
  title: 'console.nav.realtime',
  nav: { group: 'overview', parent: 'realtime', label: 'console.nav.online', icon: 'radar', order: 10 },
});

export const ordersFacts = consolePage({
  path: '/orders',
  permission: 'payments.read',
  scope: 'platform',
  nav: { group: 'overview', parent: 'payments', label: 'console.nav.orders', icon: 'receipt', order: 20 },
});

export const paymentsFacts = consolePage({
  path: '/payments',
  permission: 'payments.read',
  scope: 'platform',
  nav: { group: 'overview', parent: 'payments', label: 'console.nav.payments', icon: 'credit-card', order: 10 },
});

export const settingsFacts = consolePage({
  path: '/settings',
  permission: 'console.settings.read',
  scope: 'platform',
  nav: { group: 'setup', parent: 'settings', label: 'console.nav.general', icon: 'settings', order: 10 },
});

export const tenantsFacts = consolePage({
  path: '/tenants',
  permission: 'tenancy.read',
  scope: 'platform',
  nav: { group: 'setup', parent: 'tenants', label: 'console.nav.tenants', icon: 'building-2', order: 10 },
});

// The accounts belong to the company, not to a tenant, so the page is not in the tenant console.
export const userbotsFacts = consolePage({
  path: '/userbots',
  permission: 'userbots.read',
  scope: 'platform',
  description: 'console.userbots.lead',
  nav: { group: 'platform', parent: 'integrations', label: 'console.nav.userbots', icon: 'user-round', order: 40 },
});
