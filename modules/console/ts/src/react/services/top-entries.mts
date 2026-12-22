// The top entries of the console sidebar. A page names a top entry in `nav.parent`, and the shell
// takes the label, the icon, the group and the place of the entry from this list. An entry with two
// pages or more shows its pages as child links under it in the sidebar. A product adds an entry of
// its own with another `parent` label: the group and the icon then come from its first page.
import type { ConsoleIconName } from './icons.tsx';

/** One page of a top entry: its path and the label of its child link (a label or an i18n key). */
export interface TopEntryPage {
  readonly path: string;
  readonly tab: string;
}

export interface TopEntry {
  /** The value of `nav.parent` that puts a page under this entry. */
  readonly id: string;
  /** A label or an i18n key. */
  readonly label: string;
  readonly icon: ConsoleIconName;
  /** The sidebar group. */
  readonly group: string;
  /** The place in the group, smaller first. */
  readonly order: number;
  /** The framework pages of the entry, in sidebar order. A page that a project does not install is left out. */
  readonly pages: readonly TopEntryPage[];
}

/** The sidebar groups of the top entries, in sidebar order. The first group shows no heading. */
export const TOP_GROUPS = ['overview', 'engage', 'platform', 'setup'] as const;

export const CONSOLE_TOP_ENTRIES: readonly TopEntry[] = [
  { id: 'dashboard', label: 'console.nav.dashboard', icon: 'gauge', group: 'overview', order: 10, pages: [{ path: '/', tab: 'console.nav.dashboard' }] },
  { id: 'realtime', label: 'console.nav.realtime', icon: 'radar', group: 'overview', order: 20, pages: [{ path: '/online', tab: 'console.nav.online' }] },
  {
    id: 'users',
    label: 'console.nav.users',
    icon: 'users',
    group: 'overview',
    order: 30,
    pages: [
      { path: '/users', tab: 'console.nav.users' },
      { path: '/audience', tab: 'console.nav.audience' },
    ],
  },
  {
    id: 'payments',
    label: 'console.nav.payments',
    icon: 'credit-card',
    group: 'overview',
    order: 40,
    pages: [
      { path: '/payments', tab: 'console.nav.payments' },
      { path: '/orders', tab: 'console.nav.orders' },
      { path: '/entitlements', tab: 'console.nav.entitlements' },
    ],
  },
  {
    id: 'notifications',
    label: 'console.nav.notifications',
    icon: 'bell',
    group: 'engage',
    order: 10,
    pages: [
      { path: '/notifications', tab: 'console.nav.notifications' },
      { path: '/broadcasts', tab: 'console.nav.broadcasts' },
      { path: '/mail', tab: 'console.nav.mail' },
    ],
  },
  {
    id: 'content',
    label: 'console.nav.content',
    icon: 'layers',
    group: 'engage',
    order: 20,
    pages: [
      { path: '/notes', tab: 'console.nav.notes' },
      { path: '/modals', tab: 'console.nav.modals' },
      { path: '/abtests', tab: 'console.nav.abtests' },
    ],
  },
  {
    id: 'growth',
    label: 'console.nav.growth',
    icon: 'trending-up',
    group: 'engage',
    order: 30,
    pages: [
      { path: '/referrals', tab: 'console.nav.referrals' },
      { path: '/partners', tab: 'console.nav.partners' },
      { path: '/partner-requests', tab: 'console.nav.partnerRequests' },
      { path: '/partner-bots', tab: 'console.nav.partnerBots' },
    ],
  },
  {
    id: 'integrations',
    label: 'console.nav.integrations',
    icon: 'plug',
    group: 'platform',
    order: 10,
    pages: [
      { path: '/api-keys', tab: 'console.nav.apiKeys' },
      { path: '/webhooks', tab: 'console.nav.webhooks' },
      { path: '/bots', tab: 'console.nav.bots' },
      { path: '/userbots', tab: 'console.nav.userbots' },
    ],
  },
  {
    id: 'operations',
    label: 'console.nav.operations',
    icon: 'list-checks',
    group: 'platform',
    order: 20,
    pages: [
      { path: '/queue', tab: 'console.nav.queue' },
      { path: '/approvals', tab: 'console.nav.approvals' },
      { path: '/audit', tab: 'console.nav.audit' },
      { path: '/ratelimit', tab: 'console.nav.ratelimit' },
      { path: '/gpu', tab: 'console.nav.gpu' },
    ],
  },
  {
    id: 'llm',
    label: 'console.nav.llm',
    icon: 'sparkles',
    group: 'platform',
    order: 30,
    pages: [
      { path: '/llm/calls', tab: 'console.nav.llmCalls' },
      { path: '/llm/prices', tab: 'console.nav.llmPrices' },
      { path: '/llm/prompts', tab: 'console.nav.llmPrompts' },
    ],
  },
  {
    id: 'admins',
    label: 'console.nav.admins',
    icon: 'shield-check',
    group: 'setup',
    order: 10,
    pages: [
      { path: '/admins', tab: 'console.nav.operators' },
      { path: '/roles', tab: 'console.nav.roles' },
    ],
  },
  { id: 'tenants', label: 'console.nav.tenants', icon: 'building-2', group: 'setup', order: 20, pages: [{ path: '/tenants', tab: 'console.nav.tenants' }] },
  {
    id: 'settings',
    label: 'console.nav.settings',
    icon: 'settings',
    group: 'setup',
    order: 30,
    pages: [
      { path: '/settings', tab: 'console.nav.general' },
      { path: '/sessions', tab: 'console.nav.sessions' },
      { path: '/domains', tab: 'console.nav.domains' },
    ],
  },
  { id: 'ui-elements', label: 'console.nav.uiElements', icon: 'component', group: 'setup', order: 40, pages: [] },
];

const BY_ID = new Map(CONSOLE_TOP_ENTRIES.map((entry) => [entry.id, entry]));

/** The top entry of `id`, or undefined for a label of a product entry. */
export function topEntry(id: string): TopEntry | undefined {
  return BY_ID.get(id);
}
