/** @jsxImportSource react */
// The LoadingPill cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { LoadingPill } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  loadingPill: () => <LoadingPill label="Loading more rows" />,
};
