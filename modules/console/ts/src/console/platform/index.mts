// The platform-only generic pages. They never go into the tenant console: the catalogue loads this
// file through a dynamic import that the tenant build removes, and `bundleGuard` fails a tenant
// build that still carries a file of this folder.
import type { PageEntry } from '../../react/services/page.mts';
import { modulePage } from '../../react/services/page-load.mts';
import {
  entitlementsFacts,
  llmCallsFacts,
  llmPricesFacts,
  llmPromptsFacts,
  onlineFacts,
  ordersFacts,
  paymentsFacts,
  settingsFacts,
  tenantsFacts,
  userbotsFacts,
} from './page-facts.mts';

export const PLATFORM_PAGES: readonly PageEntry[] = [
  modulePage('config', settingsFacts, () => import('./settings.page.tsx')),
  modulePage('analytics', onlineFacts, () => import('./online.page.tsx')),
  modulePage('payments', paymentsFacts, () => import('./payments.page.tsx')),
  modulePage('payments', ordersFacts, () => import('./orders.page.tsx')),
  modulePage('payments', entitlementsFacts, () => import('./entitlements.page.tsx')),
  modulePage('tenancy', tenantsFacts, () => import('./tenants.page.tsx')),
  modulePage('userbots', userbotsFacts, () => import('./userbots.page.tsx')),
  modulePage('llm', llmCallsFacts, () => import('./llm-calls.page.tsx')),
  modulePage('llm', llmPricesFacts, () => import('./llm-prices.page.tsx')),
  modulePage('llm', llmPromptsFacts, () => import('./llm-prompts.page.tsx')),
];
