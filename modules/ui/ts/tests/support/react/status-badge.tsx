/** @jsxImportSource react */
// The StatusBadge cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { StatusBadge } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  plain: () => <StatusBadge tone="error">Failed</StatusBadge>,
  pill: () => (
    <StatusBadge tone="success" variant="soft">
      Active
    </StatusBadge>
  ),
};
