// The console page list: the generic pages of the console module, the pages of the installed
// modules, then the product pages that `pageDiscovery()` finds by the `.page.tsx` suffix. The
// redirects come last. The user tabs of the modules go to the user page `/users/:id`, and the
// product cards of the Audience page go to `ConsoleApp` as `audienceCards`, and the product widgets
// of the dashboard as `widgets`.
import { ABTESTS_PAGES } from '@launchwrighthq/abtests/console/react';
import { AUDIENCE_PAGES } from '@launchwrighthq/audience/console/react';
import { broadcastsPages } from '@launchwrighthq/broadcasts/console/react';
import { type AudienceCardDef, consoleRedirects, genericPages, type PageEntry, type UserTabDef, type WidgetDef } from '@launchwrighthq/console/react';
import { GPU_PAGES } from '@launchwrighthq/gpu/console/react';
import { modalsPages, modalsUserTabs } from '@launchwrighthq/modals/console/react';
import { PARTNERS_PAGES, PARTNERS_WIDGETS, partnerUserTab } from '@launchwrighthq/partners/console/react';
import { REFERRALS_PAGES } from '@launchwrighthq/referrals/console/react';
import { pages as discovered } from 'virtual:lw-console-pages';
import { noteSharesCard } from './components/note-shares-card.tsx';
import { noteSharesWidget } from './components/note-shares-widget.tsx';

/** The old paths of moved product pages. */
export const CONSOLE_REDIRECTS: Readonly<Record<string, string>> = { '/memos': '/notes' };

export async function consolePages(): Promise<PageEntry[]> {
  return [...(await genericPages()), ...ABTESTS_PAGES, ...modalsPages, ...broadcastsPages, ...AUDIENCE_PAGES, ...REFERRALS_PAGES, ...PARTNERS_PAGES, ...GPU_PAGES, ...discovered, ...consoleRedirects(CONSOLE_REDIRECTS)];
}

export const consoleUserTabs: readonly UserTabDef[] = [...modalsUserTabs, partnerUserTab];

export const consoleAudienceCards: readonly AudienceCardDef[] = [noteSharesCard];

export const consoleWidgets: readonly WidgetDef[] = [noteSharesWidget, ...PARTNERS_WIDGETS];
