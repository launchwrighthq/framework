// @launchwrighthq/mail/console/react: the console page of `mail`. Add it to the pages of
// `ConsoleApp`: `[...(await genericPages()), ...MAIL_PAGES]`. The page shows when the server lists
// `mail` in `me.modules`.
import { modulePage, type PageEntry } from '@launchwrighthq/console/react';
import { mailFacts } from './page-facts.mts';

export const MAIL_PAGES: readonly PageEntry[] = [modulePage('mail', mailFacts, () => import('./mail.page.tsx'))];
