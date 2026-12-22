/** @jsxImportSource solid-js */
// The RelativeTime cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { FactsProvider, RelativeTime } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  exact: () => (
    <FactsProvider facts={{ now: Date.UTC(2026, 11, 22, 12), timeZone: 'UTC', viewport: 'desktop' }} locale="en-GB" live={false}>
      <RelativeTime at="2026-12-22T11:54:53Z" />
    </FactsProvider>
  ),
};
