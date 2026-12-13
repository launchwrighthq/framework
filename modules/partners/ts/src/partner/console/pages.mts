// @launchwrighthq/partners/partner/react: the pages of the partner console and the props of its
// `ConsoleApp`. Build the bundle with `lw console build --kind partner` and the folder of these
// pages in `console-kinds.json`: `{ "partner": ["/partners/ts/src/partner/"] }`.
import { type ConsoleAppProps, createConsoleClient, createConsoleSignInClient, type PageEntry } from '@launchwrighthq/console/react';
import * as members from './partner-members.page.tsx';
import * as overview from './partner-overview.page.tsx';
import * as sessions from './partner-sessions.page.tsx';
import * as settings from './partner-settings.page.tsx';

export { LeafGrid, leafGroups, type LeafGridProps, NOT_HELD } from './leaf-grid.tsx';
export { MembersPanel } from './members-panel.tsx';
export { GENERAL_KEY, type GeneralSettings } from './partner-settings.page.tsx';
export { OperatorPartnerScope, type PartnerScopeValue, usePartnerScope } from './scope.tsx';

export const PARTNER_PAGES: readonly PageEntry[] = [
  { module: 'partners', page: overview },
  { module: 'partners', page: members },
  { module: 'partners', page: settings },
  { module: 'partners', page: sessions },
];

/** The sidebar groups of the partner console, in order. */
export const PARTNER_GROUPS: readonly string[] = ['overview', 'grow', 'audience', 'money', 'setup'];

/** The API paths of the partner console. */
export const PARTNER_API = { base: '/v1/partner-console', auth: '/auth/console/partner' } as const;

/**
 * The props of `ConsoleApp` for the partner console: the kind, the pages (more pages of the
 * product after these), the groups, the client of `/v1/partner-console`, sign-in by magic link
 * only, and sign-out through the routes of the partner console kind.
 */
export function partnerConsoleProps(opts: { pages?: readonly PageEntry[]; origin?: string } = {}): Pick<ConsoleAppProps, 'kind' | 'pages' | 'groups' | 'client' | 'signIn' | 'enter' | 'signOut'> {
  const origin = opts.origin ?? '';
  const auth = createConsoleSignInClient({ baseUrl: `${origin}${PARTNER_API.auth}` });
  return {
    kind: 'partner',
    pages: [...PARTNER_PAGES, ...(opts.pages ?? [])],
    groups: PARTNER_GROUPS,
    client: createConsoleClient({ baseUrl: `${origin}${PARTNER_API.base}` }),
    signIn: false,
    enter: { client: auth },
    signOut: { client: auth },
  };
}
