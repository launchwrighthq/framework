/** @jsxImportSource react */
// The Collapsible cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { Collapsible } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  collapsible: () => <Collapsible title="Advanced" end="4" defaultOpen>Body</Collapsible>,
  folded: () => <Collapsible title="Advanced">Body</Collapsible>,
  owned: () => <Collapsible title="Advanced" open={false}>Body</Collapsible>,
};
