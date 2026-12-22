// @launchwrighthq/ratelimit/console/react: the console page of `ratelimit`. Add it to the pages of
// `ConsoleApp`: `[...(await genericPages()), ...RATELIMIT_PAGES]`. The page shows when the server
// lists `ratelimit` in `me.modules`.
import { modulePage, type PageEntry } from '@launchwrighthq/console/react';
import { ratelimitFacts } from './page-facts.mts';

export const RATELIMIT_PAGES: readonly PageEntry[] = [modulePage('ratelimit', ratelimitFacts, () => import('./ratelimit.page.tsx'))];
