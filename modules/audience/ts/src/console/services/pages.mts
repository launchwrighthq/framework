// @launchwrighthq/audience/console/react: the console page of `audience`. Add it to the pages of
// `ConsoleApp`: `[...(await genericPages()), ...AUDIENCE_PAGES]`. The page shows when the server
// lists `audience` in `me.modules`; mount `audienceConsole` on the server for its endpoints.
import { modulePage, type PageEntry } from '@launchwrighthq/console/react';
import { audienceFacts } from './page-facts.mts';

export const AUDIENCE_PAGES: readonly PageEntry[] = [modulePage('audience', audienceFacts, () => import('./audience.page.tsx'))];
