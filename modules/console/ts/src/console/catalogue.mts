// The generic console pages, keyed by the module that gives their data. A page registers only when
// its module is in `me.modules`. The facts of each page load with the console, and its component
// loads with its route.
//
// The tenant console is the same tree built with `tenantConsole()` from
// `@launchwrighthq/console/vite`. It defines `__LW_CONSOLE_TENANT__` as true, so the dynamic
// import of the platform pages is dead code and leaves the bundle.
import type { PageEntry } from '../react/services/page.mts';
import { modulePage } from '../react/services/page-load.mts';
import {
  adminsFacts,
  apiKeysFacts,
  approvalFacts,
  approvalsFacts,
  auditFacts,
  botsFacts,
  dashboardFacts,
  domainsFacts,
  notificationsFacts,
  queueFacts,
  rolesFacts,
  sessionsFacts,
  userFacts,
  usersFacts,
  webhooksFacts,
} from './shared/page-facts.mts';

export { GENERIC_USER_TABS } from './shared/user-tabs.tsx';
export { GENERIC_WIDGETS } from './shared/widgets.tsx';

declare const __LW_CONSOLE_TENANT__: boolean | undefined;

/** True in a build made with `tenantConsole()`. */
const TENANT_BUILD = typeof __LW_CONSOLE_TENANT__ !== 'undefined' && __LW_CONSOLE_TENANT__ === true;

/** The pages of both consoles. */
export const SHARED_PAGES: readonly PageEntry[] = [
  modulePage('console', dashboardFacts, () => import('./shared/dashboard.page.tsx')),
  modulePage('auth', usersFacts, () => import('./shared/users.page.tsx')),
  modulePage('auth', userFacts, () => import('./shared/user.page.tsx')),
  modulePage('auth', sessionsFacts, () => import('./shared/sessions.page.tsx')),
  modulePage('rbac', adminsFacts, () => import('./shared/admins.page.tsx')),
  modulePage('rbac', rolesFacts, () => import('./shared/roles.page.tsx')),
  modulePage('audit', auditFacts, () => import('./shared/audit.page.tsx')),
  modulePage('approvals', approvalsFacts, () => import('./shared/approvals.page.tsx')),
  modulePage('approvals', approvalFacts, () => import('./shared/approval.page.tsx')),
  modulePage('api', apiKeysFacts, () => import('./shared/api-keys.page.tsx')),
  modulePage('webhooks', webhooksFacts, () => import('./shared/webhooks.page.tsx')),
  modulePage('tenancy', domainsFacts, () => import('./shared/domains.page.tsx')),
  modulePage('notify', notificationsFacts, () => import('./shared/notifications.page.tsx')),
  modulePage('telegram', botsFacts, () => import('./shared/bots.page.tsx')),
  modulePage('queue', queueFacts, () => import('./shared/queue.page.tsx')),
];

/** The module of each generic page path, for docs and checks. */
export const GENERIC_MODULES: Readonly<Record<string, string>> = {
  '/': 'console',
  '/users': 'auth',
  '/users/:id': 'auth',
  '/sessions': 'auth',
  '/admins': 'rbac',
  '/roles': 'rbac',
  '/audit': 'audit',
  '/approvals': 'approvals',
  '/approvals/:id': 'approvals',
  '/api-keys': 'api',
  '/webhooks': 'webhooks',
  '/domains': 'tenancy',
  '/tenants': 'tenancy',
  '/notifications': 'notify',
  '/bots': 'telegram',
  '/userbots': 'userbots',
  '/queue': 'queue',
  '/settings': 'config',
  '/online': 'analytics',
  '/payments': 'payments',
  '/orders': 'payments',
  '/entitlements': 'payments',
  '/llm/calls': 'llm',
  '/llm/prices': 'llm',
  '/llm/prompts': 'llm',
};

/**
 * Every generic page of this console. The platform console adds the platform pages (settings,
 * online users, payments, orders, entitlements, tenants, userbots, LLM calls, LLM prices, prompts) from a lazy chunk; the tenant build has no such chunk.
 */
export async function genericPages(): Promise<PageEntry[]> {
  const platform = TENANT_BUILD ? null : await import('./platform/index.mts');
  return platform === null ? [...SHARED_PAGES] : [...SHARED_PAGES, ...platform.PLATFORM_PAGES];
}
