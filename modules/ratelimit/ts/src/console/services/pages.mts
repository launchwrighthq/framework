// @launchwrighthq/ratelimit/console/react: the console page of `ratelimit`. Add it to the pages of
// `ConsoleApp`: `[...(await genericPages()), ...RATELIMIT_PAGES]`. The page shows when the server
// lists `ratelimit` in `me.modules`.
import type { PageEntry } from '@launchwrighthq/console/react';
import * as ratelimit from './ratelimit.page.tsx';

export const RATELIMIT_PAGES: readonly PageEntry[] = [{ module: 'ratelimit', page: ratelimit }];
