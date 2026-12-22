/** @jsxImportSource react */
// The RelativeTime cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { FactsProvider, RelativeTime } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  exact: () => (
    <FactsProvider facts={{ now: Date.UTC(2026, 11, 22, 12), timeZone: 'UTC', viewport: 'desktop' }} locale="en-GB" live={false}>
      <RelativeTime at="2026-12-22T11:54:53Z" />
    </FactsProvider>
  ),
};
