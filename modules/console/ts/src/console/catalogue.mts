// The generic console pages, keyed by the module that gives their data. A page registers only when
// its module is in `me.modules`. Later each module ships its own pages; until then they live here.
//
// The tenant console is the same tree built with `tenantConsole()` from
// `@launchwrighthq/console/vite`. It defines `__LW_CONSOLE_TENANT__` as true, so the dynamic
// import of the platform pages is dead code and leaves the bundle.
import type { PageEntry } from '../react/services/page.mts';
import * as admins from './shared/admins.page.tsx';
import * as apiKeys from './shared/api-keys.page.tsx';
import * as approval from './shared/approval.page.tsx';
import * as approvals from './shared/approvals.page.tsx';
import * as audit from './shared/audit.page.tsx';
import * as bots from './shared/bots.page.tsx';
import * as dashboard from './shared/dashboard.page.tsx';
import * as domains from './shared/domains.page.tsx';
import * as notifications from './shared/notifications.page.tsx';
import * as queue from './shared/queue.page.tsx';
import * as roles from './shared/roles.page.tsx';
import * as sessions from './shared/sessions.page.tsx';
import * as user from './shared/user.page.tsx';
import * as users from './shared/users.page.tsx';
import * as webhooks from './shared/webhooks.page.tsx';

export { GENERIC_USER_TABS } from './shared/user-tabs.tsx';
export { GENERIC_WIDGETS } from './shared/widgets.tsx';

declare const __LW_CONSOLE_TENANT__: boolean | undefined;

/** True in a build made with `tenantConsole()`. */
const TENANT_BUILD = typeof __LW_CONSOLE_TENANT__ !== 'undefined' && __LW_CONSOLE_TENANT__ === true;

/** The pages of both consoles. */
export const SHARED_PAGES: readonly PageEntry[] = [
  { module: 'console', page: dashboard },
  { module: 'auth', page: users },
  { module: 'auth', page: user },
  { module: 'auth', page: sessions },
  { module: 'rbac', page: admins },
  { module: 'rbac', page: roles },
  { module: 'audit', page: audit },
  { module: 'approvals', page: approvals },
  { module: 'approvals', page: approval },
  { module: 'api', page: apiKeys },
  { module: 'webhooks', page: webhooks },
  { module: 'tenancy', page: domains },
  { module: 'notify', page: notifications },
  { module: 'telegram', page: bots },
  { module: 'queue', page: queue },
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
