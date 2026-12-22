// @launchwrighthq/partners/console/react: the operator pages of `partners` in the Growth group:
// Partners, one partner, the partner requests and the partner bots. Add them to the pages of
// `ConsoleApp`: `[...(await genericPages()), ...PARTNERS_PAGES]`, the Partner tab of the user page to
// `userTabs`: `[partnerUserTab]`, and the summary widget to `widgets`: `[...PARTNERS_WIDGETS]`.
// They show when the server lists `partners` in `me.modules`. Load `PARTNERS_CSS` of
// `@launchwrighthq/partners/partner/react` in a `<style>` element.
import { modulePage, type PageEntry } from '@launchwrighthq/console/react';
import { botsFacts, partnerFacts, partnersFacts, requestsFacts } from './page-facts.mts';

export { BotSheet } from './bot-sheet.tsx';
export { ACTIVATION_STEPS } from './bot-steps.tsx';
export { BotsTermsCard } from './bots-terms-card.tsx';
export { CREATE_REFUSALS, NewPartnerDialog, type NewPartnerDialogProps, useBrandName } from './new-partner.tsx';
export { PARTNER_TABS } from './partner.page.tsx';
export { money, StateBadge } from './partner-state.tsx';
export { waiting } from './requests.page.tsx';
export { PARTNERS_WIDGETS } from './summary-widget.tsx';
export { TermsTab } from './terms-tab.tsx';
export { partnerUserTab } from './user-tab.tsx';

export const PARTNERS_PAGES: readonly PageEntry[] = [
  modulePage('partners', partnersFacts, () => import('./partners.page.tsx')),
  modulePage('partners', partnerFacts, () => import('./partner.page.tsx')),
  modulePage('partners', requestsFacts, () => import('./requests.page.tsx')),
  modulePage('partners', botsFacts, () => import('./bots.page.tsx')),
];
