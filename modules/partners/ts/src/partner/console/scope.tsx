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

const PartnerScopeContext = createContext<PartnerScopeValue>({ base: '', operatorWrite: null });

/** Shows partner pages through the operator twin routes of one partner. */
export function OperatorPartnerScope({ slug, write, children }: { slug: string; write: string; children: ReactNode }): ReactNode {
  return <PartnerScopeContext.Provider value={{ base: `/partners/${encodeURIComponent(slug)}`, operatorWrite: write }}>{children}</PartnerScopeContext.Provider>;
}

/** The path of a call of a partner page, and whether the viewer holds a write leaf of the partner console. */
export function usePartnerScope(): { path: (p: string) => string; canWrite: (leaf: string) => boolean; operator: boolean } {
  const scope = useContext(PartnerScopeContext);
  const { can } = useConsole();
  return {
    path: (p) => `${scope.base}${p}`,
    canWrite: (leaf) => can(scope.operatorWrite ?? leaf),
    operator: scope.operatorWrite !== null,
  };
}
