// @launchwrighthq/partners/console/react: the operator pages of `partners` in the Growth group:
// Partners, one partner, the partner requests and the partner bots. Add them to the pages of
// `ConsoleApp`: `[...(await genericPages()), ...PARTNERS_PAGES]`, the Partner tab of the user page to
// `userTabs`: `[partnerUserTab]`, and the summary widget to `widgets`: `[...PARTNERS_WIDGETS]`.
// They show when the server lists `partners` in `me.modules`. Load `PARTNERS_CSS` of
// `@launchwrighthq/partners/partner/react` in a `<style>` element.
import type { PageEntry } from '@launchwrighthq/console/react';
import * as bots from './bots.page.tsx';
import * as detail from './partner.page.tsx';
import * as list from './partners.page.tsx';
import * as requests from './requests.page.tsx';

export { BotSheet } from './bot-sheet.tsx';
export { ACTIVATION_STEPS } from './bot-steps.tsx';
export { BotsTermsCard } from './bots-terms-card.tsx';
export { CREATE_REFUSALS, NewPartnerDialog, type NewPartnerDialogProps, useBrandName } from './new-partner.tsx';
export { PARTNER_TABS } from './partner.page.tsx';
export { money, StateBadge } from './partners.page.tsx';
export { waiting } from './requests.page.tsx';
export { PARTNERS_WIDGETS } from './summary-widget.tsx';
export { TermsTab } from './terms-tab.tsx';
export { partnerUserTab } from './user-tab.tsx';

export const PARTNERS_PAGES: readonly PageEntry[] = [
  { module: 'partners', page: list },
  { module: 'partners', page: detail },
  { module: 'partners', page: requests },
  { module: 'partners', page: bots },
];
