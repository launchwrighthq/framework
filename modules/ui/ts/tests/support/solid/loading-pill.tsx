/** @jsxImportSource solid-js */
// The LoadingPill cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { LoadingPill } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  loadingPill: () => <LoadingPill label="Loading more rows" />,
};
