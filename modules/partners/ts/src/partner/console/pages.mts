// @launchwrighthq/partners/partner/react: the pages of the partner console and the props of its
// `ConsoleApp`. Build the bundle with `lw console build --kind partner` and the folder of these
// pages in `console-kinds.json`: `{ "partner": ["/partners/ts/src/partner/"] }`.
import { type ConsoleAppProps, createConsoleClient, createConsoleSignInClient, type PageEntry } from '@launchwrighthq/console/react';
import * as api from './partner-api.page.tsx';
import * as bot from './partner-bot.page.tsx';
import * as bots from './partner-bots.page.tsx';
import * as broadcasts from './partner-broadcasts.page.tsx';
import * as campaign from './partner-campaign.page.tsx';
import * as campaigns from './partner-campaigns.page.tsx';
import * as consent from './partner-consent.page.tsx';
import * as deliveries from './partner-deliveries.page.tsx';
import * as docs from './partner-docs.page.tsx';
import * as domains from './partner-domains.page.tsx';
import * as events from './partner-events.page.tsx';
import * as goals from './partner-goals.page.tsx';
import * as integrations from './partner-integrations.page.tsx';
import * as landings from './partner-landings.page.tsx';
import * as links from './partner-links.page.tsx';
import * as members from './partner-members.page.tsx';
import * as overview from './partner-overview.page.tsx';
import * as payments from './partner-payments.page.tsx';
import * as realtime from './partner-realtime.page.tsx';
import * as sessions from './partner-sessions.page.tsx';
import * as settings from './partner-settings.page.tsx';
import * as settlements from './partner-settlements.page.tsx';
import * as users from './partner-users.page.tsx';
import { KeyedRegistry } from '../../services/registries-console.mts';
import { PARTNER_API_BASE } from './scope.tsx';

export { BotPanel, type BotPanelProps } from './partner-bot.page.tsx';
export { BotsPanel, type BotsPanelProps } from './partner-bots.page.tsx';
export { BroadcastsPanel } from './partner-broadcasts.page.tsx';
export { type ChatCard, ChatPreview, type ChatPreviewProps } from './chat-preview.tsx';
export { CampaignDialog, type CampaignDialogProps, useImportSave } from './campaign-dialog.tsx';
export { CampaignPanel, type CampaignPanelProps } from './partner-campaign.page.tsx';
export { CampaignsPanel, type CampaignsPanelProps } from './partner-campaigns.page.tsx';
export { SpendImportDialog, type SpendImportDialogProps } from './spend-import-dialog.tsx';
export { SpendImportOcr } from './spend-import-state.tsx';
export { LeafGrid, leafGroups, type LeafGridProps, NOT_HELD } from './leaf-grid.tsx';
export { MembersPanel } from './members-panel.tsx';
export { BOARD_MAX, DEFAULT_LAYOUT, PARTNER_WIDGETS, type PartnerWidget, partnerWidget, partnerWidgets, PartnerWidgetsContext, type WidgetSize } from './overview-catalogue.tsx';
export { type BoardItem, type BoardLayout, isBoardLayout, LAYOUT_KEY, PartnerBoard } from './overview-board.tsx';
export { PARTNERS_CSS } from './partner-css.mts';
export { ApiPanel } from './partner-api.page.tsx';
export { CONSENT_EXIT, type ConsentView } from './partner-consent.page.tsx';
export { DeliveriesPanel } from './partner-deliveries.page.tsx';
export { DocsPanel } from './partner-docs.page.tsx';
export { DOMAIN_REFUSALS, DomainsPanel, DomainState } from './partner-domains.page.tsx';
export { LandingBuilder } from './landing-builder.tsx';
export { LandingSection } from './landing-link.tsx';
export { LandingSheet } from './landing-sheet.tsx';
export { LandingsPanel } from './partner-landings.page.tsx';
export { EventsPanel } from './partner-events.page.tsx';
export { GoalsPanel } from './partner-goals.page.tsx';
export { IntegrationsPanel } from './partner-integrations.page.tsx';
export { LinksPanel } from './partner-links.page.tsx';
export { OverviewPanel } from './partner-overview.page.tsx';
export { PaymentsPanel } from './partner-payments.page.tsx';
export { RealtimePanel } from './partner-realtime.page.tsx';
export { preloadRealtimeMap } from './realtime-cards.tsx';
export { REALTIME_WIDGETS } from './realtime-widgets.tsx';
export { GENERAL_KEY, type GeneralSettings } from './partner-settings.page.tsx';
export { SettlementsPanel } from './partner-settlements.page.tsx';
export { UsersPanel } from './partner-users.page.tsx';
export { OperatorPartnerScope, PARTNER_API_BASE, type PartnerScopeHooks, type PartnerScopeValue, usePartnerScope } from './scope.tsx';

export const PARTNER_PAGES: readonly PageEntry[] = [
  { module: 'partners', page: overview },
  { module: 'partners', page: realtime },
  { module: 'partners', page: links },
  { module: 'partners', page: landings },
  { module: 'partners', page: bots },
  { module: 'partners', page: bot },
  { module: 'partners', page: campaigns },
  { module: 'partners', page: campaign },
  { module: 'partners', page: goals },
  { module: 'partners', page: events },
  { module: 'partners', page: users },
  { module: 'partners', page: broadcasts },
  { module: 'partners', page: payments },
  { module: 'partners', page: settlements },
  { module: 'partners', page: integrations },
  { module: 'partners', page: deliveries },
  { module: 'partners', page: api },
  { module: 'partners', page: docs },
  { module: 'partners', page: domains },
  { module: 'partners', page: members },
  { module: 'partners', page: settings },
  { module: 'partners', page: sessions },
  { module: 'partners', page: consent },
];

/** The framework pages, then the pages of the product. A path that two pages share throws `partners.page.duplicate`. */
export const partnerPages = (product: readonly PageEntry[]): PageEntry[] =>
  new KeyedRegistry<PageEntry>('page', (p) => p.page.meta.path)
    .register(...PARTNER_PAGES, ...product)
    .list();

/** The sidebar groups of the partner console, in order. */
export const PARTNER_GROUPS: readonly string[] = ['overview', 'grow', 'audience', 'money', 'setup'];

/** The API paths of the partner console. */
export const PARTNER_API = { base: PARTNER_API_BASE, auth: '/auth/console/partner' } as const;

/**
 * The props of `ConsoleApp` for the partner console: the kind, the pages (more pages of the
 * product after these, each on a path of its own), the groups, the client of `/v1/partner-console`, sign-in by magic link
 * only, and sign-out through the routes of the partner console kind.
 */
export function partnerConsoleProps(opts: { pages?: readonly PageEntry[]; origin?: string } = {}): Pick<ConsoleAppProps, 'kind' | 'pages' | 'groups' | 'client' | 'signIn' | 'enter' | 'signOut'> {
  const origin = opts.origin ?? '';
  const auth = createConsoleSignInClient({ baseUrl: `${origin}${PARTNER_API.auth}` });
  return {
    kind: 'partner',
    pages: partnerPages(opts.pages ?? []),
    groups: PARTNER_GROUPS,
    client: createConsoleClient({ baseUrl: `${origin}${PARTNER_API.base}` }),
    signIn: false,
    enter: { client: auth },
    signOut: { client: auth },
  };
}
