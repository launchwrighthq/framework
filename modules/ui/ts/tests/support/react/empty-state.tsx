/** @jsxImportSource react */
// The EmptyState cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { EmptyState } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  code: () => <EmptyState code={404} icon={<svg />} title="No such page" actions={<a href="/">Start</a>} secondaryAction={<a href="/help">Help</a>} />,
};
