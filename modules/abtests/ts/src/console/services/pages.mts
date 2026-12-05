// @launchwrighthq/abtests/console/react: the console pages of `abtests`. Add them to the pages of
// `ConsoleApp`: `[...(await genericPages()), ...ABTESTS_PAGES]`. The page shows when the server
// lists `abtests` in `me.modules`.
import type { PageEntry } from '@launchwrighthq/console/react';
import * as abtests from './abtests.page.tsx';

export const ABTESTS_PAGES: readonly PageEntry[] = [{ module: 'abtests', page: abtests }];
