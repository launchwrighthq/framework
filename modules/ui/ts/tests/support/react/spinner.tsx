/** @jsxImportSource react */
// The Spinner cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { Spinner } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  small: () => <Spinner size="sm" label="Saving" />,
  medium: () => <Spinner />,
};
