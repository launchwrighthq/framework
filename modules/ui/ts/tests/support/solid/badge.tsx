/** @jsxImportSource solid-js */
// The Badge cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { Badge } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  plain: () => <Badge>Beta</Badge>,
  soft: () => (
    <Badge tone="success" variant="soft" size="sm">
      Paid
    </Badge>
  ),
};
