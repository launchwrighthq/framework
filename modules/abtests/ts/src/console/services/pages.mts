// @launchwrighthq/abtests/console/react: the console pages of `abtests`. Add them to the pages of
// `ConsoleApp`: `[...(await genericPages()), ...ABTESTS_PAGES]`. The page shows when the server
// lists `abtests` in `me.modules`.
import { modulePage, type PageEntry } from '@launchwrighthq/console/react';
import { abtestsFacts } from './page-facts.mts';

export const ABTESTS_PAGES: readonly PageEntry[] = [modulePage('abtests', abtestsFacts, () => import('./abtests.page.tsx'))];
