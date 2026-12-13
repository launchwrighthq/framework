// @launchwrighthq/partners/console/react: the operator pages of `partners` in the Growth group:
// Partners and one partner. Add them to the pages of `ConsoleApp`:
// `[...(await genericPages()), ...PARTNERS_PAGES]`, and the Partner tab of the user page to
// `userTabs`: `[partnerUserTab]`. They show when the server lists `partners` in `me.modules`.
import type { PageEntry } from '@launchwrighthq/console/react';
import * as detail from './partner.page.tsx';
import * as list from './partners.page.tsx';

export { CREATE_REFUSALS, NewPartnerDialog, type NewPartnerDialogProps, useBrandName } from './new-partner.tsx';
export { PARTNER_TABS } from './partner.page.tsx';
export { money, StateBadge } from './partners.page.tsx';
export { partnerUserTab } from './user-tab.tsx';

export const PARTNERS_PAGES: readonly PageEntry[] = [
  { module: 'partners', page: list },
  { module: 'partners', page: detail },
];
