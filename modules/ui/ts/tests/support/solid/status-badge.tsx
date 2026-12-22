/** @jsxImportSource solid-js */
// The StatusBadge cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { StatusBadge } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  plain: () => <StatusBadge tone="error">Failed</StatusBadge>,
  pill: () => (
    <StatusBadge tone="success" variant="soft">
      Active
    </StatusBadge>
  ),
};
