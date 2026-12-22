/** @jsxImportSource react */
// The Badge cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { Badge } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  plain: () => <Badge>Beta</Badge>,
  soft: () => (
    <Badge tone="success" variant="soft" size="sm">
      Paid
    </Badge>
  ),
};
