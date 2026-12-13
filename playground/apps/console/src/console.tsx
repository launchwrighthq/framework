// The console page list: the generic pages of the console module, the pages of the installed
// modules, then the product pages that `pageDiscovery()` finds by the `.page.tsx` suffix. The
// redirects come last. The user tabs of the modules go to the user page `/users/:id`.
import { ABTESTS_PAGES } from '@launchwrighthq/abtests/console/react';
import { broadcastsPages } from '@launchwrighthq/broadcasts/console/react';
import { consoleRedirects, genericPages, type PageEntry, type UserTabDef } from '@launchwrighthq/console/react';
import { modalsPages, modalsUserTabs } from '@launchwrighthq/modals/console/react';
import { REFERRALS_PAGES } from '@launchwrighthq/referrals/console/react';
import { pages as discovered } from 'virtual:lw-console-pages';

/** The old paths of moved product pages. */
export const CONSOLE_REDIRECTS: Readonly<Record<string, string>> = { '/memos': '/notes' };

export async function consolePages(): Promise<PageEntry[]> {
  return [...(await genericPages()), ...ABTESTS_PAGES, ...modalsPages, ...broadcastsPages, ...REFERRALS_PAGES, ...discovered, ...consoleRedirects(CONSOLE_REDIRECTS)];
}

export const consoleUserTabs: readonly UserTabDef[] = [...modalsUserTabs];
