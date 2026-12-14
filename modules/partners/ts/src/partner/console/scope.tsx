/** @jsxImportSource react */
// Where a partner page sends its calls. In the partner console the client base is
// `/v1/partner-console`, so a page calls `/members`. An operator page that shows a partner page
// sets the base `/partners/<slug>` of the operator twin routes, and its own write leaf.
import { useConsole } from '@launchwrighthq/console/react';
import { createContext, type ReactNode, useContext } from 'react';

export interface PartnerScopeValue {
  /** The path before each call of a partner page. Empty in the partner console. */
  base: string;
  /** The operator leaf that stands for every write leaf of a partner page, or null in the partner console. */
  operatorWrite: string | null;
}

/** The API bases of the console clients: the partner console and the operator console. */
export const PARTNER_API_BASE = '/v1/partner-console';
const OPERATOR_API_BASE = '/v1/console';

/** The read leaves of a partner page whose operator twin route needs an operator leaf of its own. Any other page needs `partners.read`. */
const OPERATOR_READS: Readonly<Record<string, string>> = { 'campaigns.read': 'campaigns.read' };

const PartnerScopeContext = createContext<PartnerScopeValue>({ base: '', operatorWrite: null });

/** Shows partner pages through the operator twin routes of one partner. */
export function OperatorPartnerScope({ slug, write, children }: { slug: string; write: string; children: ReactNode }): ReactNode {
  return <PartnerScopeContext.Provider value={{ base: `/partners/${encodeURIComponent(slug)}`, operatorWrite: write }}>{children}</PartnerScopeContext.Provider>;
}

export interface PartnerScopeHooks {
  path: (p: string) => string;
  /** The address of a download route under the API base of the console, for a link. */
  href: (p: string) => string;
  /** The viewer holds a read leaf of the partner console. An operator reads a partner page with its operator read leaf. */
  canRead: (leaf: string) => boolean;
  canWrite: (leaf: string) => boolean;
  /** A partner switch is on. An operator sees every part, so each switch counts as on. */
  hasFeature: (name: string) => boolean;
  operator: boolean;
}

/** The path of a call of a partner page, and what the viewer may read and write in the partner console. */
export function usePartnerScope(): PartnerScopeHooks {
  const scope = useContext(PartnerScopeContext);
  const { can, me } = useConsole();
  const operator = scope.operatorWrite !== null;
  return {
    path: (p) => `${scope.base}${p}`,
    href: (p) => `${operator ? OPERATOR_API_BASE : PARTNER_API_BASE}${scope.base}${p}`,
    canRead: (leaf) => (operator ? can(OPERATOR_READS[leaf] ?? 'partners.read') : can(leaf)),
    canWrite: (leaf) => can(scope.operatorWrite ?? leaf),
    hasFeature: (name) => operator || (me.features ?? []).includes(name),
    operator,
  };
}
