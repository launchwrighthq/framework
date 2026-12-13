// @launchwrighthq/audience/console/react: the console page of `audience`. Add it to the pages of
// `ConsoleApp`: `[...(await genericPages()), ...AUDIENCE_PAGES]`. The page shows when the server
// lists `audience` in `me.modules`; mount `audienceConsole` on the server for its endpoints.
import type { PageEntry } from '@launchwrighthq/console/react';
import * as audience from './audience.page.tsx';

export const AUDIENCE_PAGES: readonly PageEntry[] = [{ module: 'audience', page: audience }];
