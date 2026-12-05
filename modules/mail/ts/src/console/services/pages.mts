// @launchwrighthq/mail/console/react: the console page of `mail`. Add it to the pages of
// `ConsoleApp`: `[...(await genericPages()), ...MAIL_PAGES]`. The page shows when the server lists
// `mail` in `me.modules`.
import type { PageEntry } from '@launchwrighthq/console/react';
import * as mail from './mail.page.tsx';

export const MAIL_PAGES: readonly PageEntry[] = [{ module: 'mail', page: mail }];
