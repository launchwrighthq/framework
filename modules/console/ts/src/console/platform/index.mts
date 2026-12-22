// The platform-only generic pages. They never go into the tenant console: the catalogue loads this
// file through a dynamic import that the tenant build removes, and `bundleGuard` fails a tenant
// build that still carries a file of this folder.
import type { PageEntry } from '../../react/services/page.mts';
import * as entitlements from './entitlements.page.tsx';
import * as llmCalls from './llm-calls.page.tsx';
import * as llmPrices from './llm-prices.page.tsx';
import * as llmPrompts from './llm-prompts.page.tsx';
import * as online from './online.page.tsx';
import * as orders from './orders.page.tsx';
import * as payments from './payments.page.tsx';
import * as settings from './settings.page.tsx';
import * as tenants from './tenants.page.tsx';
import * as userbots from './userbots.page.tsx';

export const PLATFORM_PAGES: readonly PageEntry[] = [
  { module: 'config', page: settings },
  { module: 'analytics', page: online },
  { module: 'payments', page: payments },
  { module: 'payments', page: orders },
  { module: 'payments', page: entitlements },
  { module: 'tenancy', page: tenants },
  { module: 'userbots', page: userbots },
  { module: 'llm', page: llmCalls },
  { module: 'llm', page: llmPrices },
  { module: 'llm', page: llmPrompts },
];
