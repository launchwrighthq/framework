// The top entries of the partner console sidebar. The operator table `CONSOLE_TOP_ENTRIES` holds
// none of them, so each page names its entry here: an entry with one page is a sidebar line of its
// own, and the pages of an entry with more show as tabs under the title of the entry.
import type { ConsoleIconName, NavMeta } from '@launchwrighthq/console/react';

export interface PartnerTopEntry {
  /** The sidebar label, and the `nav.parent` of an entry with tabs. */
  readonly label: string;
  readonly icon: ConsoleIconName;
  /** A group of `PARTNER_GROUPS`. */
  readonly group: string;
  /** The place in the group, smaller first. Each entry leaves room for 9 tabs. */
  readonly order: number;
  /** True when the entry holds tabs. */
  readonly tabs: boolean;
}

export const PARTNER_TOP_ENTRIES = {
  overview: { label: 'Overview', icon: 'layout-dashboard', group: 'overview', order: 10, tabs: false },
  realtime: { label: 'Realtime', icon: 'radar', group: 'overview', order: 20, tabs: false },
  links: { label: 'Links', icon: 'link', group: 'grow', order: 10, tabs: true },
  campaigns: { label: 'Campaigns', icon: 'megaphone', group: 'grow', order: 20, tabs: false },
  goals: { label: 'Goals', icon: 'circle-check', group: 'grow', order: 30, tabs: false },
  events: { label: 'Events', icon: 'activity', group: 'grow', order: 40, tabs: false },
  users: { label: 'Users', icon: 'users', group: 'audience', order: 10, tabs: false },
  broadcasts: { label: 'Broadcasts', icon: 'send', group: 'audience', order: 20, tabs: false },
  payments: { label: 'Payments', icon: 'credit-card', group: 'money', order: 10, tabs: false },
  settlements: { label: 'Settlements', icon: 'wallet', group: 'money', order: 20, tabs: false },
  integrations: { label: 'Integrations', icon: 'plug', group: 'setup', order: 10, tabs: true },
  domains: { label: 'Domains', icon: 'globe', group: 'setup', order: 20, tabs: false },
  members: { label: 'Members', icon: 'user-cog', group: 'setup', order: 30, tabs: false },
  settings: { label: 'Settings', icon: 'settings', group: 'setup', order: 90, tabs: true },
} as const satisfies Record<string, PartnerTopEntry>;

export type PartnerEntryId = keyof typeof PARTNER_TOP_ENTRIES;

/**
 * The sidebar meta of a page of `entry`. A page of an entry with tabs gives its tab label and its
 * place among the tabs, from 0; without them it is the first tab, under the label of the entry.
 */
/* @__NO_SIDE_EFFECTS__ */
export function partnerNav(entry: PartnerEntryId, tab?: { label: string; index: number }): NavMeta {
  const top: PartnerTopEntry = PARTNER_TOP_ENTRIES[entry];
  if (!top.tabs) return { group: top.group, label: top.label, icon: top.icon, order: top.order };
  return { group: top.group, label: tab?.label ?? top.label, icon: top.icon, order: top.order + (tab?.index ?? 0), parent: top.label };
}
